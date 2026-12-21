import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ConversationsSidebar from '@/components/dashboard-page/conversations/ConversationsSidebar.vue';
import type { ChatFilter } from '@/components/dashboard-page/conversations/chat-filter';
import { playHaptic } from '@/services/haptics';
import type { Conversation } from '@/services/social-api';

vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));

const conversation: Conversation = {
  id: 'conversation-1',
  kind: 'direct',
  title: null,
  accessPolicy: null,
  groupCode: null,
  avatarUrl: null,
  role: null,
  otherUserId: 'friend-1',
  messageCount: 3,
  unreadCount: 0,
  markedUnread: true,
  pinnedAt: null,
  liveCall: null,
  createdAt: '2026-10-04T12:00:00Z',
  updatedAt: '2026-10-04T12:00:00Z',
};

function mountSidebar(props: Record<string, unknown> = {}, options: { attachTo?: HTMLElement } = {}) {
  return mount(ConversationsSidebar, {
    ...options,
    props: {
      query: '',
      filter: 'all',
      activeContextMenuId: null,
      conversations: [conversation],
      directRequests: [],
      groupInvitations: [],
      expanded: true,
      badge: 0,
      groupAvatarUrls: {},
      isLoading: false,
      isRefreshing: false,
      searchOpen: false,
      unreadCount: (item: Conversation) => item.unreadCount,
      conversationName: () => 'Alex',
      conversationIdentifier: () => '@alex',
      directAvatarUrl: () => undefined,
      isDirectOnline: () => true,
      directStatus: () => 'available',
      isFriendAvatarLoading: () => false,
      isGroupAvatarLoading: () => false,
      directInitials: () => 'A',
      contextMenuKey: (id: string) => id,
      segment: null,
      segments: [],
      segmentUnreadCounts: {},
      pinLimitReached: false,
      ...props,
    },
    global: { stubs: { LoadingRipple: { template: '<span data-loading />' } } },
  });
}

// motion-v watches visibility for its animations; jsdom has no IntersectionObserver.
beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

