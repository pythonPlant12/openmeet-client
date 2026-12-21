import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { playHaptic } from '@/services/haptics';
import type { Conversation, GroupInfo, GroupMember } from '@/services/social-api';

const api = vi.hoisted(() => ({ leaveGroup: vi.fn(), deleteGroup: vi.fn() }));
vi.mock('@/services/social-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/social-api')>()),
  socialApi: api,
}));
vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));
vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

const { default: GroupDetailsPanel } = await import('@/components/dashboard-page/groups/GroupDetailsPanel.vue');

afterEach(() => vi.clearAllMocks());

const group: Conversation = {
  id: 'group-1',
  kind: 'group',
  title: 'Harbor',
  accessPolicy: 'friendsOnly',
  groupCode: '4ibpDLfbdpK58VVh8efXDm',
  avatarUrl: null,
  role: 'member',
  otherUserId: null,
  messageCount: 0,
  unreadCount: 0,
  markedUnread: false,
  pinnedAt: null,
  liveCall: null,
  createdAt: '2026-10-03T12:00:00Z',
  updatedAt: '2026-10-03T12:00:00Z',
};

const info: GroupInfo = {
  id: 'group-1',
  title: 'Harbor',
  accessPolicy: 'friendsOnly',
  groupCode: '4ibpDLfbdpK58VVh8efXDm',
  avatarUrl: null,
  createdAt: '2026-10-03T12:00:00Z',
  memberCount: 2,
  isMember: true,
  role: 'member',
  canJoin: false,
};

const member = (id: string, name: string): GroupMember => ({
  id,
  name,
  nickname: id,
  avatarUrl: null,
  isOnline: false,
  status: null,
  role: 'member',
  joinedAt: '',
});

function mountPanel(props: Record<string, unknown> = {}) {
  return mount(GroupDetailsPanel, {
    props: {
      accessToken: 'token',
      currentUserId: 'me',
      friends: [],
      group,
      info,
      loading: false,
      members: [member('me', 'Me'), member('sam', 'Sam')],
      memberAvatarUrls: {},
      membersHasMore: false,
      membersLoadingMore: false,
      mutationBusy: false,
      beginMutation: () => Symbol('group-1'),
      endMutation: () => undefined,
      changeFriendship: async () => true,
      ...props,
    },
    global: {
      stubs: {
        LoadingRipple: { template: '<span />' },
        Dialog: { template: '<div><slot /></div>' },
        HarborDialogContent: { template: '<div><slot /></div>' },
        DialogHeader: { template: '<div><slot /></div>' },
        DialogTitle: { template: '<div><slot /></div>' },
        DialogDescription: { template: '<div><slot /></div>' },
        DialogFooter: { template: '<div><slot /></div>' },
        FriendshipChangeDialog: { template: '<div />' },
      },
    },
  });
}

