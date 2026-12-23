import { assign, setup } from 'xstate';

import { toast } from '@/components/ui/toast';
import { i18n } from '@/i18n';
import { saveCallSettings } from '@/lib/call-settings';
import {
  DEFAULT_RECEIVE_QUALITY,
  type ReceiveQuality,
  type VideoLayer,
  receiveLayerOf,
} from '@/lib/receive-quality';
import type { DeviceConstraints } from '@/services/webrtc-sfu';

import { clearServices, getServices, getSignalingService, initMediaActor, joinRoomActor } from './actors';
import type { Participant, SFUContext, SFUEvents } from './types';

// Re-export for convenience
export { getServices } from './actors';

function withoutKey<T>(map: Map<string, T>, params: { participantId: string }) {
  if (!map.has(params.participantId)) return map;
  const copy = new Map(map);
  copy.delete(params.participantId);
  return copy;
}

// Initial context
const initialContext: SFUContext = {
  localStream: null,
  participants: new Map(),
  localParticipantId: null,
  localParticipantName: '',
  roomId: null,
  roomPassword: null,
  callSessionId: null,
  conversationId: null,
  collapsed: false,
  connectionState: null,
  iceConnectionState: null,
  connectionQuality: 'good',
  connectionQualityReason: null,
  packetLossRatio: 0,
  isReconnecting: false,
  streamOwnerMap: new Map(),
  receiveQualities: new Map(),
  autoReceiveLayers: new Map(),
  guestChatToken: null,
  error: null,
};

