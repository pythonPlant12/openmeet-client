import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ChatPane from '@/components/dashboard-page/chat/ChatPane.vue';
import VoiceRecorder from '@/components/dashboard-page/chat/VoiceRecorder.vue';
import MessageEditor from '@/components/dashboard-page/chat/editor/MessageEditor.vue';
import { messageField, typeMessage } from '@/components/dashboard-page/chat/editor/__tests__/type-message';
import { i18n } from '@/i18n';
import type { Conversation, ConversationMessage, GroupMember } from '@/services/social-api';

const conversation: Conversation = {
  id: 'conversation-1',
  kind: 'direct',
  title: null,
  accessPolicy: null,
  groupCode: null,
  avatarUrl: null,
  role: null,
  otherUserId: 'friend-1',
  messageCount: 1,
  unreadCount: 0,
  markedUnread: false,
  pinnedAt: null,
  liveCall: null,
  createdAt: '2026-10-02T12:00:00Z',
  updatedAt: '2026-10-02T12:00:00Z',
};

const message: ConversationMessage = {
  sequence: 1,
  conversationId: conversation.id,
  senderId: 'friend-1',
  senderName: 'Friend',
  senderNickname: 'friend',
  content: 'Hello',
  createdAt: '2026-10-02T12:00:00Z',
};

const groupConversation: Conversation = {
  ...conversation,
  id: 'group-1',
  kind: 'group',
  title: 'Team',
  groupCode: 'team',
  otherUserId: null,
};

const groupMember: GroupMember = {
  id: 'ada',
  name: 'Ada Lovelace',
  nickname: 'ada',
  avatarUrl: null,
  isOnline: true,
  status: 'available',
  role: 'member',
  joinedAt: '2026-10-02T12:00:00Z',
};

enableAutoUnmount(afterEach);

function mountPane(
  props: Record<string, unknown> = {},
  { mixins, ...options }: { attachTo?: Element; mixins?: Record<string, unknown>[] } = {},
) {
  return mount(ChatPane, {
    ...options,
    props: {
      content: '',
      conversation: null,
      pendingFriend: null,
      selectedFriend: null,
      selectedTitle: 'Conversation',
      selectedIsGroup: false,
      friendAvatarUrls: {},
      isFriendAvatarLoading: () => false,
      isGroupAvatarLoading: () => false,
      messages: [],
      loading: false,
      loadingOlder: false,
      sending: false,
      callActive: false,
      notificationWarning: false,
      canRequestNotificationPermission: false,
      isDesktop: false,
      prefersReducedMotion: true,
      isDraft: false,
      shouldAnimate: () => false,
      isLocal: () => false,
      formatTime: () => '12:00 PM',
      ...props,
    },
    global: {
      plugins: [i18n],
      stubs: {
        Button: { template: '<button><slot /></button>' },
        EmojiPickerButton: { template: '<div />' },
        LoadingRipple: { template: '<span data-loading />' },
      },
      mixins,
    },
  });
}

const reply: ConversationMessage = {
  ...message,
  sequence: 2,
  senderId: 'me',
  senderName: 'Me',
  content: 'Hi back',
  replyTo: { sequence: 1, senderId: 'friend-1', senderName: 'Friend', senderNickname: 'friend', content: 'Hello' },
  reactions: [{ emoji: '👍', count: 2, reactedByMe: true }],
};

