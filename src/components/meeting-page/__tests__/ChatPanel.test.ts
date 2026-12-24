import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter } from 'vue-router';

import { messageField, typeMessage } from '@/components/dashboard-page/chat/editor/__tests__/type-message';
import ChatPanel from '@/components/meeting-page/ChatPanel.vue';
import { type Conversation, type ConversationMessage, socialApi } from '@/services/social-api';

vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/services/social-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/social-api')>();
  return {
    ...actual,
    socialApi: {
      ...actual.socialApi,
      getConversation: vi.fn(),
      listConversationMessages: vi.fn(),
      createConversationMessage: vi.fn(),
      createConversationMessageWithAttachments: vi.fn(),
      editConversationMessage: vi.fn(),
      markMessageEditRead: vi.fn(),
      toggleMessageReaction: vi.fn(),
      searchGifs: vi.fn().mockResolvedValue([]),
      loadConversationAttachment: vi.fn(),
    },
  };
});

enableAutoUnmount(afterEach);

const passthrough = { template: '<div><slot /></div>' };

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'team',
    kind: 'group',
    title: 'Team',
    accessPolicy: 'open',
    groupCode: 'team',
    avatarUrl: null,
    role: 'member',
    otherUserId: null,
    messageCount: 2,
    unreadCount: 0,
    markedUnread: false,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    liveCall: null,
    pinnedAt: null,
    ...overrides,
  };
}

function message(sequence: number, senderId: string, content: string): ConversationMessage {
  return {
    sequence,
    conversationId: 'team',
    senderId,
    senderName: senderId === 'me' ? 'Me' : 'Bob',
    content,
    createdAt: `2026-12-01T10:0${sequence}:00Z`,
    reactions: [],
    attachments: [],
  };
}

function page(
  messages: ConversationMessage[],
  nextBefore: number | null = null,
  receipts = { deliveredThroughSequence: 0, readThroughSequence: 0 },
) {
  // The API lists newest first.
  return { messages: messages.slice().reverse(), nextBefore, firstUnreadSequence: null, ...receipts };
}

function mountCallPanel(
  open = true,
  conversationId = 'team',
  reader: { accessToken?: string; localUserId?: string; guest?: boolean } = {},
) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: passthrough }] });
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false });
  return mount(ChatPanel, {
    props: { open, conversationId, accessToken: 'token', localUserId: 'me', ...reader },
    global: {
      plugins: [router, i18n],
      stubs: {
        Sheet: passthrough,
        SheetContent: passthrough,
        SheetHeader: passthrough,
        SheetTitle: passthrough,
        SheetDescription: passthrough,
      },
    },
  });
}

type CallPanel = ReturnType<typeof mountCallPanel>;
const lastBubble = (wrapper: CallPanel) => wrapper.findAll('[data-message-bubble]').slice(-1)[0]!;
const lastUnreadCount = (wrapper: CallPanel) => wrapper.emitted('unread-count')!.slice(-1)[0];