// The SFU XState machine
export const webrtcMachine = setup({
  types: {
    context: {} as SFUContext,
    events: {} as SFUEvents,
    input: {} as { participantName?: string; deviceConstraints?: DeviceConstraints },
  },
  actors: {
    initMedia: initMediaActor,
    joinRoom: joinRoomActor,
  },
  actions: {
    setLocalStream: assign({
      localStream: (_, params: { stream: MediaStream }) => params.stream,
    }),

    setParticipantName: assign({
      localParticipantName: ({ context }, params: { name?: string }) => params.name || context.localParticipantName,
    }),

    setRoomId: assign({
      roomId: (_, params: { roomId: string; password?: string }) => params.roomId,
      roomPassword: (_, params: { roomId: string; password?: string }) => params.password ?? null,
    }),

    setCallIds: assign({
      callSessionId: (_, params: { callSessionId?: string; conversationId?: string }) => params.callSessionId ?? null,
      conversationId: (_, params: { callSessionId?: string; conversationId?: string }) => params.conversationId ?? null,
    }),

    setCollapsed: assign({
      collapsed: (_, params: { collapsed: boolean }) => params.collapsed,
    }),

    setLocalParticipant: assign({
      localParticipantId: (_, params: { participantId: string }) => params.participantId,
      participants: ({ context }, params: { participantId: string }) => {
        const newParticipants = new Map(context.participants);
        newParticipants.set(params.participantId, {
          id: params.participantId,
          name: context.localParticipantName,
          stream: context.localStream,
          isLocal: true,
          audioEnabled: true,
          videoEnabled: true,
        });
        return newParticipants;
      },
    }),

    addRemoteParticipant: assign({
      participants: (
        { context },
        params: { participantId: string; participantName: string; screenShareOf?: string | null },
      ) => {
        const newParticipants = new Map(context.participants);
        newParticipants.set(params.participantId, {
          id: params.participantId,
          name: params.participantName,
          stream: null,
          isLocal: false,
          audioEnabled: true,
          videoEnabled: true,
          screenShareOf: params.screenShareOf ?? null,
        });
        return newParticipants;
      },
    }),

    removeParticipant: assign({
      participants: ({ context }, params: { participantId: string }) => {
        const newParticipants = new Map(context.participants);
        newParticipants.delete(params.participantId);
        return newParticipants;
      },
      streamOwnerMap: ({ context }, params: { participantId: string }) => {
        const newMap = new Map(context.streamOwnerMap);
        for (const [streamId, participantId] of newMap.entries()) {
          if (participantId === params.participantId) {
            newMap.delete(streamId);
          }
        }
        return newMap;
      },
    }),

    setStreamOwner: assign({
      streamOwnerMap: ({ context }, params: { streamId: string; participantId: string }) => {
        const newMap = new Map(context.streamOwnerMap);
        newMap.set(params.streamId, params.participantId);
        return newMap;
      },
    }),

    assignStreamToParticipant: assign({
      participants: ({ context }, params: { streamId: string; stream: MediaStream }) => {
        const newParticipants = new Map(context.participants);
        const ownerParticipantId = context.streamOwnerMap.get(params.streamId);

        if (ownerParticipantId) {
          const participant = newParticipants.get(ownerParticipantId);
          if (participant) {
            console.log('[webrtcMachine] Assigning stream to:', participant.name);
            const stream = participant.stream ?? params.stream;

            if (participant.stream) {
              for (const track of params.stream.getTracks()) {
                if (!participant.stream.getTracks().some((existingTrack) => existingTrack.id === track.id)) {
                  participant.stream.addTrack(track);
                }
              }
            }

            newParticipants.set(ownerParticipantId, {
              ...participant,
              stream,
            });
          }
        } else {
          // Fallback: find participant without stream
          const participantWithoutStream = Array.from(newParticipants.values()).find((p) => !p.isLocal && !p.stream);
          if (participantWithoutStream) {
            console.log('[webrtcMachine] Fallback: Assigning stream to:', participantWithoutStream.name);
            newParticipants.set(participantWithoutStream.id, {
              ...participantWithoutStream,
              stream: params.stream,
            });
          }
        }

        return newParticipants;
      },
    }),

    updateMediaState: assign({
      participants: ({ context }, params: { participantId: string; audioEnabled: boolean; videoEnabled: boolean }) => {
        const participant = context.participants.get(params.participantId);
        if (!participant || participant.isLocal) return context.participants;

        const newParticipants = new Map(context.participants);
        newParticipants.set(params.participantId, {
          ...participant,
          audioEnabled: params.audioEnabled,
          videoEnabled: params.videoEnabled,
        });
        return newParticipants;
      },
    }),

    setConnectionState: assign({
      connectionState: (_, params: { state: RTCPeerConnectionState }) => params.state,
    }),

    setIceConnectionState: assign({
      iceConnectionState: (_, params: { state: RTCIceConnectionState }) => params.state,
    }),

    setConnectionQuality: assign({
      connectionQuality: (_, params: { quality: 'good' | 'poor'; reason: string | null; packetLossRatio: number }) =>
        params.quality,
      connectionQualityReason: (
        _,
        params: { quality: 'good' | 'poor'; reason: string | null; packetLossRatio: number },
      ) => params.reason,
      packetLossRatio: (_, params: { quality: 'good' | 'poor'; reason: string | null; packetLossRatio: number }) =>
        params.packetLossRatio,
    }),

    setReconnecting: assign({
      isReconnecting: (_, params: { reconnecting: boolean }) => params.reconnecting,
    }),

    setError: assign({
      error: (_, params: { error: string }) => params.error,
    }),

    setGuestChatToken: assign({
      guestChatToken: (_, params: { guestChatToken: string | null }) => params.guestChatToken,
    }),


    muteParticipant: (_, params: { participantId: string }) => {
      getSignalingService()?.sendMuteParticipant(params.participantId);
    },

    setReceiveQuality: assign({
      receiveQualities: ({ context }, params: { participantId: string; quality: ReceiveQuality }) =>
        new Map(context.receiveQualities).set(params.participantId, params.quality),
    }),

    setAutoReceiveLayer: assign({
      autoReceiveLayers: ({ context }, params: { participantId: string; layer: VideoLayer }) =>
        context.autoReceiveLayers.get(params.participantId) === params.layer
          ? context.autoReceiveLayers
          : new Map(context.autoReceiveLayers).set(params.participantId, params.layer),
    }),

    forgetReceiveQuality: assign({
      receiveQualities: ({ context }, params: { participantId: string }) => withoutKey(context.receiveQualities, params),
      autoReceiveLayers: ({ context }, params: { participantId: string }) =>
        withoutKey(context.autoReceiveLayers, params),
    }),

    // Sends the layer the participant's choice receives to the SFU. Without a choice or an Auto layer it receives the
    // SFU's default (top) layer and needs nothing.
    sendReceiveLayer: ({ context }, params: { participantId: string }) => {
      const quality = context.receiveQualities.get(params.participantId);
      const autoLayer = context.autoReceiveLayers.get(params.participantId);
      if (!quality && !autoLayer) return;
      try {
        getSignalingService()?.sendReceiveLayer(
          params.participantId,
          receiveLayerOf(quality ?? DEFAULT_RECEIVE_QUALITY, autoLayer),
        );
      } catch (error) {
        // A dropped connection forgets the choice on the SFU; it is sent again after the rejoin.
        console.warn('[webrtcMachine] Could not send the receive layer:', error);
      }
    },

    // Only you can turn your microphone back on, so the mute is kept like one from your own button.
    announceMutedBy: (_, params: { participantName: string }) => {
      saveCallSettings({ micOn: false });
      toast({ title: i18n.global.t('meeting.participant.mutedYou', { name: params.participantName }) });
    },

    toggleLocalAudio: assign({
      participants: ({ context }, params: { participantId: string; enabled: boolean }) => {
        const participant = context.participants.get(params.participantId);
        if (!participant?.isLocal || !context.localStream) return context.participants;

        context.localStream.getAudioTracks().forEach((track) => {
          track.enabled = params.enabled;
        });

        const newParticipants = new Map(context.participants);
        newParticipants.set(params.participantId, {
          ...participant,
          audioEnabled: params.enabled,
        });

        // Notify server
        getSignalingService()?.sendMediaStateChanged(params.enabled, participant.videoEnabled);

        return newParticipants;
      },
    }),

    toggleLocalVideo: assign({
      participants: ({ context }, params: { participantId: string; enabled: boolean }) => {
        const participant = context.participants.get(params.participantId);
        if (!participant?.isLocal || !context.localStream) return context.participants;

        context.localStream.getVideoTracks().forEach((track) => {
          track.enabled = params.enabled;
        });

        const newParticipants = new Map(context.participants);
        newParticipants.set(params.participantId, {
          ...participant,
          videoEnabled: params.enabled,
        });

        // Notify server
        getSignalingService()?.sendMediaStateChanged(participant.audioEnabled, params.enabled);

        return newParticipants;
      },
    }),

    cleanup: ({ context }) => {
      console.log('[webrtcMachine] Cleaning up...');

      // Stop local stream tracks
      context.localStream?.getTracks().forEach((track) => track.stop());

      // Cleanup services
      const { webrtcService, signalingService } = getServices();
      webrtcService?.cleanup();
      signalingService?.disconnect();

      // Clear module-level services
      clearServices();
    },

    // A rejoin gets a new participant ID and the server re-announces everyone, so the old roster is dropped.
    resetRoomMembers: assign({
      localParticipantId: () => null,
      participants: () => new Map(),
      streamOwnerMap: () => new Map<string, string>(),
      guestChatToken: () => null,
    }),
    resetContext: assign({
      localStream: null,
      participants: () => new Map<string, Participant>(),
      localParticipantId: null,
      localParticipantName: '',
      roomId: null,
      roomPassword: null,
      callSessionId: null,
      conversationId: null,
      collapsed: false,
      connectionState: null,
      iceConnectionState: null,
      connectionQuality: 'good',
      connectionQualityReason: null,
      packetLossRatio: 0,
      isReconnecting: false,
      streamOwnerMap: () => new Map<string, string>(),
      receiveQualities: () => new Map<string, ReceiveQuality>(),
      autoReceiveLayers: () => new Map<string, VideoLayer>(),
      guestChatToken: null,
      error: null,
    }),
  },
  guards: {
    // Auto's new layer is only sent while the participant is on Auto and it differs from what they receive now.
    changesReceivedLayer: ({ context, event }) => {
      if (event.type !== 'AUTO_RECEIVE_LAYER') return false;
      const quality = context.receiveQualities.get(event.participantId) ?? DEFAULT_RECEIVE_QUALITY;
      if (quality !== 'auto') return false;
      return receiveLayerOf(quality, context.autoReceiveLayers.get(event.participantId)) !== event.layer;
    },
    isConnectionConnected: ({ context }) => context.connectionState === 'connected',
    isConnectionFailed: ({ context }) => context.connectionState === 'failed',
  },
}).createMachine({
  id: 'webrtcMachine',
  initial: 'idle',
  context: initialContext,
  states: {
    idle: {
      on: {
        INIT_MEDIA: {
          target: 'initializingMedia',
          actions: [{ type: 'setParticipantName', params: ({ event }) => ({ name: event.participantName }) }],
        },
      },
    },

    initializingMedia: {
      on: {
        LEAVE_ROOM: {
          target: 'idle',
          actions: ['cleanup', 'resetContext'],
        },
      },
      invoke: {
        id: 'initMedia',
        src: 'initMedia',
        input: ({ event }) => {
          if (event.type === 'INIT_MEDIA') {
            return {
              participantName: event.participantName,
              deviceConstraints: event.deviceConstraints,
            };
          }
          return {};
        },
        onDone: {
          target: 'mediaReady',
          actions: [{ type: 'setLocalStream', params: ({ event }) => ({ stream: event.output }) }],
        },
        onError: {
          target: 'error',
          actions: [
            {
              type: 'setError',
              params: ({ event }) => ({
                error: event.error instanceof Error ? event.error.message : i18n.global.t('errors.mediaInitialization'),
              }),
            },
          ],
        },
      },
    },

    mediaReady: {
      on: {
        JOIN_ROOM: {
          target: 'connected',
          actions: [
            { type: 'setRoomId', params: ({ event }) => ({ roomId: event.roomId, password: event.password }) },
            {
              type: 'setCallIds',
              params: ({ event }) => ({ callSessionId: event.callSessionId, conversationId: event.conversationId }),
            },
            { type: 'setParticipantName', params: ({ event }) => ({ name: event.participantName }) },
          ],
        },
        LEAVE_ROOM: {
          target: 'idle',
          actions: ['cleanup', 'resetContext'],
        },
      },
    },

    // Parent state that keeps the joinRoom actor alive across joiningRoom and inCall
    connected: {
      initial: 'joiningRoom',
      invoke: {
        id: 'joinRoom',
        src: 'joinRoom',
        input: ({ context }) => ({
          roomId: context.roomId!,
          participantName: context.localParticipantName,
          password: context.roomPassword,
          localStream: context.localStream!,
        }),
      },
      // Events handled at parent level (available in both child states)
      on: {
        // The call screen collapses to the mini call and back; the call itself runs on (ADR 0001).
        COLLAPSE: { actions: [{ type: 'setCollapsed', params: { collapsed: true } }] },
        EXPAND: { actions: [{ type: 'setCollapsed', params: { collapsed: false } }] },
        SIGNALING_LOST: {
          actions: [
            { type: 'setReconnecting', params: { reconnecting: true } },
            {
              type: 'setConnectionQuality',
              params: () => ({
                quality: 'poor',
                reason: i18n.global.t('errors.connectionInterrupted'),
                packetLossRatio: 0,
              }),
            },
          ],
        },
        SIGNALING_RESTORED: {
          actions: ['resetRoomMembers'],
        },
        JOINED: {
          actions: [
            { type: 'setLocalParticipant', params: ({ event }) => ({ participantId: event.participantId }) },
            { type: 'setGuestChatToken', params: ({ event }) => ({ guestChatToken: event.guestChatToken ?? null }) },
          ],
        },
        STREAM_OWNER: {
          actions: [
            {
              type: 'setStreamOwner',
              params: ({ event }) => ({ streamId: event.streamId, participantId: event.participantId }),
            },
          ],
        },
        PARTICIPANT_JOINED: {
          actions: [
            {
              type: 'addRemoteParticipant',
              params: ({ event }) => ({
                participantId: event.participantId,
                participantName: event.participantName,
                screenShareOf: event.screenShareOf,
              }),
            },
            { type: 'sendReceiveLayer', params: ({ event }) => ({ participantId: event.participantId }) },
          ],
        },
        PARTICIPANT_LEFT: {
          actions: [
            { type: 'removeParticipant', params: ({ event }) => ({ participantId: event.participantId }) },
            { type: 'forgetReceiveQuality', params: ({ event }) => ({ participantId: event.participantId }) },
          ],
        },
        REMOTE_TRACK_RECEIVED: {
          actions: [
            {
              type: 'assignStreamToParticipant',
              params: ({ event }) => ({ streamId: event.streamId, stream: event.stream }),
            },
          ],
        },
        MEDIA_STATE_CHANGED: {
          actions: [
            {
              type: 'updateMediaState',
              params: ({ event }) => ({
                participantId: event.participantId,
                audioEnabled: event.audioEnabled,
                videoEnabled: event.videoEnabled,
              }),
            },
          ],
        },
        ICE_CONNECTION_STATE_CHANGED: [
          {
            guard: ({ event }) => event.state === 'connected' || event.state === 'completed',
            target: '.inCall',
            actions: [
              { type: 'setIceConnectionState', params: ({ event }) => ({ state: event.state }) },
              {
                type: 'setConnectionQuality',
                params: () => ({ quality: 'good', reason: null, packetLossRatio: 0 }),
              },
            ],
          },
          {
            guard: ({ event }) => event.state === 'failed',
            target: '#webrtcMachine.error',
            actions: [
              { type: 'setIceConnectionState', params: ({ event }) => ({ state: event.state }) },
              { type: 'setError', params: () => ({ error: i18n.global.t('errors.iceFailed') }) },
              'cleanup',
            ],
          },
          {
            guard: ({ event }) => event.state === 'disconnected',
            actions: [
              { type: 'setIceConnectionState', params: ({ event }) => ({ state: event.state }) },
              {
                type: 'setConnectionQuality',
                params: () => ({
                  quality: 'poor',
                  reason: i18n.global.t('errors.connectionInterrupted'),
                  packetLossRatio: 0,
                }),
              },
            ],
          },
          {
            actions: [{ type: 'setIceConnectionState', params: ({ event }) => ({ state: event.state }) }],
          },
        ],
        CONNECTION_QUALITY_CHANGED: [
          {
            guard: ({ context, event }) =>
              event.stats.quality === 'good' && context.iceConnectionState !== 'disconnected',
            actions: [
              {
                type: 'setConnectionQuality',
                params: ({ event }) => ({
                  quality: event.stats.quality,
                  reason: event.stats.reason,
                  packetLossRatio: event.stats.packetLossRatio,
                }),
              },
            ],
          },
          {
            guard: ({ event }) => event.stats.quality === 'poor',
            actions: [
              {
                type: 'setConnectionQuality',
                params: ({ event }) => ({
                  quality: event.stats.quality,
                  reason: event.stats.reason,
                  packetLossRatio: event.stats.packetLossRatio,
                }),
              },
            ],
          },
        ],
        CONNECTION_TIMEOUT: {
          target: '#webrtcMachine.error',
          actions: [
            { type: 'setError', params: () => ({ error: i18n.global.t('errors.connectionLost') }) },
            {
              type: 'setConnectionQuality',
              params: () => ({ quality: 'poor', reason: i18n.global.t('errors.connectionLost'), packetLossRatio: 0 }),
            },
            'cleanup',
          ],
        },
        SERVER_ERROR: {
          target: 'error',
          actions: [{ type: 'setError', params: ({ event }) => ({ error: event.message }) }],
        },
        LEAVE_ROOM: {
          target: 'endingCall',
        },
        MUTE_PARTICIPANT: {
          actions: [{ type: 'muteParticipant', params: ({ event }) => ({ participantId: event.participantId }) }],
        },
        // Your own microphone and camera work as soon as you are in the room, also while the connection is
        // still being set up; the tracks are local and the room learns the state over signaling.
        TOGGLE_AUDIO: {
          actions: [
            {
              type: 'toggleLocalAudio',
              params: ({ event }) => ({ participantId: event.participantId, enabled: event.enabled }),
            },
          ],
        },
        TOGGLE_VIDEO: {
          actions: [
            {
              type: 'toggleLocalVideo',
              params: ({ event }) => ({ participantId: event.participantId, enabled: event.enabled }),
            },
          ],
        },
        SET_RECEIVE_QUALITY: {
          actions: [
            {
              type: 'setReceiveQuality',
              params: ({ event }) => ({ participantId: event.participantId, quality: event.quality }),
            },
            { type: 'sendReceiveLayer', params: ({ event }) => ({ participantId: event.participantId }) },
          ],
        },
        AUTO_RECEIVE_LAYER: [
          {
            guard: 'changesReceivedLayer',
            actions: [
              {
                type: 'setAutoReceiveLayer',
                params: ({ event }) => ({ participantId: event.participantId, layer: event.layer }),
              },
              { type: 'sendReceiveLayer', params: ({ event }) => ({ participantId: event.participantId }) },
            ],
          },
          {
            actions: [
              {
                type: 'setAutoReceiveLayer',
                params: ({ event }) => ({ participantId: event.participantId, layer: event.layer }),
              },
            ],
          },
        ],
        MUTED_BY: {
          actions: [
            {
              type: 'toggleLocalAudio',
              params: ({ context }) => ({ participantId: context.localParticipantId ?? '', enabled: false }),
            },
            { type: 'announceMutedBy', params: ({ event }) => ({ participantName: event.participantName }) },
          ],
        },
      },
      states: {
        joiningRoom: {
          on: {
            CONNECTION_STATE_CHANGED: [
              {
                guard: ({ event }) => event.state === 'connected',
                target: 'inCall',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  {
                    type: 'setConnectionQuality',
                    params: () => ({ quality: 'good', reason: null, packetLossRatio: 0 }),
                  },
                ],
              },
              {
                guard: ({ event }) => event.state === 'failed',
                target: '#webrtcMachine.error',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  { type: 'setError', params: () => ({ error: i18n.global.t('errors.peerFailed') }) },
                  'cleanup',
                ],
              },
              {
                guard: ({ event }) => event.state === 'disconnected',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  {
                    type: 'setConnectionQuality',
                    params: () => ({
                      quality: 'poor',
                      reason: i18n.global.t('errors.connectionInterrupted'),
                      packetLossRatio: 0,
                    }),
                  },
                ],
              },
              {
                actions: [{ type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) }],
              },
            ],
          },
        },
        inCall: {
          on: {
            CONNECTION_STATE_CHANGED: [
              {
                guard: ({ event }) => event.state === 'failed',
                target: '#webrtcMachine.error',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  {
                    type: 'setError',
                    params: ({ event }) => ({
                      error: i18n.global.t('errors.connectionState', { state: event.state }),
                    }),
                  },
                  'cleanup',
                ],
              },
              {
                guard: ({ event }) => event.state === 'connected',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  { type: 'setReconnecting', params: { reconnecting: false } },
                  {
                    type: 'setConnectionQuality',
                    params: () => ({ quality: 'good', reason: null, packetLossRatio: 0 }),
                  },
                ],
              },
              {
                guard: ({ event }) => event.state === 'disconnected',
                actions: [
                  { type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) },
                  { type: 'setReconnecting', params: { reconnecting: true } },
                  {
                    type: 'setConnectionQuality',
                    params: () => ({
                      quality: 'poor',
                      reason: i18n.global.t('errors.connectionInterrupted'),
                      packetLossRatio: 0,
                    }),
                  },
                ],
              },
              {
                actions: [{ type: 'setConnectionState', params: ({ event }) => ({ state: event.state }) }],
              },
            ],
          },
        },
      },
    },

    endingCall: {
      entry: ['cleanup', 'resetContext'],
      always: {
        target: 'idle',
      },
    },

    error: {
      on: {
        RETRY: {
          target: 'idle',
          actions: ['cleanup', 'resetContext'],
        },
        LEAVE_ROOM: {
          target: 'idle',
          actions: ['cleanup', 'resetContext'],
        },
      },
    },
  },
});
