import { describe, expect, it, vi } from 'vitest';
import { createActor, fromCallback, fromPromise, waitFor } from 'xstate';

import { toast } from '@/components/ui/toast';
import { loadCallSettings } from '@/lib/call-settings';

import { webrtcMachine } from '../index';

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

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

  it('loads room chat history before appending live messages', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({
      type: 'CHAT_HISTORY_RECEIVED',
      messages: [
        {
          id: 1,
          participantId: 'participant-2',
          participantName: 'Bob',
          message: 'Earlier message',
          timestamp: 1,
        },
      ],
    });
    actor.send({
      type: 'CHAT_MESSAGE_RECEIVED',
      id: 2,
      participantId: 'participant-2',
      participantName: 'Bob',
      message: 'Live message',
      timestamp: 2,
      replyTo: { id: 1, participantId: 'participant-2', participantName: 'Bob', message: 'Earlier message' },
    });

    expect(actor.getSnapshot().context.chatMessages.map((message) => message.message)).toEqual([
      'Earlier message',
      'Live message',
    ]);
    expect(actor.getSnapshot().context.chatMessages[1]?.replyTo?.id).toBe(1);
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

  it('replaces the reactions of the changed chat message only', async () => {
    const actor = createTestActor();
    actor.start();

    actor.send({ type: 'INIT_MEDIA', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches('mediaReady'));
    actor.send({ type: 'JOIN_ROOM', roomId: 'room-1', participantName: 'Alice' });
    await waitFor(actor, (state) => state.matches({ connected: 'inCall' }));

    actor.send({
      type: 'CHAT_HISTORY_RECEIVED',
      messages: [
        { id: 1, participantId: 'participant-2', participantName: 'Bob', message: 'One', timestamp: 1 },
        { id: 2, participantId: 'participant-2', participantName: 'Bob', message: 'Two', timestamp: 2 },
      ],
    });
    actor.send({
      type: 'CHAT_REACTIONS_CHANGED',
      messageId: 2,
      reactions: [{ emoji: '👍', participantIds: ['participant-1'] }],
    });

    const [first, second] = actor.getSnapshot().context.chatMessages;
    expect(first?.reactions).toBeUndefined();
    expect(second?.reactions).toEqual([{ emoji: '👍', participantIds: ['participant-1'] }]);
    actor.stop();
  });
});
