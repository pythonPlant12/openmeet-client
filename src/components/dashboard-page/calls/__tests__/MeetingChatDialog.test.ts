import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';

import MeetingChatDialog from '@/components/dashboard-page/calls/MeetingChatDialog.vue';
import { type Conversation, type ConversationMessage, SocialApiError, socialApi } from '@/services/social-api';

vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/services/social-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/social-api')>();
  return {
    ...actual,
    socialApi: {
      ...actual.socialApi,
      openMeetingChat: vi.fn(),
      getConversation: vi.fn(),
      listConversationMessages: vi.fn(),
      loadConversationAttachment: vi.fn(),
    },
  };
});

enableAutoUnmount(afterEach);

const api = vi.mocked(socialApi);
const passthrough = { template: '<div><slot /></div>' };

const meetingChat: Conversation = {
  id: 'meeting-chat',
  kind: 'meeting',
  title: null,
  accessPolicy: null,
  groupCode: null,
  avatarUrl: null,
  role: null,
  otherUserId: null,
  messageCount: 1,
  unreadCount: 0,
  markedUnread: false,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  liveCall: null,
  pinnedAt: null,
};

const bobMessage: ConversationMessage = {
  sequence: 1,
  conversationId: 'meeting-chat',
  senderId: 'bob',
  senderName: 'Bob',
  content: 'Slides are in the chat',
  createdAt: '2026-12-01T10:01:00Z',
  reactions: [{ emoji: '👍', count: 1, reactedByMe: false }],
  attachments: [],
};

function mountDialog() {
  return mount(MeetingChatDialog, {
    props: { open: true, roomId: 'room-1', accessToken: 'token', localUserId: 'me' },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false })],
      stubs: {
        Dialog: passthrough,
        HarborDialogContent: passthrough,
        DialogHeader: passthrough,
        DialogTitle: passthrough,
        DialogDescription: passthrough,
      },
    },
  });
}

describe('MeetingChatDialog', () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn();
    api.openMeetingChat.mockResolvedValue(meetingChat);
    api.getConversation.mockResolvedValue(meetingChat);
    api.listConversationMessages.mockResolvedValue({
      messages: [bobMessage],
      nextBefore: null,
      firstUnreadSequence: null,
      deliveredThroughSequence: 0,
      readThroughSequence: 0,
    } as Awaited<ReturnType<typeof socialApi.listConversationMessages>>);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the meeting's chat read-only, with no composer, replies, or reactions", async () => {
    const wrapper = mountDialog();
    await flushPromises();

    expect(api.openMeetingChat).toHaveBeenCalledWith('token', 'room-1');
    const bubble = wrapper.get('[data-message-bubble]');
    expect(bubble.text()).toContain('Slides are in the chat');
    expect(wrapper.text()).toContain('Bob');
    expect(bubble.attributes('data-repliable')).toBe('false');
    expect(wrapper.get('[data-reaction-chip]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-message-editor]').exists()).toBe(false);
    expect(wrapper.find('[data-chat-read-only]').exists()).toBe(true);
  });

  it('explains when the server refuses the chat to someone who never joined the meeting', async () => {
    api.openMeetingChat.mockRejectedValue(new SocialApiError('Join the meeting to use its chat', 403));
    const wrapper = mountDialog();
    await flushPromises();

    expect(wrapper.find('[data-message-bubble]').exists()).toBe(false);
    expect(wrapper.get('[data-meeting-chat-error]').text()).toContain('Only people who joined this meeting');
  });
});