describe('ChatPanel in a call', () => {
  beforeEach(() => {
    // jsdom does not scroll; the thread scrolls to the newest message after each load.
    Element.prototype.scrollTo = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:attachment');
    URL.revokeObjectURL = vi.fn();
    api.loadConversationAttachment.mockResolvedValue(new Blob(['photo']));
    api.getConversation.mockResolvedValue(conversation());
    api.listConversationMessages.mockResolvedValue(page([message(1, 'bob', 'Before the call')]));
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the conversation's earlier messages", async () => {
    const wrapper = mountCallPanel();
    await flushPromises();

    expect(api.listConversationMessages).toHaveBeenCalledWith('token', 'team', undefined, 50);
    expect(wrapper.findAll('[data-message-bubble]').map((bubble) => bubble.text())).toEqual([
      expect.stringContaining('Before the call'),
    ]);
  });

  it('loads older messages when the reader scrolls to the top', async () => {
    api.listConversationMessages
      .mockResolvedValueOnce(page([message(2, 'bob', 'Latest')], 2))
      .mockResolvedValueOnce(page([message(1, 'bob', 'Oldest')]));
    const wrapper = mountCallPanel();
    await flushPromises();

    wrapper.findComponent({ name: 'ChatThread' }).vm.$emit('scroll-top');
    await flushPromises();

    expect(api.listConversationMessages).toHaveBeenLastCalledWith('token', 'team', 2, 50);
    expect(wrapper.findAll('[data-message-bubble]').map((bubble) => bubble.text())).toEqual([
      expect.stringContaining('Oldest'),
      expect.stringContaining('Latest'),
    ]);
  });

  it('sends a message to the conversation and shows it', async () => {
    api.createConversationMessage.mockResolvedValue(message(2, 'me', 'Hello from the call'));
    const wrapper = mountCallPanel();
    await flushPromises();

    await typeMessage(wrapper, 'Hello from the call');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(api.createConversationMessage).toHaveBeenCalledWith(
      'token',
      'team',
      { content: 'Hello from the call', formatted: false },
      undefined,
    );
    expect(lastBubble(wrapper).text()).toContain('Hello from the call');
    expect(messageField(wrapper).text()).toBe('');
  });

  it("shows a clock on the reader's message while it sends, then the ticks its receipts allow", async () => {
    let storeMessage: (sent: ConversationMessage) => void = () => undefined;
    api.createConversationMessage.mockReturnValue(new Promise((resolve) => (storeMessage = resolve)));
    const wrapper = mountCallPanel();
    await flushPromises();
    const lastStatus = () => lastBubble(wrapper).get('[data-message-status]').attributes('data-status');

    await typeMessage(wrapper, 'Did you get this?');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(lastBubble(wrapper).text()).toContain('Did you get this?');
    expect(lastStatus()).toBe('sending');

    storeMessage(message(2, 'me', 'Did you get this?'));
    await flushPromises();
    expect(wrapper.findAll('[data-message-bubble]')).toHaveLength(2);
    expect(lastStatus()).toBe('sent');

    const history = [message(1, 'bob', 'Before the call'), message(2, 'me', 'Did you get this?')];
    api.listConversationMessages.mockResolvedValue(
      page(history, null, { deliveredThroughSequence: 2, readThroughSequence: 1 }),
    );
    window.dispatchEvent(new Event('openmeet:social-conversations-updated'));
    await flushPromises();
    expect(lastStatus()).toBe('delivered');

    api.listConversationMessages.mockResolvedValue(
      page(history, null, { deliveredThroughSequence: 2, readThroughSequence: 2 }),
    );
    window.dispatchEvent(new Event('openmeet:social-conversations-updated'));
    await flushPromises();
    expect(lastStatus()).toBe('read');
    // Other people's messages never show a status.
    expect(wrapper.findAll('[data-message-bubble]')[0]!.find('[data-message-status]').exists()).toBe(false);
  });

  it('keeps a message that failed to send with Retry, and Retry sends it', async () => {
    api.createConversationMessage
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(message(2, 'me', 'Try again'));
    const wrapper = mountCallPanel();
    await flushPromises();

    await typeMessage(wrapper, 'Try again');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(lastBubble(wrapper).get('[data-message-status]').attributes('data-status')).toBe('failed');

    await wrapper.get('[data-message-failed] button').trigger('click');
    await flushPromises();

    expect(api.createConversationMessage).toHaveBeenCalledTimes(2);
    expect(api.createConversationMessage).toHaveBeenLastCalledWith(
      'token',
      'team',
      { content: 'Try again', formatted: false },
      undefined,
    );
    expect(wrapper.find('[data-message-failed]').exists()).toBe(false);
    expect(wrapper.findAll('[data-message-bubble]')).toHaveLength(2);
    expect(lastBubble(wrapper).get('[data-message-status]').attributes('data-status')).toBe('sent');
  });

  it('sends attachments to the conversation', async () => {
    const photo = new File(['photo'], 'photo.png', { type: 'image/png' });
    api.createConversationMessageWithAttachments.mockResolvedValue({
      ...message(2, 'me', ''),
      attachments: [{ id: 'a1', fileName: 'photo.png', contentType: 'image/png', byteSize: 5, url: '/attachments/a1' }],
    });
    const wrapper = mountCallPanel();
    await flushPromises();

    const thread = wrapper.findComponent({ name: 'ChatThread' });
    thread.vm.$emit('update:attachments', [photo]);
    await flushPromises();
    thread.vm.$emit('send');
    await flushPromises();

    expect(api.createConversationMessageWithAttachments).toHaveBeenCalledWith(
      'token',
      'team',
      { content: '', formatted: false },
      [photo],
      undefined,
      expect.any(Function),
    );
    expect(wrapper.findAll('[data-message-bubble]')).toHaveLength(2);
  });

  it('replies with the quoted message', async () => {
    api.createConversationMessage.mockResolvedValue(message(2, 'me', 'Sure'));
    const wrapper = mountCallPanel();
    await flushPromises();

    await wrapper.findAllComponents({ name: 'ChatMessage' })[0]!.vm.$emit('reply');
    await typeMessage(wrapper, 'Sure');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(api.createConversationMessage).toHaveBeenCalledWith(
      'token',
      'team',
      { content: 'Sure', formatted: false },
      1,
    );
  });

  describe('editing', () => {
    const own = () => message(2, 'me', 'My mesage');
    const chatMessage = (wrapper: CallPanel, index: number) =>
      wrapper.findAllComponents({ name: 'ChatMessage' })[index]!;
    const editForm = (wrapper: CallPanel) => wrapper.getComponent({ name: 'MessageEditForm' });
    const button = (wrapper: CallPanel, text: string) =>
      editForm(wrapper)
        .findAll('button')
        .find((item) => item.text() === text)!;

    beforeEach(() => {
      Element.prototype.scrollIntoView = vi.fn();
      api.listConversationMessages.mockResolvedValue(page([message(1, 'bob', 'Hi'), own()]));
    });

    it("offers it only on the reader's own text and captions", async () => {
      const voice = { id: 'v', contentType: 'audio/webm', byteSize: 5, url: '/v', fileName: 'voice-message-1.webm' };
      const photo = { id: 'p', contentType: 'image/png', byteSize: 5, url: '/p', fileName: 'photo.png' };
      api.listConversationMessages.mockResolvedValue(
        page([
          message(1, 'bob', 'Hi'),
          own(),
          { ...message(3, 'me', ''), attachments: [voice] },
          { ...message(4, 'me', ''), attachments: [photo] },
        ]),
      );
      const wrapper = mountCallPanel();
      await flushPromises();
      expect([0, 1, 2, 3].map((index) => chatMessage(wrapper, index).props('editable'))).toEqual([
        false,
        true,
        false,
        true,
      ]);
    });

    it('saves the new text inside the message and leaves the composer alone', async () => {
      api.editConversationMessage.mockResolvedValue({
        ...message(2, 'me', '**My** message'),
        formatted: true,
        editedAt: '2026-12-01T11:00:00Z',
      });
      const wrapper = mountCallPanel();
      await flushPromises();
      await typeMessage(wrapper, 'A draft');

      chatMessage(wrapper, 1).vm.$emit('edit');
      await flushPromises();
      expect(messageField(editForm(wrapper)).text()).toBe('My mesage');
      await typeMessage(editForm(wrapper), 'My message');
      await button(wrapper, 'Save').trigger('click');
      await flushPromises();

      expect(api.editConversationMessage).toHaveBeenCalledWith('token', 'team', 2, {
        content: 'My message',
        formatted: false,
      });
      expect(wrapper.findComponent({ name: 'MessageEditForm' }).exists()).toBe(false);
      expect(lastBubble(wrapper).get('strong').text()).toBe('My');
      expect(lastBubble(wrapper).find('[data-message-edited]').exists()).toBe(true);
      expect(wrapper.get('[data-composer-bar] [data-message-editor]').text()).toBe('A draft');
    });

    it('keeps the new text open when it could not be saved', async () => {
      api.editConversationMessage.mockRejectedValue(new Error('offline'));
      const wrapper = mountCallPanel();
      await flushPromises();
      chatMessage(wrapper, 1).vm.$emit('edit');
      await flushPromises();
      await typeMessage(editForm(wrapper), 'Changed');
      await button(wrapper, 'Save').trigger('click');
      await flushPromises();
      expect(messageField(editForm(wrapper)).text()).toBe('Changed');
      expect(button(wrapper, 'Save').attributes('disabled')).toBeUndefined();
    });

    it('starts on the last own message with the up arrow in an empty composer, and Escape cancels', async () => {
      const wrapper = mountCallPanel();
      await flushPromises();
      await wrapper.get('[data-composer-bar] [data-message-editor]').trigger('keydown', { key: 'ArrowUp' });
      await flushPromises();
      expect(messageField(editForm(wrapper)).text()).toBe('My mesage');
      await messageField(editForm(wrapper)).trigger('keydown', { key: 'Escape' });
      await flushPromises();
      expect(wrapper.findComponent({ name: 'MessageEditForm' }).exists()).toBe(false);
      expect(api.editConversationMessage).not.toHaveBeenCalled();
    });

    it('offers a way to an unseen edit, and counts it as read once it is on screen', async () => {
      const inView = { value: false };
      const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const isMessage = this.hasAttribute('data-message-sequence');
        const top = isMessage && !inView.value ? -100 : 10;
        return { top, bottom: isMessage ? top + 20 : 500, left: 0, right: 0, width: 0, height: 20 } as DOMRect;
      });
      try {
        api.markMessageEditRead.mockResolvedValue(undefined);
        api.listConversationMessages.mockResolvedValue({
          ...page([{ ...message(1, 'bob', 'New text'), editedAt: '2026-12-01T11:00:00Z' }, own()]),
          unreadEditSequences: [1],
        });
        const wrapper = mountCallPanel();
        await flushPromises();
        expect(wrapper.get('[data-jump-to-edit]').text()).toBe('Edited message');
        expect(api.markMessageEditRead).not.toHaveBeenCalled();

        inView.value = true;
        document.dispatchEvent(new Event('visibilitychange'));
        await flushPromises();
        expect(api.markMessageEditRead).toHaveBeenCalledExactlyOnceWith('token', 'team', 1);
        expect(wrapper.find('[data-jump-to-edit]').exists()).toBe(false);
      } finally {
        rect.mockRestore();
      }
    });

    it('reloads an edited message that is further back than the newest page', async () => {
      const wrapper = mountCallPanel();
      await flushPromises();
      const edited = { ...message(1, 'bob', 'Changed'), editedAt: '2026-12-01T11:00:00Z' };
      api.listConversationMessages.mockImplementation((_token: string, _id: string, before?: number) =>
        Promise.resolve(before === 2 ? page([edited]) : { ...page([own()], 2), unreadEditSequences: [1] }),
      );
      window.dispatchEvent(new Event('openmeet:social-conversations-updated'));
      await flushPromises();
      expect(api.listConversationMessages).toHaveBeenLastCalledWith('token', 'team', 2, 1);
      expect(wrapper.findAll('[data-message-bubble]')[0]!.text()).toContain('Changed');
    });
  });

  it('reacts to a message in the conversation', async () => {
    api.listConversationMessages.mockResolvedValue(
      page([{ ...message(1, 'bob', 'Nice'), reactions: [{ emoji: '👍', count: 1, reactedByMe: false }] }]),
    );
    api.toggleMessageReaction.mockResolvedValue([{ emoji: '👍', count: 2, reactedByMe: true }]);
    const wrapper = mountCallPanel();
    await flushPromises();

    await wrapper.get('[data-reaction-chip]').trigger('click');
    await flushPromises();

    expect(api.toggleMessageReaction).toHaveBeenCalledWith('token', 'team', 1, '👍');
    expect(wrapper.get('[data-reaction-chip]').text()).toContain('2');
  });

  it('offers chat commands, including /giphy', async () => {
    const wrapper = mountCallPanel();
    await flushPromises();

    await typeMessage(wrapper, '/gi');
    expect(document.querySelector('[data-slash-menu] [data-command="giphy"]')).not.toBeNull();
    await typeMessage(wrapper, '/giphy wave');
    expect(wrapper.find('[data-gif-picker]').exists()).toBe(true);
  });

  it('shows messages that arrive while it is open', async () => {
    const wrapper = mountCallPanel();
    await flushPromises();

    api.listConversationMessages.mockResolvedValue(
      page([message(1, 'bob', 'Before the call'), message(2, 'bob', 'During the call')]),
    );
    window.dispatchEvent(new Event('openmeet:social-conversations-updated'));
    await flushPromises();

    expect(lastBubble(wrapper).text()).toContain('During the call');
  });

  it('reports the unread count while closed without reading the messages, and clears it when opened', async () => {
    api.getConversation.mockResolvedValue(conversation({ unreadCount: 2 }));
    const wrapper = mountCallPanel(false);
    await flushPromises();

    expect(lastUnreadCount(wrapper)).toEqual([2]);
    expect(api.listConversationMessages).not.toHaveBeenCalled();

    api.getConversation.mockResolvedValue(conversation({ unreadCount: 3 }));
    window.dispatchEvent(new Event('openmeet:social-conversations-updated'));
    await flushPromises();
    expect(lastUnreadCount(wrapper)).toEqual([3]);
    expect(api.listConversationMessages).not.toHaveBeenCalled();

    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(lastUnreadCount(wrapper)).toEqual([0]);
    expect(api.listConversationMessages).toHaveBeenCalled();
  });
});