// Unmounting after each test stops the rows' motion animations, which would otherwise run on after the test
// environment is torn down and fail the run with an unhandled error.
enableAutoUnmount(afterEach);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ConversationsSidebar', () => {
  it('shows conversations that need attention beside the title, also while collapsed', () => {
    expect(mountSidebar().find('[data-section-badge]').exists()).toBe(false);
    const badge = mountSidebar({ badge: 2, expanded: false }).get('h1 [data-section-badge]');
    expect(badge.text()).toBe('2');
  });

  it('keeps listed conversations mounted during a background refresh', () => {
    const wrapper = mountSidebar({ isRefreshing: true });

    expect(wrapper.find('[data-swipeable-row]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Loading conversations');
  });

  it('shows the loader only while there is nothing to list yet', () => {
    const wrapper = mountSidebar({ conversations: [], isLoading: true });

    expect(wrapper.text()).toContain('Loading conversations');
  });

  it('shows the online dot for direct conversations with an online participant', () => {
    const wrapper = mountSidebar();
    const dot = wrapper.get('[data-presence-dot]');
    const avatar = dot.element.previousElementSibling as HTMLElement;

    expect(avatar.classList).toContain('border-2');
    expect(avatar.classList).toContain('border-[#2DA58F]');
    expect(dot.classes()).toContain('border-[3px]');
    expect(dot.classes()).toContain('border-harbor-surface');
    const offline = mountSidebar({ isDirectOnline: () => false });
    const offlineAvatar = offline.get('[data-conversation-avatar]').element as HTMLElement;

    expect(offlineAvatar.classList).toContain('border-2');
    expect(offlineAvatar.classList).toContain('border-harbor-waveform');
    expect(offline.find('[data-presence-dot]').exists()).toBe(false);
  });

  it('rings the picture for a live call the viewer may see, in place of the presence border', () => {
    const avatarOf = (wrapper: ReturnType<typeof mountSidebar>) =>
      wrapper.get('[data-conversation-avatar]').element as HTMLElement;

    // A group with people in its call.
    const liveGroup = mountSidebar({
      conversations: [
        {
          ...conversation,
          kind: 'group',
          title: 'Team',
          otherUserId: null,
          liveCall: { id: 'call-1', memberIds: ['ada'] },
        },
      ],
    });
    expect(avatarOf(liveGroup).classList).toContain('harbor-live-call-ring');

    // A friend who is in a direct call with me: the ring replaces the presence border, the dot stays.
    const liveDirect = mountSidebar({
      conversations: [{ ...conversation, liveCall: { id: 'call-2', memberIds: ['friend-1'] } }],
    });
    expect(avatarOf(liveDirect).classList).toContain('harbor-live-call-ring');
    expect(avatarOf(liveDirect).classList).not.toContain('border-[#2DA58F]');
    expect(liveDirect.find('[data-presence-dot]').exists()).toBe(true);

    // Waiting alone in a call the friend has not entered rings nothing; nor does a group call nobody entered.
    const waiting = mountSidebar({
      conversations: [{ ...conversation, liveCall: { id: 'call-3', memberIds: ['me'] } }],
    });
    expect(avatarOf(waiting).classList).not.toContain('harbor-live-call-ring');
    expect(avatarOf(waiting).classList).toContain('border-[#2DA58F]');
    const emptyGroup = mountSidebar({
      conversations: [
        { ...conversation, kind: 'group', title: 'Team', otherUserId: null, liveCall: { id: 'call-4', memberIds: [] } },
      ],
    });
    expect(avatarOf(emptyGroup).classList).not.toContain('harbor-live-call-ring');
  });

  it('swipes left to Profile and Delete for direct chats, and Info only for group creators', async () => {
    const direct = mountSidebar();
    const labels = (wrapper: ReturnType<typeof mountSidebar>) =>
      wrapper.findAll('[data-swipe-pane="trailing"] button').map((button) => button.text());

    expect(labels(direct)).toEqual(['Profile', 'Delete']);
    await direct.get('[data-swipe-pane="trailing"] button').trigger('click');
    expect(direct.emitted('details')?.[0]?.[0]).toMatchObject({ id: 'conversation-1' });

    const creatorGroup = mountSidebar({
      conversations: [{ ...conversation, kind: 'group', title: 'Team', role: 'creator', otherUserId: null }],
    });
    expect(labels(creatorGroup)).toEqual(['Info']);
  });

  it('shows the last activity time and opens the row menu from the hover arrow', async () => {
    const wrapper = mountSidebar({ activityTime: () => 'Yesterday' });

    expect(wrapper.get('[data-conversation-time]').text()).toBe('Yesterday');
    const menuButton = wrapper.get('[data-conversation-menu-button]');
    expect(menuButton.attributes('aria-label')).toBe('More options for Alex');
    let opened = false;
    wrapper.get('[data-conversation-row]').element.addEventListener('contextmenu', () => (opened = true));
    await menuButton.trigger('click');
    expect(opened).toBe(true);
    expect(wrapper.emitted('context-activate')?.[0]).toEqual(['conversation-conversation-1']);
  });

  it('marks manually unread conversations without an unread count', () => {
    const wrapper = mountSidebar();

    expect(wrapper.find('[data-marked-unread]').exists()).toBe(true);
    expect(wrapper.get('[data-swipe-pane="leading"] button').attributes('aria-label')).toBe('Mark as read');
  });

  it('opens invited group info from its avatar card while keeping join explicit', async () => {
    const invitation = {
      id: 'invite-1',
      groupId: 'group-1',
      groupTitle: 'Harbor Crew',
      groupAvatarUrl: '/groups/harbor.jpg',
      accessPolicy: 'password' as const,
      inviterId: 'ada',
      inviterName: 'Ada',
      createdAt: '2026-10-11T12:00:00Z',
    };
    const wrapper = mountSidebar({
      groupInvitations: [invitation],
      groupAvatarUrls: { 'group-1': '/groups/harbor.jpg' },
    });
    const card = wrapper.get('[aria-label="View Harbor Crew group info"]');

    expect(card.get('img').attributes('src')).toBe('/groups/harbor.jpg');
    expect(card.find('[data-presence-dot]').exists()).toBe(false);
    await card.trigger('click');
    expect(wrapper.emitted('group-invitation-details')?.[0]).toEqual([invitation]);
    expect(wrapper.emitted('accept-group-invitation')).toBeUndefined();

    await wrapper.get('[aria-label="Join Harbor Crew"]').trigger('click');
    expect(wrapper.emitted('accept-group-invitation')?.[0]).toEqual([invitation]);
  });

  it('shows the view title, search label and controls', () => {
    const wrapper = mountSidebar({ filter: 'groups' });
    expect(wrapper.get('h1').text()).toContain('Group chats');
    expect(wrapper.get('input').attributes('placeholder')).toBe('Search group chats');
    // One white switch, no teal action.
    expect(wrapper.find('[data-tone="accent"]').exists()).toBe(false);
    expect(wrapper.find('button[aria-label="Show friends chats"]').exists()).toBe(true);
  });

  it('switches views from the switch button', async () => {
    const wrapper = mountSidebar();
    await wrapper.get('button[aria-label="Show group chats"]').trigger('click');
    expect(wrapper.emitted('update:filter')).toEqual([['groups']]);
  });

  it('switches views with a header swipe', async () => {
    const wrapper = mountSidebar({}, { attachTo: document.body });
    await wrapper.vm.$nextTick();
    const title = wrapper.get('h1').element;
    title.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 20, pointerId: 1 }));
    title.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 150, clientY: 20, pointerId: 1 }));
    expect(wrapper.emitted('update:filter')).toEqual([['groups']]);
    wrapper.unmount();
  });

  it('does not switch views from a drag in the search field', async () => {
    const wrapper = mountSidebar({}, { attachTo: document.body });
    await wrapper.vm.$nextTick();
    const input = wrapper.get('input').element;
    input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 60, pointerId: 1 }));
    input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 150, clientY: 60, pointerId: 1 }));
    expect(wrapper.emitted('update:filter')).toBeUndefined();
    wrapper.unmount();
  });

  describe('changing the chat view', () => {
    // The parent owns the view, so a test plays its part: it applies the view the sidebar asks for.
    function mountWithView(options: { attachTo?: HTMLElement } = {}) {
      const wrapper = mountSidebar(
        { 'onUpdate:filter': (filter: ChatFilter) => wrapper.setProps({ filter }) },
        options,
      );
      return wrapper;
    }
    const title = (wrapper: ReturnType<typeof mountSidebar>) => wrapper.get('h1').text();
    const placeholder = (wrapper: ReturnType<typeof mountSidebar>) => wrapper.get('input').attributes('placeholder');

    it('blurs the old title out, then shows the new title and placeholder together', async () => {
      vi.useFakeTimers();
      const wrapper = mountWithView();

      await wrapper.get('button[aria-label="Show group chats"]').trigger('click');

      // While the old title blurs out, the header still describes the old view only.
      await vi.advanceTimersByTimeAsync(180);
      expect(title(wrapper)).toContain('Chats');
      expect(title(wrapper)).not.toContain('Group chats');
      expect(placeholder(wrapper)).toBe('Search chats');
      await vi.advanceTimersByTimeAsync(20);
      expect(title(wrapper)).toContain('Group chats');
      expect(placeholder(wrapper)).toBe('Search group chats');
    });

    it('swaps the title at once when reduced motion is preferred', async () => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query.includes('reduce'),
          addEventListener() {},
          removeEventListener() {},
        })),
      );
      const wrapper = mountWithView();

      await wrapper.get('button[aria-label="Show group chats"]').trigger('click');

      expect(title(wrapper)).toContain('Group chats');
      expect(title(wrapper)).not.toMatch(/^Chats/);
      expect(placeholder(wrapper)).toBe('Search group chats');
    });

    it('plays one selection haptic for a tap on the view switch', async () => {
      const wrapper = mountWithView();

      await wrapper.get('button[aria-label="Show group chats"]').trigger('click');

      expect(playHaptic).toHaveBeenCalledTimes(1);
      expect(playHaptic).toHaveBeenCalledWith('selection');
    });

    it('plays one selection haptic for a header swipe, and none while dragging', async () => {
      const wrapper = mountWithView({ attachTo: document.body });
      await wrapper.vm.$nextTick();
      const heading = wrapper.get('h1').element;

      heading.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 20, pointerId: 1 }),
      );
      heading.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, clientX: 200, clientY: 20, pointerId: 1 }),
      );
      expect(playHaptic).not.toHaveBeenCalled();
      heading.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 150, clientY: 20, pointerId: 1 }));

      expect(playHaptic).toHaveBeenCalledTimes(1);
      expect(playHaptic).toHaveBeenCalledWith('selection');
      wrapper.unmount();
    });

    it('stays silent when the parent changes the view', async () => {
      const wrapper = mountSidebar();

      await wrapper.setProps({ filter: 'direct' });

      expect(playHaptic).not.toHaveBeenCalled();
    });
  });

  it('keeps the query when switching views', async () => {
    const wrapper = mountSidebar({ query: 'al' });
    await wrapper.get('button[aria-label="Show group chats"]').trigger('click');
    expect(wrapper.emitted('update:query')).toBeUndefined();
  });

  it("shows the view's empty text", () => {
    expect(mountSidebar({ filter: 'groups', conversations: [], query: 'x' }).text()).toContain(
      'No group chats match your search.',
    );
    expect(mountSidebar({ filter: 'direct', conversations: [] }).text()).toContain('No friends chats yet.');
  });

  it('offers Create group at the top of group chats only', async () => {
    expect(mountSidebar().find('[data-create-group]').exists()).toBe(false);
    const wrapper = mountSidebar({ filter: 'groups' });
    await wrapper.get('[data-create-group]').trigger('click');
    expect(wrapper.emitted('create-group')).toHaveLength(1);
  });

  describe('segments', () => {
    const segments = [
      { id: 'work', title: 'Work', conversationIds: ['conversation-1'] },
      { id: 'family', title: 'Family', conversationIds: [] },
    ];

    it('shows All chats, each segment with its unread count, and a new segment button', () => {
      const wrapper = mountSidebar({ segments, segmentUnreadCounts: { work: 2 } });
      const chips = wrapper.findAll('[data-segment-chip]');
      expect(chips.map((chip) => chip.text())).toEqual(['All chats', 'Work2', 'Family']);
      expect(chips[0]!.attributes('aria-pressed')).toBe('true');
      expect(wrapper.find('[data-segment-create]').exists()).toBe(true);
    });

    it('picks a segment from its chip and creates one from the plus button', async () => {
      const wrapper = mountSidebar({ segments });
      await wrapper.findAll('[data-segment-chip]')[2]!.trigger('click');
      expect(wrapper.emitted('update:segment')).toEqual([['family']]);
      expect(playHaptic).toHaveBeenCalledWith('selection');
      await wrapper.get('[data-segment-create]').trigger('click');
      expect(wrapper.emitted('create-segment')).toEqual([[]]);
    });

    it('marks the chosen segment and explains how to fill an empty one', () => {
      const wrapper = mountSidebar({ segments, segment: 'family', conversations: [] });
      expect(wrapper.findAll('[data-segment-chip]')[2]!.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain("No chats in Family yet. Add one with Add to segment in a chat's menu.");
    });
  });
});