describe('GroupDetailsPanel', () => {
  it('stacks group facts so long values fit the narrow details pane', () => {
    expect(mountPanel().get('[data-group-facts]').classes()).toContain('flex-col');
  });

  it('makes every participant clickable and swipeable like the mobile list', async () => {
    const wrapper = mountPanel();
    const rows = wrapper.findAll('[data-swipeable-row]');
    const samRow = rows.find((row) => row.text().includes('Sam'))!;

    expect(samRow.findAll('[data-swipe-pane="trailing"] button').map((button) => button.text())).toEqual([
      'Profile',
      'Add friend',
    ]);
    expect(samRow.find('[data-swipe-pane="leading"]').exists()).toBe(false);

    await samRow.get('[title="Open profile"]').trigger('click');
    expect(wrapper.emitted('open-profile')).toEqual([['sam', 'Sam']]);
  });

  it('offers direct messages on the right swipe only for friends', async () => {
    const wrapper = mountPanel({ friends: [{ id: 'sam', name: 'Sam', email: '', isOnline: true }] });
    const samRow = wrapper.findAll('[data-swipeable-row]').find((row) => row.text().includes('Sam'))!;

    expect(samRow.find('[data-friend-icon]').exists()).toBe(true);
    expect(samRow.findAll('[data-swipe-pane="trailing"] button').map((button) => button.text())).toEqual(['Profile']);

    await samRow.get('[data-swipe-pane="leading"] button').trigger('click');
    expect(wrapper.emitted('chat-member')?.[0]?.[0]).toMatchObject({ id: 'sam' });
  });

  it('rings the members who are in the group live call in place of their presence border', () => {
    const wrapper = mountPanel({
      members: [{ ...member('sam', 'Sam'), isOnline: true, status: 'available', inLiveCall: true }, member('pat', 'Pat')],
    });
    const samRow = wrapper.findAll('[data-swipeable-row]').find((row) => row.text().includes('Sam'))!;
    const patRow = wrapper.findAll('[data-swipeable-row]').find((row) => row.text().includes('Pat'))!;
    const samAvatar = samRow.get('.relative > span').element as HTMLElement;
    const patAvatar = patRow.get('.relative > span').element as HTMLElement;

    expect(samAvatar.classList).toContain('harbor-live-call-ring');
    expect(samAvatar.classList).not.toContain('border-[#2DA58F]');
    expect(samRow.find('[data-presence-dot]').exists()).toBe(true);
    expect(patAvatar.classList).not.toContain('harbor-live-call-ring');
  });

  it('frames participant avatars by status and keeps dots on the panel surface', () => {
    const wrapper = mountPanel({
      members: [{ ...member('sam', 'Sam'), isOnline: true, status: 'doNotDisturb' }, member('pat', 'Pat')],
    });
    const samRow = wrapper.findAll('[data-swipeable-row]').find((row) => row.text().includes('Sam'))!;
    const patRow = wrapper.findAll('[data-swipeable-row]').find((row) => row.text().includes('Pat'))!;
    const dot = samRow.get('[data-presence-dot]');
    const avatar = dot.element.previousElementSibling as HTMLElement;

    expect(avatar.classList).toContain('border-2');
    expect(avatar.classList).toContain('border-harbor-danger');
    expect(dot.classes()).toContain('border-[3px]');
    expect(dot.classes()).toContain('border-harbor-surface');
    const offlineAvatar = patRow.get('.relative > span').element as HTMLElement;

    expect(offlineAvatar.classList).toContain('border-2');
    expect(offlineAvatar.classList).toContain('border-harbor-waveform');
    expect(patRow.find('[data-presence-dot]').exists()).toBe(false);
  });

  it('shows Remove from group only to group managers', () => {
    const admin = mountPanel({ info: { ...info, role: 'admin' }, group: { ...group, role: 'admin' } });
    const samRow = admin.findAll('[data-swipeable-row]').find((row) => row.text().includes('Sam'))!;

    expect(samRow.findAll('[data-swipe-pane="trailing"] button').map((button) => button.text())).toEqual([
      'Profile',
      'Add friend',
      'Remove',
    ]);
  });

  function confirmAction(wrapper: ReturnType<typeof mountPanel>, label: string) {
    return wrapper.findAll('[data-confirm-dialog-action]').find((button) => button.text().includes(label))!;
  }

  it('quits the group once the quit confirmation is confirmed', async () => {
    api.leaveGroup.mockResolvedValue(undefined);
    const wrapper = mountPanel();

    expect(wrapper.text()).toContain('Quit Harbor?');
    expect(wrapper.text()).toContain("You'll stop receiving its messages.");
    await confirmAction(wrapper, 'Quit group').trigger('click');
    await flushPromises();

    expect(api.leaveGroup).toHaveBeenCalledWith('token', 'group-1');
    expect(playHaptic).toHaveBeenCalledWith('warning');
    expect(wrapper.emitted('removed')).toEqual([['group-1']]);
  });

  it('deletes the group once the delete confirmation is confirmed', async () => {
    api.deleteGroup.mockResolvedValue(undefined);
    const wrapper = mountPanel({ info: { ...info, role: 'creator' }, group: { ...group, role: 'creator' } });

    expect(wrapper.text()).toContain('Delete Harbor?');
    await confirmAction(wrapper, 'Delete group').trigger('click');
    await flushPromises();

    expect(api.deleteGroup).toHaveBeenCalledWith('token', 'group-1');
    expect(wrapper.emitted('removed')).toEqual([['group-1']]);
  });
});