describe('ChatPanel in a meeting', () => {
  const meetingChat = () =>
    conversation({
      id: 'meeting-chat',
      kind: 'meeting',
      title: null,
      accessPolicy: null,
      groupCode: null,
      role: null,
    });

  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn();
    api.getConversation.mockResolvedValue(meetingChat());
    api.listConversationMessages.mockResolvedValue(
      page([{ ...message(1, 'bob', 'From the last session'), conversationId: 'meeting-chat' }]),
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the meeting chat's earlier messages with their senders", async () => {
    const wrapper = mountCallPanel(true, 'meeting-chat');
    await flushPromises();

    expect(api.listConversationMessages).toHaveBeenCalledWith('token', 'meeting-chat', undefined, 50);
    expect(lastBubble(wrapper).text()).toContain('From the last session');
    expect(wrapper.text()).toContain('Bob');
    expect(wrapper.text()).toContain('meeting.chat.meetingSubtitle');
  });

  it('reports the unread count of the meeting chat, which the conversations list never has', async () => {
    api.getConversation.mockResolvedValue({ ...meetingChat(), unreadCount: 4 });
    const wrapper = mountCallPanel(false, 'meeting-chat');
    await flushPromises();

    expect(api.getConversation).toHaveBeenCalledWith('token', 'meeting-chat');
    expect(lastUnreadCount(wrapper)).toEqual([4]);
  });

  it("shows each of the reader's messages with the ticks of the people it went to", async () => {
    const own = (sequence: number, content: string, delivered: number, read: number) => ({
      ...message(sequence, 'me', content),
      conversationId: 'meeting-chat',
      receipts: { deliveredThroughSequence: delivered, readThroughSequence: read },
    });
    api.listConversationMessages.mockResolvedValue(
      page([own(1, 'Read by everyone', 1, 1), own(2, 'Received by everyone', 3, 1), own(3, 'Not received yet', 0, 0)]),
    );
    const wrapper = mountCallPanel(true, 'meeting-chat');
    await flushPromises();

    const statuses = wrapper
      .findAll('[data-message-bubble]')
      .map((bubble) => bubble.get('[data-message-status]').attributes('data-status'));
    expect(statuses).toEqual(['read', 'delivered', 'sent']);
  });
});

