import { describe, expect, it, vi } from 'vitest';
import { createActor, fromCallback, fromPromise, waitFor } from 'xstate';

import { toast } from '@/components/ui/toast';
import { loadCallSettings } from '@/lib/call-settings';

import { webrtcMachine } from '../index';

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

const signaling = vi.hoisted(() => ({
  sendReceiveLayer: vi.fn(),
  sendMediaStateChanged: vi.fn(),
  sendMuteParticipant: vi.fn(),
}));
vi.mock('../actors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../actors')>()),
  getSignalingService: () => signaling,
}));

describe('WebRTC Machine', () => {
  const createTestActor = () => {
    const machine = webrtcMachine.provide({
      actors: {
        initMedia: fromPromise(async () => ({ getTracks: () => [] }) as unknown as MediaStream),
        joinRoom: fromCallback(({ sendBack }) => {
          sendBack({ type: 'JOINED', participantId: 'participant-1', participantName: 'Alice' });
          sendBack({ type: 'CONNECTION_STATE_CHANGED', state: 'connected' });
        }),
      },
    });

    return createActor(machine);
  };

  it('returns to idle when leaving during media initialization', () => {
    const machine = webrtcMachine.provide({
      actors: {
        initMedia: fromPromise(() => new Promise<MediaStream>(() => {})),
      },
    });
    const actor = createActor(machine);
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    expect(actor.getSnapshot().matches('initializingMedia')).toBe(true);

    actor.send({ type: 'LEAVE_ROOM' });

    expect(actor.getSnapshot().matches('idle')).toBe(true);
    expect(actor.getSnapshot().context.localParticipantName).toBe('');

    actor.stop();
  });

  it('collapses and expands the active call without leaving it, and keeps the call ids until it ends', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({
      type: 'JOIN_ROOM',
      roomId: 'sfu-room-1',
      participantName: 'Alice',
      callSessionId: 'call-1',
      conversationId: 'conversation-1',
    });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    expect(actor.getSnapshot().context.collapsed).toBe(false);
    expect(actor.getSnapshot().context.callSessionId).toBe('call-1');
    expect(actor.getSnapshot().context.conversationId).toBe('conversation-1');

    actor.send({ type: 'COLLAPSE' });
    expect(actor.getSnapshot().matches({ connected: 'inCall' })).toBe(true);
    expect(actor.getSnapshot().context.collapsed).toBe(true);

    actor.send({ type: 'EXPAND' });
    expect(actor.getSnapshot().matches({ connected: 'inCall' })).toBe(true);
    expect(actor.getSnapshot().context.collapsed).toBe(false);

    actor.send({ type: 'COLLAPSE' });
    actor.send({ type: 'LEAVE_ROOM' });
    expect(actor.getSnapshot().matches('idle')).toBe(true);
    expect(actor.getSnapshot().context.collapsed).toBe(false);
    expect(actor.getSnapshot().context.callSessionId).toBeNull();
    expect(actor.getSnapshot().context.conversationId).toBeNull();

    actor.stop();
  });

  it('keeps an active call alive through a transient disconnected connection state', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'CONNECTION_STATE_CHANGED', state: 'disconnected' });

    const snapshot = actor.getSnapshot();
    expect(snapshot.matches({ connected: 'inCall' })).toBe(true);
    expect(snapshot.context.connectionState).toBe('disconnected');
    expect(snapshot.context.connectionQuality).toBe('poor');
    expect(snapshot.context.error).toBeNull();

    actor.stop();
  });

  it('moves to error when a peer connection fails', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'CONNECTION_STATE_CHANGED', state: 'failed' });

    await waitFor(actor, (state) => state.matches('error'));
    expect(actor.getSnapshot().context.error).toBe('Connection failed');

    actor.stop();
  });

  it('enters the call when ICE connects before the peer connection reports connected', async () => {
    const machine = webrtcMachine.provide({
      actors: {
        initMedia: fromPromise(async () => ({ getTracks: () => [] }) as unknown as MediaStream),
        joinRoom: fromCallback(({ sendBack }) => {
          sendBack({ type: 'JOINED', participantId: 'participant-1', participantName: 'Alice' });
          sendBack({ type: 'CONNECTION_STATE_CHANGED', state: 'connecting' });
          sendBack({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'connected' });
        }),
      },
    });
    const actor = createActor(machine);
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    expect(actor.getSnapshot().context.connectionState).toBe('connecting');
    expect(actor.getSnapshot().context.iceConnectionState).toBe('connected');

    actor.stop();
  });

  it('moves to error when ICE fails while joining', async () => {
    const machine = webrtcMachine.provide({
      actors: {
        initMedia: fromPromise(async () => ({ getTracks: () => [] }) as unknown as MediaStream),
        joinRoom: fromCallback(({ sendBack }) => {
          sendBack({ type: 'JOINED', participantId: 'participant-1', participantName: 'Alice' });
          sendBack({ type: 'CONNECTION_STATE_CHANGED', state: 'connecting' });
        }),
      },
    });
    const actor = createActor(machine);
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'joiningRoom' }));
    actor.send({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'failed' });

    await waitFor(actor, (state) => state.matches('error'));
    expect(actor.getSnapshot().context.iceConnectionState).toBe('failed');
    expect(actor.getSnapshot().context.error).toBe('ICE connection failed');

    actor.stop();
  });

  it('marks connection quality poor without leaving the call', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({
      type: 'CONNECTION_QUALITY_CHANGED',
      stats: {
        quality: 'poor',
        packetLossRatio: 0.12,
        roundTripTime: 0.2,
        jitter: 0.01,
        reason: 'Packet loss is 12%',
        hasRecentMediaActivity: true,
        remoteVideoFrozen: false,
      },
    });

    const snapshot = actor.getSnapshot();
    expect(snapshot.matches({ connected: 'inCall' })).toBe(true);
    expect(snapshot.context.connectionQuality).toBe('poor');
    expect(snapshot.context.connectionQualityReason).toBe('Packet loss is 12%');
    expect(snapshot.context.packetLossRatio).toBe(0.12);

    actor.stop();
  });

  it('clears poor connection quality when ICE reconnects', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'disconnected' });
    expect(actor.getSnapshot().context.connectionQuality).toBe('poor');

    actor.send({
      type: 'CONNECTION_QUALITY_CHANGED',
      stats: {
        quality: 'good',
        packetLossRatio: 0,
        roundTripTime: 0.1,
        jitter: 0.01,
        reason: null,
        hasRecentMediaActivity: true,
        remoteVideoFrozen: false,
      },
    });
    expect(actor.getSnapshot().context.connectionQuality).toBe('poor');

    actor.send({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'connected' });

    expect(actor.getSnapshot().context.connectionQuality).toBe('good');
    expect(actor.getSnapshot().context.connectionQualityReason).toBeNull();

    actor.stop();
  });

  it('moves to error when disconnected ICE times out', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'disconnected' });
    actor.send({ type: 'CONNECTION_TIMEOUT' });

    await waitFor(actor, (state) => state.matches('error'));
    expect(actor.getSnapshot().context.error).toBe('Connection lost');

    actor.stop();
  });

  it('removes a participant when the server reports they left', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));

    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-2', participantName: 'Bob' });
    actor.send({
      type: 'STREAM_OWNER',
      streamId: 'stream-2',
      participantId: 'participant-2',
      participantName: 'Bob',
    });
    expect(actor.getSnapshot().context.participants.has('participant-2')).toBe(true);
    expect(actor.getSnapshot().context.streamOwnerMap.get('stream-2')).toBe('participant-2');

    actor.send({ type: 'PARTICIPANT_LEFT', participantId: 'participant-2' });
    expect(actor.getSnapshot().context.participants.has('participant-2')).toBe(false);
    expect(actor.getSnapshot().context.streamOwnerMap.has('stream-2')).toBe(false);

    actor.stop();
  });

  it("keeps a guest's meeting chat pass from the join until the call ends or the room is rejoined", async () => {
    const actor = createActor(
      webrtcMachine.provide({
        actors: {
          initMedia: fromPromise(async () => ({ getTracks: () => [] }) as unknown as MediaStream),
          joinRoom: fromCallback(({ sendBack }) => {
            sendBack({
              type: 'JOINED',
              participantId: 'participant-1',
              participantName: 'Guest',
              guestChatToken: 'guest-pass',
            });
            sendBack({ type: 'CONNECTION_STATE_CHANGED', state: 'connected' });
          }),
        },
      }),
    );
    actor.start();
    expect(actor.getSnapshot().context.guestChatToken).toBeNull();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Guest' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Guest' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));
    expect(actor.getSnapshot().context.guestChatToken).toBe('guest-pass');

    // The server ends the pass with the old connection; the rejoin brings a new one.
    actor.send({ type: 'SIGNALING_RESTORED' });
    expect(actor.getSnapshot().context.guestChatToken).toBeNull();
    actor.send({ type: 'JOINED', participantId: 'participant-2', participantName: 'Guest', guestChatToken: 'new-pass' });
    expect(actor.getSnapshot().context.guestChatToken).toBe('new-pass');

    actor.send({ type: 'LEAVE_ROOM' });
    expect(actor.getSnapshot().context.guestChatToken).toBeNull();
    actor.stop();
  });

  it("sends the viewer's video choice for another person and keeps it until the call ends", async () => {
    const actor = createTestActor();
    actor.start();
    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));
    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-2', participantName: 'Bob' });
    expect(actor.getSnapshot().context.receiveQualities.get('participant-2')).toBeUndefined();

    actor.send({ type: 'SET_RECEIVE_QUALITY', participantId: 'participant-2', quality: 'low' });
    expect(signaling.sendReceiveLayer).toHaveBeenLastCalledWith('participant-2', 'low');
    expect(actor.getSnapshot().context.receiveQualities.get('participant-2')).toBe('low');

    // A rejoin after the signaling dropped: the SFU forgot the choice, so it goes again when Bob is announced.
    signaling.sendReceiveLayer.mockClear();
    actor.send({ type: 'SIGNALING_RESTORED' });
    actor.send({ type: 'JOINED', participantId: 'participant-9', participantName: 'Alice' });
    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-2', participantName: 'Bob' });
    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-3', participantName: 'Cy' });
    expect(signaling.sendReceiveLayer.mock.calls).toEqual([['participant-2', 'low']]);

    actor.send({ type: 'PARTICIPANT_LEFT', participantId: 'participant-2' });
    expect(actor.getSnapshot().context.receiveQualities.has('participant-2')).toBe(false);

    actor.send({ type: 'SET_RECEIVE_QUALITY', participantId: 'participant-3', quality: 'off' });
    actor.send({ type: 'LEAVE_ROOM' });
    expect(actor.getSnapshot().context.receiveQualities.size).toBe(0);
    actor.stop();
  });

  it("sends the layer Auto picks for another person's tiles only when it changes", async () => {
    const actor = createTestActor();
    actor.start();
    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));
    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-2', participantName: 'Bob' });
    signaling.sendReceiveLayer.mockClear();

    // The SFU starts on the top layer, so Auto picking it needs no message.
    actor.send({ type: 'AUTO_RECEIVE_LAYER', participantId: 'participant-2', layer: 'high' });
    actor.send({ type: 'AUTO_RECEIVE_LAYER', participantId: 'participant-2', layer: 'low' });
    actor.send({ type: 'AUTO_RECEIVE_LAYER', participantId: 'participant-2', layer: 'low' });
    actor.send({ type: 'AUTO_RECEIVE_LAYER', participantId: 'participant-2', layer: 'medium' });
    expect(signaling.sendReceiveLayer.mock.calls).toEqual([
      ['participant-2', 'low'],
      ['participant-2', 'medium'],
    ]);

    // A fixed choice wins over Auto; going back to Auto receives what the tiles picked meanwhile.
    signaling.sendReceiveLayer.mockClear();
    actor.send({ type: 'SET_RECEIVE_QUALITY', participantId: 'participant-2', quality: 'high' });
    actor.send({ type: 'AUTO_RECEIVE_LAYER', participantId: 'participant-2', layer: 'low' });
    actor.send({ type: 'SET_RECEIVE_QUALITY', participantId: 'participant-2', quality: 'auto' });
    expect(signaling.sendReceiveLayer.mock.calls).toEqual([
      ['participant-2', 'high'],
      ['participant-2', 'low'],
    ]);

    // After a rejoin the SFU starts on the top layer again, so Auto's layer goes again.
    signaling.sendReceiveLayer.mockClear();
    actor.send({ type: 'SIGNALING_RESTORED' });
    actor.send({ type: 'JOINED', participantId: 'participant-9', participantName: 'Alice' });
    actor.send({ type: 'PARTICIPANT_JOINED', participantId: 'participant-2', participantName: 'Bob' });
    expect(signaling.sendReceiveLayer.mock.calls).toEqual([['participant-2', 'low']]);

    actor.send({ type: 'PARTICIPANT_LEFT', participantId: 'participant-2' });
    expect(actor.getSnapshot().context.autoReceiveLayers.has('participant-2')).toBe(false);
    actor.stop();
  });

  it('turns the microphone off and says who did it when someone mutes you for everyone', async () => {
    const microphone = { enabled: true };
    const stream = { getTracks: () => [microphone], getAudioTracks: () => [microphone] } as unknown as MediaStream;
    const actor = createActor(
      webrtcMachine.provide({
        actors: {
          initMedia: fromPromise(async () => stream),
          joinRoom: fromCallback(({ sendBack }) => {
            sendBack({ type: 'JOINED', participantId: 'participant-1', participantName: 'Alice' });
            sendBack({ type: 'CONNECTION_STATE_CHANGED', state: 'connected' });
          }),
        },
      }),
    );
    actor.start();
    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({ type: 'MUTED_BY', participantName: 'Bob' });

    expect(microphone.enabled).toBe(false);
    expect(actor.getSnapshot().context.participants.get('participant-1')?.audioEnabled).toBe(false);
    expect(loadCallSettings().micOn).toBe(false);
    expect(toast).toHaveBeenCalledWith({ title: expect.stringContaining('Bob') });
    actor.stop();
  });

  it('applies microphone and camera toggles made while the connection is still being set up', async () => {
    const microphone = { enabled: true };
    const camera = { enabled: true };
    const stream = {
      getTracks: () => [microphone, camera],
      getAudioTracks: () => [microphone],
      getVideoTracks: () => [camera],
    } as unknown as MediaStream;
    const actor = createActor(
      webrtcMachine.provide({
        actors: {
          initMedia: fromPromise(async () => stream),
          joinRoom: fromCallback(({ sendBack }) => {
            sendBack({ type: 'JOINED', participantId: 'participant-1', participantName: 'Alice' });
            sendBack({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'checking' });
          }),
        },
      }),
    );
    actor.start();
    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.context.localParticipantId === 'participant-1');
    expect(actor.getSnapshot().matches({ connected: 'joiningRoom' })).toBe(true);

    actor.send({ type: 'TOGGLE_AUDIO', participantId: 'participant-1', enabled: false });
    actor.send({ type: 'TOGGLE_VIDEO', participantId: 'participant-1', enabled: false });

    const local = actor.getSnapshot().context.participants.get('participant-1');
    expect(local?.audioEnabled).toBe(false);
    expect(local?.videoEnabled).toBe(false);
    expect(microphone.enabled).toBe(false);
    expect(camera.enabled).toBe(false);

    actor.send({ type: 'ICE_CONNECTION_STATE_CHANGED', state: 'connected' });
    expect(actor.getSnapshot().matches({ connected: 'inCall' })).toBe(true);
    expect(actor.getSnapshot().context.participants.get('participant-1')?.audioEnabled).toBe(false);
    actor.stop();
  });
});