describe('ChatPane', () => {
  it('frames offline direct-contact avatars without showing a presence dot', () => {
    const wrapper = mountPane({
      conversation,
      selectedFriend: {
        id: 'friend-1',
        name: 'Friend',
        nickname: 'friend',
        email: 'friend@example.com',
        isOnline: false,
        status: 'available',
      },
    });
    const avatar = wrapper.get('header .relative > span').element as HTMLElement;

    expect(avatar.classList).toContain('border-2');
    expect(avatar.classList).toContain('border-harbor-waveform');
    expect(wrapper.find('[data-presence-dot]').exists()).toBe(false);
  });

  it('rings the header picture while the conversation has a live call', () => {
    const friend = {
      id: 'friend-1',
      name: 'Friend',
      nickname: 'friend',
      email: 'friend@example.com',
      isOnline: true,
      status: 'available',
    };
    const avatarOf = (wrapper: ReturnType<typeof mountPane>) =>
      wrapper.get('header [data-conversation-avatar]').element as HTMLElement;

    const direct = mountPane({
      conversation: { ...conversation, liveCall: { id: 'call-1', memberIds: ['friend-1'] } },
      selectedFriend: friend,
    });
    expect(avatarOf(direct).classList).toContain('harbor-live-call-ring');
    expect(avatarOf(direct).classList).not.toContain('border-[#2DA58F]');
    expect(direct.find('[data-presence-dot]').exists()).toBe(true);

    const quiet = mountPane({ conversation, selectedFriend: friend });
    expect(avatarOf(quiet).classList).not.toContain('harbor-live-call-ring');
    expect(avatarOf(quiet).classList).toContain('border-[#2DA58F]');

    const group = mountPane({
      conversation: { ...groupConversation, liveCall: { id: 'call-2', memberIds: ['ada'] } },
      selectedIsGroup: true,
      selectedTitle: 'Team',
    });
    expect(avatarOf(group).classList).toContain('harbor-live-call-ring');
  });

  it('offers Join while the conversation has a live call I am not in, and Return to call while it is mine', async () => {
    const friend = { id: 'friend-1', name: 'Friend', nickname: 'friend', email: 'friend@example.com', isOnline: true };
    const live = { ...conversation, liveCall: { id: 'call-1', memberIds: ['friend-1'] } };

    const join = mountPane({ conversation: live, selectedFriend: friend });
    expect(join.find('button[aria-label="Start a call"]').exists()).toBe(false);
    await join.get('button[aria-label="Join call"]').trigger('click');
    expect(join.emitted('join')).toHaveLength(1);

    const mine = mountPane({ conversation: live, selectedFriend: friend, activeCallSessionId: 'call-1' });
    expect(mine.find('button[aria-label="Join call"]').exists()).toBe(false);
    await mine.get('button[aria-label="Return to call"]').trigger('click');
    expect(mine.emitted('return-to-call')).toHaveLength(1);

    const quiet = mountPane({ conversation, selectedFriend: friend });
    expect(quiet.find('button[aria-label="Start a call"]').exists()).toBe(true);
    expect(quiet.find('button[aria-label="Join call"]').exists()).toBe(false);
  });

  it('opens a two-item menu from the header picture during a live call, and Profile directly otherwise', async () => {
    const friend = { id: 'friend-1', name: 'Friend', nickname: 'friend', email: 'friend@example.com', isOnline: true };
    const quiet = mountPane({ conversation, selectedFriend: friend }, { attachTo: document.body });
    await quiet.get('header [data-conversation-picture]').trigger('click');
    expect(quiet.emitted('profile')).toHaveLength(1);
    quiet.unmount();

    const live = mountPane(
      {
        conversation: { ...conversation, liveCall: { id: 'call-1', memberIds: ['friend-1'] } },
        selectedFriend: friend,
      },
      { attachTo: document.body },
    );
    await live.get('header [data-conversation-picture]').trigger('click');
    await flushPromises();
    expect(live.emitted('profile')).toBeUndefined();
    const items = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items().map((item) => item.textContent?.trim())).toEqual(['Profile', 'Join call']);
    items()[1]!.click();
    await flushPromises();
    expect(live.emitted('join')).toHaveLength(1);
    live.unmount();

    const group = mountPane(
      {
        conversation: { ...groupConversation, liveCall: { id: 'call-2', memberIds: ['ada'] } },
        selectedIsGroup: true,
        selectedTitle: 'Team',
        activeCallSessionId: 'call-2',
      },
      { attachTo: document.body },
    );
    await group.get('header [data-conversation-picture]').trigger('click');
    await flushPromises();
    expect(items().map((item) => item.textContent?.trim())).toEqual(['Group info', 'Return to call']);
    items()[0]!.click();
    await flushPromises();
    expect(group.emitted('group-info')).toHaveLength(1);
    group.unmount();
  });

  it('pads the header for the status bar and the composer for the home indicator, except while typing', async () => {
    const wrapper = mountPane({ conversation });
    expect(wrapper.get('header').classes().join(' ')).toContain('env(safe-area-inset-top)');
    const bar = wrapper.get('[data-composer-bar]');
    expect(bar.classes().join(' ')).toContain('env(safe-area-inset-bottom)');
    await flushPromises();

    await bar.get('[data-message-editor]').trigger('focusin');
    expect(bar.classes()).toContain('pb-2.5');
    await bar.get('[data-message-editor]').trigger('focusout');
    expect(bar.classes().join(' ')).toContain('env(safe-area-inset-bottom)');
  });

  // iOS focuses a tapped button. If that dropped the padding, the bar moved under the finger and the tap
  // missed, so a locked voice message needed a second tap to send.
  it('keeps the home indicator padding when a composer button takes focus', async () => {
    const wrapper = mountPane({ conversation });
    const bar = wrapper.get('[data-composer-bar]');

    await bar.get('[aria-label="Add an attachment"]').trigger('focusin');

    expect(bar.classes().join(' ')).toContain('env(safe-area-inset-bottom)');
  });

  it('starts a call from the one header call action, with no video call', async () => {
    const wrapper = mountPane({
      conversation,
      selectedFriend: {
        id: 'friend-1',
        name: 'Friend',
        nickname: 'friend',
        email: 'friend@example.com',
        isOnline: true,
        status: 'available',
      },
    });

    // Every call starts with the camera off, so there is one Call action and no separate video call.
    expect(wrapper.find('[aria-label="Start a video call"]').exists()).toBe(false);
    await wrapper.get('[aria-label="Start a call"]').trigger('click');
    expect(wrapper.emitted('call')).toEqual([[]]);
  });

  it("shows the sender's avatar beside a voice message", () => {
    const voice: ConversationMessage = {
      ...message,
      content: '',
      attachments: [
        {
          id: 'voice-1',
          fileName: 'voice-message.webm',
          contentType: 'audio/webm',
          byteSize: 2048,
          url: '/attachments/voice-1',
        },
      ],
    };
    const wrapper = mountPane({
      conversation,
      messages: [voice],
      senderAvatar: () => ({ url: '/avatars/friend.jpg', initials: 'F' }),
    });

    expect(wrapper.get('[data-voice-avatar] img').attributes('src')).toBe('/avatars/friend.jpg');
  });

  it('does not re-render the message rows when only the composer changes', async () => {
    let rowUpdates = 0;
    const wrapper = mountPane(
      {
        conversation,
        messages: [message, reply],
        // A new object on every call, as the dashboard builds it.
        senderAvatar: () => ({ url: '/avatars/friend.jpg', initials: 'F' }),
      },
      {
        mixins: [
          {
            updated(this: { $options: { __name?: string } }) {
              if (this.$options.__name === 'ChatMessage') rowUpdates += 1;
            },
          },
        ],
      },
    );

    await wrapper.setProps({ content: 'Typing' });
    await wrapper.setProps({ content: '' });

    expect(rowUpdates).toBe(0);
  });

  it('quotes a message in the composer and cancels the reply', async () => {
    const wrapper = mountPane({ conversation, messages: [message] });

    await wrapper.findComponent({ name: 'ChatMessage' }).vm.$emit('reply');
    expect(wrapper.emitted('update:replyTo')?.[0]?.[0]).toMatchObject({ sequence: 1 });

    await wrapper.setProps({ replyTo: message });
    expect(wrapper.get('[data-reply-preview]').text()).toContain('Replying to Friend');

    await wrapper.get('[aria-label="Cancel reply"]').trigger('click');
    const replyUpdates = wrapper.emitted('update:replyTo') ?? [];
    expect(replyUpdates[replyUpdates.length - 1]).toEqual([null]);
  });

  it('shows quotes and reaction chips, and forwards reaction toggles', async () => {
    const wrapper = mountPane({
      conversation,
      messages: [message, reply],
      isLocal: (item: ConversationMessage) => item.senderId === 'me',
    });

    expect(wrapper.get('[data-message-quote]').text()).toContain('Hello');
    await wrapper.get('[data-reaction-chip]').trigger('click');

    expect(wrapper.emitted('react')?.[0]).toEqual([reply, '👍']);
  });

  it('renders attachment quote labels above reply text with the same quote surface for both senders', () => {
    const attachmentReply: ConversationMessage = {
      ...reply,
      replyTo: {
        sequence: 1,
        senderId: 'friend-1',
        senderName: 'Friend',
        senderNickname: 'friend',
        content: 'Look at this',
        attachmentFileName: 'clip.gif',
        attachmentCount: 2,
      },
    };
    const wrapper = mountPane({
      conversation,
      messages: [{ ...attachmentReply, senderId: 'friend-1' }, attachmentReply],
      isLocal: (item: ConversationMessage) => item.senderId === 'me',
    });
    const [remoteQuote, localQuote] = wrapper.findAll('[data-message-quote]');

    expect(remoteQuote!.get('strong').text()).toBe('clip.gif, +1');
    expect(remoteQuote!.get('strong').classes()).toContain('block');
    expect(remoteQuote!.text()).toContain('Look at this');
    expect(remoteQuote!.classes()).toEqual(localQuote!.classes());
  });

  it('completes an entire mention token from a middle caret position and preserves its exact caret', async () => {
    const wrapper = mountPane({
      conversation: groupConversation,
      selectedIsGroup: true,
      groupMembers: [groupMember],
    });
    await flushPromises();
    const composer = messageField(wrapper);

    await typeMessage(wrapper, 'Hi @adword next', 6);

    expect(composer.attributes('aria-expanded')).toBe('true');
    expect(composer.attributes('aria-controls')).toBe('mention-menu');
    expect(composer.attributes('aria-activedescendant')).toBe('mention-option-ada');
    await wrapper.get('#mention-option-ada').trigger('click');
    await wrapper.vm.$nextTick();

    const contentUpdates = wrapper.emitted('update:content') ?? [];
    expect(contentUpdates[contentUpdates.length - 1]).toEqual(['Hi @ada next']);
    expect(wrapper.getComponent(MessageEditor).vm.editor.state.selection.$head.parentOffset).toBe(7);
  });

  it('invalidates Giphy search immediately, blocks sends, and exposes its active result to assistive tech', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mountPane({
        conversation,
        gifResults: [{ id: 'gif-1', title: 'Wave', width: 320, height: 180 }],
      });
      await flushPromises();
      const composer = messageField(wrapper);

      await typeMessage(wrapper, '/giphy wave');
      expect(wrapper.emitted('search-gifs')?.[0]).toEqual(['']);
      expect(composer.attributes('aria-expanded')).toBe('true');
      expect(composer.attributes('aria-controls')).toBe('gif-picker');
      expect(composer.attributes('aria-activedescendant')).toBe('gif-option-gif-1');
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
      const gifOption = wrapper.get('#gif-option-gif-1');
      expect(gifOption.classes()).toContain('self-start');
      expect(gifOption.attributes('style')).toContain('aspect-ratio: 320 / 180');

      await composer.trigger('keydown', { key: 'Enter' });
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('send')).toBeUndefined();

      await vi.advanceTimersByTimeAsync(300);
      const gifSearches = wrapper.emitted('search-gifs') ?? [];
      expect(gifSearches[gifSearches.length - 1]).toEqual(['wave']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for every Giphy preview in one batch, so they load a few at a time', async () => {
    const gifResults = [
      { id: 'gif-1', title: 'Wave', width: 320, height: 180 },
      { id: 'gif-2', title: 'Hi', width: 200, height: 200 },
    ];
    const wrapper = mountPane({ conversation, gifResults });

    await typeMessage(wrapper, '/giphy wave');

    expect(wrapper.emitted('load-gif-previews')).toEqual([[gifResults]]);
  });

  it('lifts the selected message and draws quotes without a coloured edge', async () => {
    const wrapper = mountPane({ conversation, messages: [message, reply] });
    const [first] = wrapper.findAllComponents({ name: 'ChatMessage' });

    expect(
      wrapper
        .get('[data-message-quote]')
        .classes()
        .some((name) => name.startsWith('border-l')),
    ).toBe(false);
    expect(wrapper.findAll('[data-message-bubble]')[0]!.classes()).toContain('harbor-message-resting');

    await first!.vm.$emit('open-reactions');
    expect(wrapper.findAll('[data-message-bubble]')[0]!.classes()).toContain('harbor-message-lifted');
  });

  it('floats the reaction picker over the list and tucks reactions under the bubble', async () => {
    const solo: ConversationMessage = {
      ...message,
      sequence: 9,
      reactions: [{ emoji: '🎉', count: 1, reactedByMe: false }],
    };
    const wrapper = mountPane({ conversation, messages: [reply, solo] });
    const [first, second] = wrapper.findAllComponents({ name: 'ChatMessage' });

    await second!.vm.$emit('open-reactions');
    expect(wrapper.get('[data-reaction-picker]').classes()).toEqual(
      expect.arrayContaining(['absolute', 'bottom-full']),
    );

    await first!.vm.$emit('open-reactions');
    expect(wrapper.get('[data-reaction-picker]').classes()).toContain('top-full');

    const chips = wrapper.findAll('[data-reaction-chip]');
    expect(chips[0]!.text()).toBe('👍2');
    expect(chips[1]!.text()).toBe('🎉');
    // The row is a plain element: it takes and gives back its space at once, with no height animation.
    const row = wrapper.findAll('[data-reaction-row]')[1]!;
    expect(row.element.tagName).toBe('DIV');
    expect(row.attributes('style') ?? '').not.toContain('height');
    expect(row.get('div').classes()).toContain('pb-1');
    // Message rows clip only sideways, and the lifted message paints above its neighbours.
    expect(wrapper.findAll('[data-swipeable-row]')[0]!.classes()).toContain('harbor-clip-x');
    expect(wrapper.findAll('[data-message-sequence]')[0]!.classes()).toContain('z-10');
  });

  it('closes the reaction picker after a pick', async () => {
    const wrapper = mountPane({ conversation, messages: [message, reply] }, { attachTo: document.body });
    const [, second] = wrapper.findAllComponents({ name: 'ChatMessage' });

    await second!.vm.$emit('open-reactions');
    const picker = wrapper.get('[data-reaction-picker]');
    expect(picker.get('[aria-pressed="true"]').text()).toBe('👍');

    await picker.findAll('button')[1]!.trigger('click');

    expect(wrapper.emitted('react')).toHaveLength(1);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-reaction-picker]').exists()).toBe(false);
  });

  it('keeps history stationary while opening a reply preview', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const wrapper = mountPane({ conversation, messages: [message] });

    await wrapper.findComponent({ name: 'ChatMessage' }).vm.$emit('reply');
    await wrapper.setProps({ replyTo: message });

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(wrapper.get('[data-message-bubble]').classes()).toContain('harbor-message-lifted');
  });

  it('marks the first unread message and jumps back to it from the bottom', async () => {
    const unread = { ...message, sequence: 2 };
    const wrapper = mountPane(
      { conversation, messages: [message, unread], unreadStartSequence: unread.sequence },
      { attachTo: document.body },
    );
    const pane = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    const unreadMessage = wrapper.get('[data-message-sequence="2"]').element;
    const scrollIntoView = vi.fn();
    unreadMessage.scrollIntoView = scrollIntoView;
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 300 });
    pane.scrollTop = 200;
    pane.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    await wrapper.vm.$nextTick();

    expect(wrapper.get('[data-unread-divider]').text()).toContain('Unread messages');
    await wrapper.get('[data-jump-to-latest]').trigger('click');
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
  });

  it('offers the jump to unread messages only while the first of them is out of view', async () => {
    const unread = { ...message, sequence: 2 };
    const wrapper = mountPane(
      { conversation, messages: [message, unread], unreadStartSequence: unread.sequence },
      { attachTo: document.body },
    );
    const pane = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    const unreadMessage = wrapper.get('[data-message-sequence="2"]').element as HTMLElement;
    pane.getBoundingClientRect = () => ({ top: 0, bottom: 300 }) as DOMRect;
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 300 });
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 300 });
    const scrollWith = async (top: number) => {
      unreadMessage.getBoundingClientRect = () => ({ top, bottom: top + 40 }) as DOMRect;
      pane.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => setTimeout(resolve, 30));
      await wrapper.vm.$nextTick();
    };

    await scrollWith(120);
    expect(wrapper.find('[data-jump-to-latest]').exists()).toBe(false);

    await scrollWith(-80);
    expect(wrapper.get('[data-jump-to-latest]').attributes('aria-label')).toBe('Go to unread messages');
  });

  it('asks the parent to load an unread boundary outside loaded history', async () => {
    const wrapper = mountPane(
      { conversation, messages: [message], unreadStartSequence: 99 },
      { attachTo: document.body },
    );
    const pane = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 300 });
    pane.scrollTop = 200;
    pane.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => setTimeout(resolve, 30));

    await wrapper.get('[data-jump-to-latest]').trigger('click');
    expect(wrapper.emitted('load-unread')).toEqual([[99]]);
  });

  it('offers a jump to the latest message when more than ten messages are below the view', async () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ ...message, sequence: index + 1 }));
    const wrapper = mountPane({ conversation, messages: many }, { attachTo: document.body });
    const pane = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    const items = wrapper.findAll('[data-message-sequence]').map((item) => item.element as HTMLElement);
    const rect = (top: number) => ({ top, bottom: top + 40 }) as DOMRect;
    pane.getBoundingClientRect = () => rect(0 - 40 + 300);
    items.forEach((item, index) => (item.getBoundingClientRect = () => rect(index < 3 ? 100 : 400 + index * 50)));
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 300 });
    pane.scrollTop = 200;
    const scrollTo = vi.fn();
    pane.scrollTo = scrollTo;

    pane.dispatchEvent(new Event('scroll'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    await wrapper.vm.$nextTick();

    await wrapper.get('[data-jump-to-latest]').trigger('click');
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 2000 }));
    // No exit on click: the button leaves only once the scroll reaches the bottom.
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-jump-to-latest]').exists()).toBe(true);
  });

  it('opens one reaction picker at a time and closes it on an outside press', async () => {
    const wrapper = mountPane({ conversation, messages: [message, reply] }, { attachTo: document.body });
    const [first, second] = wrapper.findAllComponents({ name: 'ChatMessage' });

    await first!.vm.$emit('open-reactions');
    await second!.vm.$emit('open-reactions');
    expect(wrapper.findAll('[data-reaction-picker]')).toHaveLength(1);

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-reaction-picker]').exists()).toBe(false);
  });

  it("starts a quote instead of going back when the swipe begins on someone else's message", () => {
    const wrapper = mountPane({ conversation, messages: [message] });
    const bubble = wrapper.get('[data-message-bubble]').element;
    const pointer = (type: string, clientX: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 8,
        pointerType: 'touch',
        clientX,
        clientY: 100,
      });

    bubble.dispatchEvent(pointer('pointerdown', 40));
    bubble.dispatchEvent(pointer('pointermove', 120));
    bubble.dispatchEvent(pointer('pointermove', 220));
    bubble.dispatchEvent(pointer('pointerup', 220));

    expect(wrapper.emitted('back')).toBeUndefined();
  });

  it('scrubs my own voice message instead of going back when its waveform is dragged right', async () => {
    const voice: ConversationMessage = {
      ...reply,
      replyTo: null,
      reactions: [],
      content: '',
      attachments: [
        {
          id: 'voice-1',
          fileName: 'voice-message.webm',
          contentType: 'audio/webm',
          byteSize: 2048,
          url: '/attachments/voice-1',
          voice: { durationMs: 4_000, waveform: [0, 128, 255] },
        },
      ],
    };
    const wrapper = mountPane({
      conversation,
      messages: [voice],
      isLocal: () => true,
      attachmentUrls: { '/attachments/voice-1': 'blob:voice-1' },
    });
    const waveform = wrapper.get('[data-voice-waveform][role="slider"]').element as HTMLElement;
    waveform.getBoundingClientRect = () => ({ left: 0, width: 300 }) as DOMRect;
    const pointer = (type: string, clientX: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 6,
        pointerType: 'touch',
        button: 0,
        clientX,
        clientY: 100,
      });

    waveform.dispatchEvent(pointer('pointerdown', 30));
    waveform.dispatchEvent(pointer('pointermove', 120));
    waveform.dispatchEvent(pointer('pointermove', 240));
    waveform.dispatchEvent(pointer('pointerup', 240));
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted('back')).toBeUndefined();
    expect(wrapper.text()).toContain('0:03');
  });

  it('goes back to the conversation list when the chat body is swiped right on mobile', async () => {
    const wrapper = mountPane({ conversation, messages: [message] });
    const pane = wrapper.get('[data-chat-pane]').element;
    const pointer = (type: string, clientX: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: 'touch',
        clientX,
        clientY: 100,
      });

    pane.dispatchEvent(pointer('pointerdown', 140));
    pane.dispatchEvent(pointer('pointermove', 200));
    pane.dispatchEvent(pointer('pointermove', 280));
    pane.dispatchEvent(pointer('pointerup', 280));

    expect(wrapper.emitted('back')).toHaveLength(1);
  });

  describe('in a chat with no messages', () => {
    const touch = (type: string, clientX: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 9,
        pointerType: 'touch',
        clientX,
        clientY: 100,
      });
    const swipeRight = (element: Element) => {
      element.dispatchEvent(touch('pointerdown', 40));
      element.dispatchEvent(touch('pointermove', 120));
      element.dispatchEvent(touch('pointermove', 220));
      element.dispatchEvent(touch('pointerup', 220));
    };

    it('goes back when the empty message history is swiped right', () => {
      const wrapper = mountPane({ conversation, messages: [] });

      swipeRight(wrapper.get('[aria-label="Message history"] p').element);

      expect(wrapper.emitted('back')).toHaveLength(1);
    });

    // The history scrolls vertically; unless it keeps horizontal pans for the page, the browser takes
    // a sideways touch there and cancels the pointer before the swipe can go back.
    it('leaves horizontal touch pans in the message history to the swipe-back gesture', () => {
      const wrapper = mountPane({ conversation, messages: [] });

      expect(wrapper.get('[aria-label="Message history"]').classes()).toContain('touch-pan-y');
    });

    it('ignores swipes that start on the composer field or a button', async () => {
      const wrapper = mountPane({ conversation, messages: [] });
      await flushPromises();

      swipeRight(messageField(wrapper).element);
      swipeRight(wrapper.get('[aria-label="Back to conversations"]').element);

      expect(wrapper.emitted('back')).toBeUndefined();
    });

    it('does nothing for a mouse drag', () => {
      const wrapper = mountPane({ conversation, messages: [] });
      const history = wrapper.get('[aria-label="Message history"] p').element;
      const mouse = (type: string, clientX: number) =>
        new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX, clientY: 100 });

      history.dispatchEvent(mouse('pointerdown', 40));
      history.dispatchEvent(mouse('pointermove', 220));
      history.dispatchEvent(mouse('pointerup', 220));

      expect(wrapper.emitted('back')).toBeUndefined();
    });
  });

  it('does not mount the empty conversation state on mobile', () => {
    expect(mountPane().text()).not.toContain('Choose a conversation');
  });

  it('lets the blocked-notifications notice be dismissed', async () => {
    const wrapper = mountPane({ conversation, messages: [message], notificationWarning: true });

    expect(wrapper.text()).toContain('Notifications are blocked');
    await wrapper.get('[aria-label="Dismiss notification notice"]').trigger('click');

    expect(wrapper.emitted('dismiss-notifications')).toHaveLength(1);
  });

  it('keeps rendered history visible during a message refresh', () => {
    const wrapper = mountPane({ conversation, loading: true, messages: [message] });

    expect(wrapper.text()).toContain('Hello');
    expect(wrapper.find('[data-loading]').exists()).toBe(false);
  });

  it('names senders in group chats but not in direct chats', () => {
    expect(mountPane({ conversation, messages: [message], selectedIsGroup: true }).text()).toContain('@friend');
    expect(mountPane({ conversation, messages: [message] }).text()).not.toContain('@friend');
  });

  it("only lets other people's messages be quoted", async () => {
    const own: ConversationMessage = { ...message, sequence: 3, senderId: 'me', content: 'Mine' };
    const wrapper = mountPane({
      conversation,
      messages: [message, own],
      isLocal: (item: ConversationMessage) => item.senderId === 'me',
    });
    const [theirs, mine] = wrapper.findAll('[data-message-bubble]');

    expect(theirs!.attributes('data-repliable')).toBe('true');
    expect(mine!.attributes('data-repliable')).toBe('false');
    await wrapper.findAllComponents({ name: 'ChatMessage' })[1]!.vm.$emit('reply');
    expect(wrapper.emitted('update:replyTo')).toBeUndefined();
  });

  it('groups consecutive messages from the same sender', () => {
    const followUp: ConversationMessage = { ...message, sequence: 4, createdAt: '2026-10-02T12:01:00Z' };
    const later: ConversationMessage = { ...message, sequence: 5, createdAt: '2026-10-02T12:30:00Z' };
    const items = mountPane({ conversation, messages: [message, followUp, later] }).findAll('[data-message-sequence]');

    expect(items[1]!.classes()).toContain('mt-2.5');
    expect(items[2]!.classes()).toContain('mt-2.5');
  });

  it('smoothly scrolls to the newest message when requested', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const wrapper = mountPane({ conversation, messages: [message], prefersReducedMotion: false });
    const history = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 640 });
    history.scrollTo = vi.fn();

    (wrapper.vm as unknown as { scrollToBottom: (behavior: ScrollBehavior) => void }).scrollToBottom('smooth');
    await wrapper.vm.$nextTick();

    expect(history.scrollTo).toHaveBeenCalledWith({ top: 640, behavior: 'smooth' });
  });

  it('scrolls to newest message after the history pane mounts', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const wrapper = mountPane({ messages: [message], prefersReducedMotion: false });
    const scrollTo = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, value: 640 });
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });

    (wrapper.vm as unknown as { scrollToBottom: (behavior: ScrollBehavior) => void }).scrollToBottom('auto');
    await wrapper.setProps({ conversation });
    await wrapper.vm.$nextTick();

    expect(scrollTo).toHaveBeenCalledWith({ top: 640, behavior: 'auto' });
  });

  it('keeps the visible message anchored when older history is prepended', () => {
    const wrapper = mountPane({ conversation, messages: [message] });
    const history = wrapper.get('[aria-label="Message history"]').element as HTMLElement;
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 640 });
    Object.defineProperty(history, 'scrollTop', { configurable: true, value: 120, writable: true });
    const pane = wrapper.vm as unknown as {
      getScrollState: () => { height: number; top: number };
      restoreScroll: (state: { height: number; top: number }) => void;
    };
    const scrollState = pane.getScrollState();
    Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 920 });

    pane.restoreScroll(scrollState);

    expect(history.scrollTop).toBe(400);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])('sends on Enter only with %o', async (modifier) => {
    const wrapper = mountPane({ conversation, content: 'Hello' });
    await typeMessage(wrapper, 'Hello');
    await messageField(wrapper).trigger('keydown', { key: 'Enter' });
    await messageField(wrapper).trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(wrapper.emitted('send')).toBeUndefined();
    await messageField(wrapper).trigger('keydown', { key: 'Enter', ...modifier });
    expect(wrapper.emitted('send')).toHaveLength(1);
  });

  it('opens a long message over the whole window, with its code in full', async () => {
    const code = Array.from({ length: 40 }, (_, index) => `x${index} = 1`).join('\n');
    const long = { ...message, formatted: true, content: `intro\n\`\`\`python\n${code}\n\`\`\`` };
    const wrapper = mountPane({ conversation, messages: [long] });
    await wrapper.get('[aria-label="Expand message"]').trigger('click');
    await flushPromises();
    const dialog = document.querySelector('[data-expanded-message]')!;
    expect(dialog.textContent).toContain('intro');
    expect(dialog.querySelector('pre')!.textContent).toBe(code);
    expect(dialog.querySelector('[data-show-all-code]')).toBeNull();
    dialog.querySelector<HTMLElement>('[aria-label="Collapse message"]')!.click();
    await flushPromises();
    expect(document.querySelector('[data-expanded-message]')).toBeNull();
    wrapper.unmount();

    const short = mountPane({ conversation, messages: [{ ...message, content: 'Hi' }] });
    expect(short.find('[aria-label="Expand message"]').exists()).toBe(false);
  });

  it('offers a voice message instead of send while nothing is typed and sends it as the only attachment', async () => {
    vi.stubGlobal('MediaRecorder', class {});
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } });
    try {
      const wrapper = mountPane({ conversation, messages: [message] });
      expect(wrapper.get('[data-voice-record-button]').isVisible()).toBe(true);
      expect(wrapper.get('button[type="submit"]').isVisible()).toBe(false);

      await typeMessage(wrapper, 'Hello');
      await wrapper.setProps({ content: 'Hello' });
      // Both stay mounted; typing only swaps which one is shown.
      expect(wrapper.get('[data-voice-record-button]').isVisible()).toBe(false);
      expect(wrapper.get('button[type="submit"]').isVisible()).toBe(true);

      await wrapper.setProps({ content: '' });
      const voice = new File(['voice'], 'voice-message-20261011-135407.webm', { type: 'audio/webm' });
      wrapper.getComponent(VoiceRecorder).vm.$emit('send', voice);
      expect(wrapper.emitted('update:attachments')?.slice(-1)[0]).toEqual([[voice]]);
      expect(wrapper.emitted('send')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps messages from re-rendering while the composer changes', async () => {
    vi.stubGlobal('MediaRecorder', class {});
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } });
    let messageUpdates = 0;
    try {
      const wrapper = mount(ChatPane, {
        props: {
          content: '',
          conversation,
          pendingFriend: null,
          selectedFriend: null,
          selectedTitle: 'Conversation',
          selectedIsGroup: false,
          friendAvatarUrls: {},
          isFriendAvatarLoading: () => false,
          isGroupAvatarLoading: () => false,
          messages: [message, { ...message, sequence: 2, content: 'Again' }],
          loading: false,
          loadingOlder: false,
          sending: false,
          callActive: false,
          notificationWarning: false,
          canRequestNotificationPermission: false,
          isDesktop: false,
          prefersReducedMotion: true,
          shouldAnimate: () => false,
          isLocal: () => false,
          formatTime: () => '12:00 PM',
        },
        global: {
          stubs: { EmojiPickerButton: { template: '<div />' } },
          mixins: [
            {
              updated(this: { $options: { __name?: string } }) {
                if (this.$options.__name === 'ChatMessage') messageUpdates += 1;
              },
            },
          ],
        },
      });

      await wrapper.setProps({ content: 'Typing' });
      wrapper.getComponent(VoiceRecorder).vm.$emit('update:active', true);
      await wrapper.vm.$nextTick();
      expect(messageUpdates).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