describe('ChatPanel on a phone', () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn();
    api.getConversation.mockResolvedValue(conversation());
    api.listConversationMessages.mockResolvedValue(page([]));
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('opens as a half-height sheet that expands to full height and shrinks back', async () => {
    const wrapper = mountCallPanel();
    const sheet = () => wrapper.get('[data-chat-size]');
    const expandButton = () => wrapper.get('[data-chat-expand]');

    expect(sheet().attributes('data-chat-size')).toBe('half');
    expect(expandButton().attributes('aria-expanded')).toBe('false');

    await expandButton().trigger('click');
    expect(sheet().attributes('data-chat-size')).toBe('full');
    expect(expandButton().attributes('aria-expanded')).toBe('true');

    await expandButton().trigger('click');
    expect(sheet().attributes('data-chat-size')).toBe('half');
  });

  it('opens at half height again after it was closed expanded', async () => {
    const wrapper = mountCallPanel();
    await wrapper.get('[data-chat-expand]').trigger('click');

    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });

    expect(wrapper.get('[data-chat-size]').attributes('data-chat-size')).toBe('half');
  });
});

const api = vi.mocked(socialApi);

describe('ChatPanel for a guest in a meeting', () => {
  const guestCredential = 'Guest guest-pass';
  const meetingChat = () =>
    conversation({ id: 'meeting-chat', kind: 'meeting', title: null, accessPolicy: null, groupCode: null, role: null });
  const guestMessage = (sequence: number, senderId: string, name: string, content: string): ConversationMessage => ({
    ...message(sequence, senderId, content),
    conversationId: 'meeting-chat',
    senderName: name,
    senderNickname: '',
    senderIsGuest: true,
  });
  const mountGuestPanel = () =>
    mountCallPanel(true, 'meeting-chat', { accessToken: guestCredential, localUserId: 'participant-me', guest: true });

  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn();
    api.getConversation.mockResolvedValue(meetingChat());
    api.listConversationMessages.mockResolvedValue(
      page([
        {
          ...message(1, 'bob', 'Welcome'),
          conversationId: 'meeting-chat',
          reactions: [{ emoji: '👍', count: 1, reactedByMe: false }],
        },
        guestMessage(2, 'participant-other', 'Ada', 'Hi all'),
      ]),
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('reads the meeting chat with the guest pass and marks other guests as guests', async () => {
    const wrapper = mountGuestPanel();
    await flushPromises();

    expect(api.getConversation).toHaveBeenCalledWith(guestCredential, 'meeting-chat');
    expect(api.listConversationMessages).toHaveBeenCalledWith(guestCredential, 'meeting-chat', undefined, 50);
    expect(lastBubble(wrapper).text()).toContain('Ada');
    expect(lastBubble(wrapper).get('[data-sender-guest]').text()).toBe('Guest');
  });

  it('lets a guest edit nothing, whose identity ends with the meeting', async () => {
    api.listConversationMessages.mockResolvedValue(page([guestMessage(3, 'participant-me', 'Me', 'Mine')]));
    const wrapper = mountGuestPanel();
    await flushPromises();
    expect(wrapper.getComponent({ name: 'ChatMessage' }).props('editable')).toBe(false);
  });

  it("sends with the guest pass and shows the guest's own message as theirs", async () => {
    api.createConversationMessage.mockResolvedValue(guestMessage(3, 'participant-me', 'Me', 'Hello from a guest'));
    const wrapper = mountGuestPanel();
    await flushPromises();

    await typeMessage(wrapper, 'Hello from a guest');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(api.createConversationMessage).toHaveBeenCalledWith(
      guestCredential,
      'meeting-chat',
      { content: 'Hello from a guest', formatted: false },
      undefined,
    );
    expect(lastBubble(wrapper).text()).toContain('Hello from a guest');
    expect(lastBubble(wrapper).find('[data-sender-guest]').exists()).toBe(false);
    expect(lastBubble(wrapper).find('[data-message-status]').exists()).toBe(true);
  });

  it('marks a guest in quotes of their messages and in the reply being written', async () => {
    api.listConversationMessages.mockResolvedValue(
      page([
        guestMessage(2, 'participant-other', 'Alice', 'Hi all'),
        {
          ...message(3, 'bob', 'Hello Alice'),
          conversationId: 'meeting-chat',
          replyTo: {
            sequence: 2,
            senderId: 'participant-other',
            senderIsGuest: true,
            senderName: 'Alice',
            senderNickname: '',
            content: 'Hi all',
          },
        },
      ]),
    );
    const wrapper = mountGuestPanel();
    await flushPromises();

    expect(wrapper.get('[data-message-quote]').get('[data-sender-guest]').text()).toBe('Guest');
    await wrapper.findAllComponents({ name: 'ChatMessage' })[0]!.vm.$emit('reply');
    expect(wrapper.get('[data-reply-preview]').get('[data-sender-guest]').text()).toBe('Guest');
  });

  it('shows reactions but offers no way to react, and no GIFs, which need an account', async () => {
    const wrapper = mountGuestPanel();
    await flushPromises();

    const chip = wrapper.get('[data-reaction-chip]');
    expect(chip.attributes('disabled')).toBeDefined();
    await chip.trigger('click');
    expect(api.toggleMessageReaction).not.toHaveBeenCalled();

    await typeMessage(wrapper, '/');
    expect(document.querySelector('[data-slash-menu] [data-command="h1"]')).not.toBeNull();
    expect(document.querySelector('[data-slash-menu] [data-command="giphy"]')).toBeNull();
    await typeMessage(wrapper, '/giphy wave');
    expect(wrapper.find('[data-gif-picker]').exists()).toBe(false);
  });
});
