import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { useMeetingChat } from '@/composables/useMeetingChat';
import { type Conversation, SocialApiError, socialApi } from '@/services/social-api';

vi.mock('@/services/social-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/social-api')>();
  return { ...actual, socialApi: { ...actual.socialApi, openMeetingChat: vi.fn() } };
});

const api = vi.mocked(socialApi);

function meetingChat(id: string): Conversation {
  return {
    id,
    kind: 'meeting',
    title: null,
    accessPolicy: null,
    groupCode: null,
    avatarUrl: null,
    role: null,
    otherUserId: null,
    messageCount: 0,
    unreadCount: 0,
    markedUnread: false,
    pinnedAt: null,
    createdAt: '2026-12-21T10:00:00Z',
    updatedAt: '2026-12-21T10:00:00Z',
    liveCall: null,
  };
}

function setup(inRoom = false) {
  const state = { roomId: ref<string | null>('room-1'), accessToken: ref<string | null>('token'), inRoom: ref(inRoom) };
  return { ...state, chat: useMeetingChat(state) };
}

describe('useMeetingChat', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("opens the room's meeting chat once the user is in the room", async () => {
    api.openMeetingChat.mockResolvedValue(meetingChat('chat-1'));
    const { inRoom, chat } = setup();
    await flushPromises();
    expect(api.openMeetingChat).not.toHaveBeenCalled();
    expect(chat.conversationId.value).toBeNull();

    inRoom.value = true;
    await flushPromises();

    expect(api.openMeetingChat).toHaveBeenCalledWith('token', 'room-1');
    expect(chat.conversationId.value).toBe('chat-1');
  });

  it('has no meeting chat after leaving and opens it again on rejoining', async () => {
    api.openMeetingChat.mockResolvedValue(meetingChat('chat-1'));
    const { inRoom, chat } = setup(true);
    await flushPromises();

    inRoom.value = false;
    await flushPromises();
    expect(chat.conversationId.value).toBeNull();

    inRoom.value = true;
    await flushPromises();
    expect(api.openMeetingChat).toHaveBeenCalledTimes(2);
    expect(chat.conversationId.value).toBe('chat-1');
  });

  it('ignores an answer that arrives after the user left', async () => {
    let answer: (chat: Conversation) => void = () => {};
    api.openMeetingChat.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { inRoom, chat } = setup(true);

    inRoom.value = false;
    answer(meetingChat('chat-1'));
    await flushPromises();

    expect(chat.conversationId.value).toBeNull();
  });

  it('has no meeting chat when the server refuses it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.openMeetingChat.mockRejectedValue(new SocialApiError('Join the meeting to use its chat', 403));
    const { chat } = setup(true);
    await flushPromises();

    expect(chat.conversationId.value).toBeNull();
    error.mockRestore();
  });
});
