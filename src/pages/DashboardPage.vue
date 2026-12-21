<script setup lang="ts">
import { useDebounceFn, useMediaQuery, useNow } from '@vueuse/core';
import { Trash2, UserX } from 'lucide-vue-next';
import { motion } from 'motion-v';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import JoinRoomDialog from '@/components/dashboard-page/actions/JoinRoomDialog.vue';
import CallDetailsDialog from '@/components/dashboard-page/calls/CallDetailsDialog.vue';
import CallsSidebar from '@/components/dashboard-page/calls/CallsSidebar.vue';
import ChatPane from '@/components/dashboard-page/chat/ChatPane.vue';
import {
  isVoiceMessageFileName,
  recordedVoiceMessageDetails,
  shareDecodedVoiceMessage,
} from '@/components/dashboard-page/chat/voice-message';
import ConversationsSidebar from '@/components/dashboard-page/conversations/ConversationsSidebar.vue';
import SegmentNameDialog from '@/components/dashboard-page/conversations/SegmentNameDialog.vue';
import { type ChatFilter, filterConversations } from '@/components/dashboard-page/conversations/chat-filter';
import DetailsPane from '@/components/dashboard-page/details/DetailsPane.vue';
import ContactProfileDialog from '@/components/dashboard-page/friends/ContactProfileDialog.vue';
import FriendsSidebar from '@/components/dashboard-page/friends/FriendsSidebar.vue';
import AcceptGroupInvitationDialog from '@/components/dashboard-page/groups/AcceptGroupInvitationDialog.vue';
import CreateGroupDialog from '@/components/dashboard-page/groups/CreateGroupDialog.vue';
import GroupInfoDialog from '@/components/dashboard-page/groups/GroupInfoDialog.vue';
import GroupPasswordDialog from '@/components/dashboard-page/groups/GroupPasswordDialog.vue';
import JoinGroupDialog from '@/components/dashboard-page/groups/JoinGroupDialog.vue';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { LoadingRipple } from '@/components/ui/loading';
import { toast } from '@/components/ui/toast';
import { useAttachmentCache } from '@/composables/useAttachmentCache';
import { useAuth } from '@/composables/useAuth';
import { useAvatarCache } from '@/composables/useAvatarCache';
import { useCallHistory } from '@/composables/useCallHistory';
import { useChatSegments } from '@/composables/useChatSegments';
import { useIncomingCalls } from '@/composables/useIncomingCalls';
import { useMeetingNavigation } from '@/composables/useMeetingNavigation';
import { useOwnProfile } from '@/composables/useOwnProfile';
import { useProfileAddress } from '@/composables/useProfileAddress';
import { SIDEBAR_COLLAPSED_WIDTH, useSidebarResize } from '@/composables/useSidebarResize';
import { useWebrtc } from '@/composables/useWebrtc';
import { askToLeaveActiveCall } from '@/lib/leave-call-prompt';
import { formatListTime } from '@/lib/list-time';
import { liveFriendship } from '@/lib/friendship';
import { leavesActiveCall, showsLiveCallRing } from '@/lib/live-call';
import { callAgainTargets } from '@/lib/meetings';
import {
  type ConversationActivity,
  MAX_PINNED_CONVERSATIONS,
  sortConversationsByActivity,
  toggledReactions,
  upsertConversationByActivity,
} from '@/pages/dashboard-chat-state';
import {
  type CallsPanel,
  type GroupMutationToken,
  type SidebarPanel,
  beginGroupMutation as acquireGroupMutation,
  dashboardPanelState,
  groupAccessPolicyLabel,
  endGroupMutation as releaseGroupMutation,
  shouldApplyDashboardRequest,
  sidebarForPanelQuery,
} from '@/pages/dashboard-group-state';
import { playHaptic } from '@/services/haptics';
import { getSystemNotificationPermission, requestSystemNotificationPermission } from '@/services/notifications';
import {
  type BadgeCounts,
  type ChatSegment,
  type ContactProfile,
  type Conversation,
  type ConversationMessage,
  type DirectMessageRequest,
  type Friend,
  type FriendRequest,
  type GifSearchResult,
  type GroupAccessPolicy,
  type GroupInfo,
  type GroupInvitation,
  type GroupMember,
  type GroupSearchResult,
  type MeetingPerson,
  type MeetingSession,
  type MessageReaction,
  type OutgoingFriendRequest,
  SocialApiError,
  type UserSearchResult,
  socialApi,
} from '@/services/social-api';
import { coverScreenTop } from '@/services/system-bars';
import { cookieUtils } from '@/utils';

const router = useRouter();
const route = useRoute();
const { accessToken, currentUser, isAuthenticated, isCheckingSession } = useAuth();
const profileAddress = useProfileAddress();
const SIDEBAR_PANEL_STORAGE_KEY = 'openmeet.dashboard.sidebar-panel';
const NOTIFICATION_WARNING_DISMISSED_KEY = 'openmeet.dashboard.notification-warning-dismissed';
const MESSAGE_PAGE_SIZE = 50;

function parseSidebarPanel(value: string | null): SidebarPanel | null {
  return value === 'messages' || value === 'friends' ? value : null;
}

function restoreSidebarPanel() {
  try {
    return (
      parseSidebarPanel(localStorage.getItem(SIDEBAR_PANEL_STORAGE_KEY)) ??
      parseSidebarPanel(cookieUtils.get(SIDEBAR_PANEL_STORAGE_KEY))
    );
  } catch {
    return parseSidebarPanel(cookieUtils.get(SIDEBAR_PANEL_STORAGE_KEY));
  }
}

function readDismissedNotificationPermission() {
  try {
    return localStorage.getItem(NOTIFICATION_WARNING_DISMISSED_KEY);
  } catch {
    return null;
  }
}

function dismissNotificationWarning() {
  dismissedNotificationPermission.value = notificationPermission.value;
  try {
    localStorage.setItem(NOTIFICATION_WARNING_DISMISSED_KEY, notificationPermission.value);
  } catch {
    // Without storage the warning stays dismissed for this visit only.
  }
}

function persistSidebarPanel(panel: SidebarPanel | null) {
  const value = panel ?? 'none';
  try {
    localStorage.setItem(SIDEBAR_PANEL_STORAGE_KEY, value);
  } catch {
    // Cookie persistence keeps the workspace preference when local storage is unavailable.
  }
  cookieUtils.set(SIDEBAR_PANEL_STORAGE_KEY, value, 180);
}

const conversations = ref<Conversation[]>([]);
const friends = ref<Friend[]>([]);
const friendAvatarUrls = ref<Record<string, string>>({});
const groupAvatarUrls = ref<Record<string, string>>({});
const loadingFriendAvatarIds = ref(new Set<string>());
const loadingGroupAvatarIds = ref(new Set<string>());
const incomingFriendRequests = ref<FriendRequest[]>([]);
const outgoingFriendRequests = ref<OutgoingFriendRequest[]>([]);
// Until the friends list loads, a profile's friend button follows the friendship the profile reported.
const hasLoadedFriends = ref(false);
const directRequests = ref<DirectMessageRequest[]>([]);
const groupInvitations = ref<GroupInvitation[]>([]);
const activeGroupInvitation = ref<GroupInvitation | null>(null);
const searchQuery = ref('');
const chatFilter = ref<ChatFilter>('all');
const chatSegments = useChatSegments(accessToken);
const isConversationSearchOpen = ref(false);
const peopleSearchQuery = ref('');
const isPeopleSearchOpen = ref(false);
const peopleSearchResults = ref<UserSearchResult[]>([]);
const isSearchingUsers = ref(false);
// The Contacts groups search also finds groups the user is not in, one page at a time.
const groupSearchQuery = ref('');
const groupSearchResults = ref<GroupSearchResult[]>([]);
const groupSearchNextOffset = ref<number | null>(null);
const isSearchingGroups = ref(false);
const isLoadingMoreGroups = ref(false);
// A search result's Group info may join the group; a password group's checked password is kept for the join.
const groupInfoJoin = ref<{ groupId: string; password?: string } | null>(null);
const isJoiningGroupFromInfo = ref(false);
const groupPasswordTarget = ref<GroupSearchResult | null>(null);
const searchGroupPassword = ref('');
const groupPasswordError = ref('');
const isCheckingGroupPassword = ref(false);
const selectedConversation = ref<Conversation | null>(null);
const pendingDirectFriend = ref<Friend | null>(null);
const isLoading = ref(true);
const isRefreshingConversations = ref(false);
const isRefreshingFriends = ref(false);
const isOpeningDirect = ref<string | null>(null);
const isAddingFriend = ref(false);
// True while the profile's friend button sends or cancels a request.
const isUpdatingProfileFriendRequest = ref(false);
const isRemovingFriend = ref<string | null>(null);
const isDeletingConversation = ref<string | null>(null);
const isLeavingGroup = ref<string | null>(null);
const isRespondingToFriendRequest = ref<string | null>(null);
const isCreatingGroup = ref(false);
const startingCallConversationId = ref<string | null>(null);
// The sidebar shows one section. Messages or Friends is remembered across visits; Calls opens on request.
const sidebarSection = ref<SidebarPanel | null>(restoreSidebarPanel());
const callsPanel = ref<CallsPanel>('collapsed');
const activeSidebarSection = computed(() => dashboardPanelState(sidebarSection.value, callsPanel.value));
const activeContextMenuId = ref<string | null>(null);
const contextMenuResets = ref<Record<string, number>>({});
const isGroupDialogOpen = ref(false);
const isJoinGroupDialogOpen = ref(false);
const isJoinRoomDialogOpen = ref(false);
const { createMeeting } = useMeetingNavigation();
const isGroupProfileDialogOpen = ref(false);
const isContactProfileDialogOpen = ref(false);
const isContactRemoveConfirmationOpen = ref(false);
// The friend whose removal from the friends list waits for confirmation.
const friendToRemove = ref<Friend | null>(null);
const contactProfile = ref<ContactProfile | null>(null);
const isContactProfileLoading = ref(false);
const contactProfileError = ref('');
const groupInfo = ref<GroupInfo | null>(null);
const groupMembers = ref<GroupMember[]>([]);
const groupMembersNextOffset = ref<number | null>(null);
const isLoadingMoreGroupMembers = ref(false);
const memberAvatarCache = useAvatarCache((path) => socialApi.loadAvatar(accessToken.value ?? '', path));
// Friends' avatars are already loaded, so only other participants need a separate fetch.
const groupMemberAvatarUrls = computed(() =>
  Object.fromEntries(
    groupMembers.value.flatMap((member) => {
      const url =
        friendAvatarUrls.value[member.id] ?? (member.avatarUrl ? memberAvatarCache.urls.value[member.avatarUrl] : '');
      return url ? [[member.id, url]] : [];
    }),
  ),
);
const activeGroupMutations = reactive(new Map<string, GroupMutationToken>());
const isGroupProfileLoading = ref(false);
const groupProfileError = ref('');
const messages = ref<ConversationMessage[]>([]);
const messageContent = ref('');
const messageAttachments = ref<File[]>([]);
const messageReplyTo = ref<ConversationMessage | null>(null);
const unreadStartSequence = ref<number | null>(null);
const messageAttachmentCache = useAttachmentCache(
  () => currentUser.value?.id,
  (path) => socialApi.loadConversationAttachment(accessToken.value ?? '', path),
);
const messageAttachmentUrls = computed(() => messageAttachmentCache.urls.value);
const MAX_AUTO_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGE_ATTACHMENTS = 10;
const MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES = 25 * 1024 * 1024;
const gifResults = ref<GifSearchResult[]>([]);
const isSearchingGifs = ref(false);
const gifSearchError = ref('');
const gifPreviewCache = useAttachmentCache(
  () => currentUser.value?.id,
  (path) => socialApi.loadConversationAttachment(accessToken.value ?? '', path),
);
const gifPreviewUrls = computed(() =>
  Object.fromEntries(
    gifResults.value.flatMap((gif) => {
      const url = gifPreviewCache.urls.value[socialApi.gifImagePath(gif.id, 'preview')];
      return url ? [[gif.id, url]] : [];
    }),
  ),
);
// A quote belongs to its conversation; switching chats by any route drops it so it cannot be sent elsewhere.
watch(
  () => selectedConversation.value?.id,
  (id, previousId) => {
    if (id !== previousId) messageReplyTo.value = null;
  },
);

watch(messages, (nextMessages) => {
  let remaining = MAX_AUTO_ATTACHMENT_BYTES;
  const paths = nextMessages
    .slice()
    .reverse()
    .flatMap((message) => message.attachments ?? [])
    .filter((attachment) => {
      if (
        !attachment.contentType.startsWith('image/') &&
        !attachment.contentType.startsWith('video/') &&
        !attachment.contentType.startsWith('audio/') &&
        attachment.contentType !== 'application/pdf'
      )
        return false;
      if (attachment.byteSize > remaining) return false;
      remaining -= attachment.byteSize;
      return true;
    })
    .map((attachment) => attachment.url);
  void messageAttachmentCache.ensure(paths);
});

function loadMessageAttachment(path: string) {
  return messageAttachmentCache.ensure([path]);
}

// One batch, so the cache loads a few at a time: the server refuses Giphy requests past its limit at once.
function loadGifPreviews(gifs: GifSearchResult[]) {
  void gifPreviewCache.ensure(gifs.map((gif) => socialApi.gifImagePath(gif.id, 'preview')));
}

let gifSearchRequest = 0;
function invalidateGifSearch() {
  gifSearchRequest += 1;
  gifResults.value = [];
  isSearchingGifs.value = false;
  gifSearchError.value = '';
  gifPreviewCache.clear();
}

async function searchGifs(query: string) {
  const request = ++gifSearchRequest;
  const token = accessToken.value;
  const search = query.trim();
  if (!search || !token) {
    gifResults.value = [];
    isSearchingGifs.value = false;
    gifSearchError.value = '';
    gifPreviewCache.clear();
    return;
  }

  isSearchingGifs.value = true;
  gifSearchError.value = '';
  try {
    const results = await socialApi.searchGifs(token, search);
    if (request === gifSearchRequest) gifResults.value = results;
  } catch (error) {
    console.error('[Dashboard] Failed to search GIFs:', error);
    if (request === gifSearchRequest) {
      gifResults.value = [];
      gifSearchError.value = 'GIF search is unavailable.';
    }
  } finally {
    if (request === gifSearchRequest) isSearchingGifs.value = false;
  }
}

async function selectGif(gif: GifSearchResult) {
  const token = accessToken.value;
  if (!token || isSendingMessage.value || messageAttachments.value.length >= MAX_MESSAGE_ATTACHMENTS) {
    if (messageAttachments.value.length >= MAX_MESSAGE_ATTACHMENTS) {
      toast({ title: `You can send up to ${MAX_MESSAGE_ATTACHMENTS} attachments at once.`, variant: 'destructive' });
    }
    return;
  }

  const slashDraft = messageContent.value;
  const conversationId = selectedConversation.value.id;
  const conversationRevision = messageRequest;
  messageContent.value = '';
  try {
    const image = await socialApi.loadGifImage(token, gif.id);
    // A completed download belongs only to the conversation state that requested it. Do not retain
    // its Blob through a File or restore its command after navigation reset that state.
    if (selectedConversation.value?.id !== conversationId || messageRequest !== conversationRevision) return;
    const nextTotal = messageAttachments.value.reduce((total, attachment) => total + attachment.size, 0) + image.size;
    if (nextTotal > MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES) {
      toast({ title: 'Attachments in one message must total 25 MB or less.', variant: 'destructive' });
      messageContent.value = slashDraft;
      return;
    }
    messageAttachments.value = [
      ...messageAttachments.value,
      new File([image], `giphy-${gif.id}.webp`, { type: 'image/webp' }),
    ];
    gifResults.value = [];
    gifSearchError.value = '';
    gifPreviewCache.clear();
  } catch (error) {
    console.error('[Dashboard] Failed to attach GIF:', error);
    if (selectedConversation.value?.id !== conversationId || messageRequest !== conversationRevision) return;
    messageContent.value = slashDraft;
    toast({ title: 'Could not attach this GIF. Try another one.', variant: 'destructive' });
  }
}
const nextMessageBefore = ref<number | null>(null);
const chatPane = ref<{
  focusComposer: () => void;
  getScrollState: () => { height: number; top: number } | null;
  isNearBottom: () => boolean;
  restoreScroll: (state: { height: number; top: number } | null) => void;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  scrollToMessage: (sequence: number) => boolean;
} | null>(null);
const detailsPane = ref<{
  openAddMembers: () => void;
  openQuitGroup: () => void;
  openRemoveGroup: () => void;
  openSettings: () => void;
} | null>(null);
const conversationActivity = ref<Record<string, ConversationActivity>>({});
const animatedMessageSequences = ref(new Set<number>());
const isLoadingMessages = ref(false);
const isLoadingOlderMessages = ref(false);
const isSendingMessage = ref(false);
const groupTitle = ref('');
const groupPolicy = ref<GroupAccessPolicy>('open');
const groupPassword = ref('');
const groupMemberSearch = ref('');
const groupMemberIds = ref<string[]>([]);
const joinGroupCode = ref('');
const joinGroupPassword = ref('');
const joinGroupPreview = ref<GroupInfo | null>(null);
const isPreviewingGroup = ref(false);
const isJoiningGroup = ref(false);
const joinGroupError = ref('');
const feedbackError = ref('');
const feedbackMessage = ref('');
const notificationPermission = ref(getSystemNotificationPermission());
// Stores the permission state the user dismissed, so the warning returns if that state changes.
const dismissedNotificationPermission = ref(readDismissedNotificationPermission());
let hasStartedDashboard = false;
let friendSearchRequest = 0;
let peopleSearchTimer: number | undefined;
let groupSearchRequest = 0;
let groupSearchTimer: number | undefined;
let friendRefreshRequest = 0;
let friendRefreshPending = false;
let conversationRefreshRequest = 0;
let conversationRefreshPending = false;
let conversationRefreshPromise: Promise<void> | null = null;
let friendAvatarRequest = 0;
let groupAvatarRequest = 0;
let groupAvatarSources: Record<string, string> = {};
let contactProfileRequest = 0;
let groupProfileRequest = 0;
let groupProfilePromise: { groupId: string; promise: Promise<void> } | null = null;
let messageRequest = 0;
const reactionRequestByMessage = new Map<number, number>();
let joinGroupPreviewRequest = 0;
let callLaunchRequest = 0;
let isUnmounted = false;

const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const isDesktop = useMediaQuery('(min-width: 1024px)');
// On desktop the sidebar's edge drags to resize it, or almost fully left to collapse it to a rail of pictures.
const sidebar = ref<HTMLElement | null>(null);
const sidebarSize = useSidebarResize(computed(() => sidebar.value?.parentElement));
const isSidebarCollapsed = computed(() => isDesktop.value && sidebarSize.collapsed.value);
// On a phone the workspace always reaches under the status bar, and the sidebar pads for it. An open chat covers
// that area too, so covering it only while a chat was open resized the app's web view on every open and back,
// which made the list and the chat jump in the middle of their transitions.
const isPhoneLayout = useMediaQuery('(max-width: 639px)');
watch(isPhoneLayout, (phone) => coverScreenTop('dashboard', phone), { immediate: true });
onBeforeUnmount(() => coverScreenTop('dashboard', false));
const showNotificationPermissionWarning = computed(
  () =>
    (notificationPermission.value === 'default' || notificationPermission.value === 'denied') &&
    dismissedNotificationPermission.value !== notificationPermission.value,
);
const canRequestNotificationPermission = computed(() => notificationPermission.value === 'default');

const friendById = computed(() => new Map(friends.value.map((friend) => [friend.id, friend])));
const groupConversations = computed(() => conversations.value.filter((conversation) => conversation.kind === 'group'));
const pinLimitReached = computed(
  () => conversations.value.filter(({ pinnedAt }) => pinnedAt).length >= MAX_PINNED_CONVERSATIONS,
);
const filteredConversations = computed(() =>
  filterConversations(
    conversations.value,
    chatFilter.value,
    searchQuery.value,
    conversationName,
    chatSegments.activeConversationIds.value,
  ),
);
// A segment chip counts its chats that need attention, as the Chats badge does for every chat.
const segmentUnreadCounts = computed(() => {
  const unread = new Set(
    conversations.value
      .filter((conversation) => unreadCount(conversation) > 0 || conversation.markedUnread)
      .map(({ id }) => id),
  );
  return Object.fromEntries(
    chatSegments.segments.value.map((segment) => [
      segment.id,
      segment.conversationIds.filter((id) => unread.has(id)).length,
    ]),
  );
});
const filteredFriends = computed(() => {
  const query = peopleSearchQuery.value.trim().toLocaleLowerCase();

  return [...friends.value]
    .sort((first, second) => first.name.localeCompare(second.name))
    .filter(
      (friend) =>
        !query || friend.name.toLocaleLowerCase().includes(query) || friend.email.toLocaleLowerCase().includes(query),
    );
});
const isPeopleSearchActive = computed(() => isPeopleSearchOpen.value && !!peopleSearchQuery.value.trim());
const newPeopleSearchResults = computed(() => peopleSearchResults.value.filter((result) => !isExistingFriend(result)));
const peopleResultAvatarUrls = computed(() =>
  Object.fromEntries(
    newPeopleSearchResults.value.flatMap((result) => {
      const url = result.avatarUrl ? memberAvatarCache.urls.value[result.avatarUrl] : undefined;
      return url ? [[result.id, url]] : [];
    }),
  ),
);
const groupResultAvatarUrls = computed(() =>
  Object.fromEntries(
    groupSearchResults.value.flatMap((result) => {
      const url = result.avatarUrl ? memberAvatarCache.urls.value[result.avatarUrl] : undefined;
      return url ? [[result.id, url]] : [];
    }),
  ),
);
// Statuses are only visible between friends, so the friends list is the live source for participants too.
// The shown group's live call rings the members who are in it.
const shownGroupLiveMemberIds = computed(() => {
  const shownGroupId = groupInfo.value?.id;
  if (!shownGroupId) return new Set<string>();
  const group = conversations.value.find((conversation) => conversation.id === shownGroupId);
  return new Set(group?.liveCall?.memberIds ?? []);
});
const groupMembersWithPresence = computed(() =>
  groupMembers.value.map((member) => {
    const friend = friendById.value.get(member.id);
    const inLiveCall = shownGroupLiveMemberIds.value.has(member.id);
    return friend
      ? { ...member, isOnline: friend.isOnline, status: friend.status ?? member.status, inLiveCall }
      : { ...member, inLiveCall };
  }),
);
const visibleFriends = computed(() =>
  sidebarSection.value === 'friends' ? filteredFriends.value : filteredFriends.value.slice(0, 5),
);
const selectedFriend = computed(() => {
  if (pendingDirectFriend.value) return pendingDirectFriend.value;
  if (selectedConversation.value?.kind !== 'direct') return null;
  return friendById.value.get(selectedConversation.value.otherUserId ?? '') ?? null;
});
const selectedTitle = computed(() => {
  if (pendingDirectFriend.value) return pendingDirectFriend.value.name;
  return selectedConversation.value ? conversationName(selectedConversation.value) : 'Conversation';
});
const selectedIsGroup = computed(() => selectedConversation.value?.kind === 'group');
const selectedGroupAvatarUrl = computed(() =>
  selectedConversation.value ? groupAvatarUrls.value[selectedConversation.value.id] : undefined,
);
const groupInfoAvatarUrl = computed(() =>
  groupInfo.value ? groupAvatarUrls.value[groupInfo.value.id] : selectedGroupAvatarUrl.value,
);
const hasSelectedConversation = computed(() => !!selectedConversation.value || !!pendingDirectFriend.value);

watch(
  hasSelectedConversation,
  (open) => window.dispatchEvent(new CustomEvent<boolean>('openmeet:dashboard-chat-state', { detail: open })),
  { immediate: true },
);
// App skips message notifications for the conversation on screen.
watch(
  () => selectedConversation.value?.id ?? null,
  (conversationId) =>
    window.dispatchEvent(new CustomEvent<string | null>('openmeet:active-conversation', { detail: conversationId })),
  { immediate: true },
);
const contactProfileFriend = computed(() =>
  contactProfile.value
    ? (friends.value.find((friend) => friend.id === contactProfile.value?.id && friend.friendshipId) ?? null)
    : null,
);
const contactProfilePendingRequest = computed(() =>
  contactProfile.value
    ? (incomingFriendRequests.value.find((request) => request.user.id === contactProfile.value?.id) ?? null)
    : null,
);
// The friend button follows the live friends list, which refreshes on every `Friends` event.
const contactProfileFriendship = computed(() => {
  const profile = contactProfile.value;
  if (!profile) return 'none';
  const lists = hasLoadedFriends.value
    ? {
        friends: friends.value,
        incomingRequests: incomingFriendRequests.value,
        outgoingRequests: outgoingFriendRequests.value,
      }
    : null;
  return liveFriendship(profile.id, lists, profile.friendship);
});
const isCallLaunchActive = computed(() => startingCallConversationId.value !== null);
// The active call (ADR 0001): a live call that is yours offers Return to call, which expands the call screen.
const {
  callSessionId: activeCallSessionId,
  roomId: activeRoomId,
  isConnected: isActiveCallConnected,
  activeCallRoute,
  expand: expandActiveCall,
  leaveRoom: leaveActiveCall,
} = useWebrtc();
function returnToActiveCall() {
  expandActiveCall();
  if (activeCallRoute.value) void router.push(activeCallRoute.value);
}
// Before a call on another conversation is started or joined on the server, the person decides whether to
// leave the active call; a conversation whose live call is the active call simply returns to it.
async function leaveActiveCallFor(conversation: Conversation): Promise<boolean> {
  const active = {
    connected: isActiveCallConnected.value,
    callSessionId: activeCallSessionId.value,
    roomId: activeRoomId.value,
  };
  const target = conversation.liveCall?.id ?? `new-call-for-${conversation.id}`;
  if (!leavesActiveCall(active, target)) return true;
  if (!(await askToLeaveActiveCall())) return false;
  leaveActiveCall();
  return true;
}

function beginGroupMutation(groupId: string) {
  return acquireGroupMutation(activeGroupMutations, groupId);
}

function endGroupMutation(groupId: string, token: GroupMutationToken) {
  releaseGroupMutation(activeGroupMutations, groupId, token);
}

function isGroupMutationBusy(groupId: string) {
  return activeGroupMutations.has(groupId);
}

function isFriendAvatarLoading(userId: string) {
  return loadingFriendAvatarIds.value.has(userId);
}

function isGroupAvatarLoading(groupId: string) {
  return loadingGroupAvatarIds.value.has(groupId);
}

function conversationName(conversation: Conversation) {
  if (conversation.kind === 'group') return conversation.title?.trim() || 'Untitled group';
  return friendById.value.get(conversation.otherUserId ?? '')?.name || 'Direct conversation';
}

function conversationIdentifier(conversation: Conversation) {
  if (conversation.kind === 'group') {
    return conversation.groupCode ? `#${conversation.groupCode}` : conversationName(conversation);
  }

  const nickname = friendById.value.get(conversation.otherUserId ?? '')?.nickname;
  return nickname ? `@${nickname}` : conversationName(conversation);
}

function userInitials(name?: string | null) {
  return (
    name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || '?'
  );
}

const contactProfileConversation = computed(
  () =>
    conversations.value.find(
      (conversation) => conversation.kind === 'direct' && conversation.otherUserId === contactProfile.value?.id,
    ) ?? null,
);
const contactProfileConversationId = computed(() => contactProfileConversation.value?.id ?? null);
// A Profile rings only for a direct live call with that person, never for their calls with others.
const contactProfileInLiveCall = computed(
  () => !!contactProfileConversation.value && showsLiveCallRing(contactProfileConversation.value),
);

function formatProfileDate(value: string | null) {
  if (!value) return 'No activity recorded';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';

  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function clearFeedback() {
  feedbackError.value = '';
  feedbackMessage.value = '';
}

async function requestNotificationPermission() {
  notificationPermission.value = await requestSystemNotificationPermission();
}

function formatMessageTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';

  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

// The sidebar's time of a conversation's last activity: the clock today, "Yesterday", a weekday within the
// week, then a short date.
function conversationActivityTime(conversation: Conversation) {
  const timestamp = conversationActivity.value[conversation.id]?.lastActivityAt ?? Date.parse(conversation.updatedAt);
  return formatListTime(timestamp, callsNow.value);
}

const { avatarUrl: ownAvatarUrl } = useOwnProfile();

// Calls started from a group conversation show the group's picture in the call history.
function callGroup(meeting: MeetingSession) {
  const conversation = meeting.conversationId
    ? conversations.value.find((item) => item.id === meeting.conversationId)
    : undefined;
  return conversation?.kind === 'group' ? { avatarUrl: groupAvatarUrls.value[conversation.id] } : null;
}

function messageSenderAvatar(message: ConversationMessage) {
  const url = isLocalMessage(message)
    ? ownAvatarUrl.value
    : (friendAvatarUrls.value[message.senderId] ?? groupMemberAvatarUrls.value[message.senderId]);
  return { url: url ?? undefined, initials: userInitials(message.senderName) };
}

function isLocalMessage(message: ConversationMessage) {
  return message.senderId === currentUser.value?.id;
}

function messageTimestamp(message: ConversationMessage) {
  const timestamp = Date.parse(message.createdAt);
  return Number.isNaN(timestamp) ? Date.now() : timestamp;
}

function updateConversationActivity(message: ConversationMessage) {
  const existing = conversationActivity.value[message.conversationId];
  const isVisible = selectedConversation.value?.id === message.conversationId;
  const unreadCount = isLocalMessage(message) || isVisible ? 0 : (existing?.unreadCount ?? 0) + 1;

  conversationActivity.value = {
    ...conversationActivity.value,
    [message.conversationId]: {
      lastActivityAt: messageTimestamp(message),
      unreadCount,
    },
  };
  conversations.value = sortConversationsByActivity(conversations.value, conversationActivity.value);
}

function markConversationRead(conversationId: string) {
  conversations.value = conversations.value.map((conversation) =>
    conversation.id === conversationId ? { ...conversation, unreadCount: 0, markedUnread: false } : conversation,
  );
  const activity = conversationActivity.value[conversationId];
  if (!activity?.unreadCount) return;

  conversationActivity.value = {
    ...conversationActivity.value,
    [conversationId]: { ...activity, unreadCount: 0 },
  };
}

function unreadCount(conversation: Conversation) {
  return conversation.unreadCount + (conversationActivity.value[conversation.id]?.unreadCount ?? 0);
}

// A voice message shows in the thread as soon as it is recorded, while it uploads. Pending messages
// use sequences above any real one, so they stay last when realtime updates re-sort the thread, and
// play from the local recording. The sent message replaces its pending copy whichever way it
// arrives first: the upload response or a realtime update, matched by the unique recording name.
const PENDING_SEQUENCE_BASE = Number.MAX_SAFE_INTEGER - 1_000_000;
let pendingSequence = PENDING_SEQUENCE_BASE;
const pendingMessageSequences = new Set<number>();
// Sent messages that replaced a pending copy, which already played the entrance animation.
const settledVoiceSequences = new Set<number>();

function isPendingMessage(message: ConversationMessage) {
  return pendingMessageSequences.has(message.sequence);
}

function settlePendingVoiceMessages(list: ConversationMessage[]) {
  if (!pendingMessageSequences.size) return list;
  const delivered = new Map<string, ConversationMessage>();
  list.forEach((message) => {
    const fileName = message.attachments?.[0]?.fileName;
    if (!isPendingMessage(message) && fileName && isVoiceMessageFileName(fileName)) delivered.set(fileName, message);
  });
  return list.filter((message) => {
    if (!isPendingMessage(message)) return true;
    const pendingAttachment = message.attachments?.[0];
    const sent = pendingAttachment && delivered.get(pendingAttachment.fileName);
    const sentAttachment = sent?.attachments?.[0];
    if (!pendingAttachment || !sent || !sentAttachment) return true;
    // The sent message keeps the local recording and its waveform instead of downloading them again.
    const localUrl = messageAttachmentCache.urls.value[pendingAttachment.url];
    if (localUrl && !messageAttachmentCache.urls.value[sentAttachment.url]) {
      messageAttachmentCache.urls.value = { ...messageAttachmentCache.urls.value, [sentAttachment.url]: localUrl };
    }
    shareDecodedVoiceMessage(pendingAttachment.url, sentAttachment.url);
    pendingMessageSequences.delete(message.sequence);
    settledVoiceSequences.add(sent.sequence);
    return false;
  });
}

function appendMessage(message: ConversationMessage, { animate = true } = {}) {
  if (messages.value.some((item) => item.sequence === message.sequence)) return;
  if (animate) animatedMessageSequences.value = new Set([...animatedMessageSequences.value, message.sequence]);
  messages.value = settlePendingVoiceMessages([...messages.value, message]);
  updateConversationActivity(message);
}

function showPendingVoiceMessage(conversationId: string, file: File, replyTo: ConversationMessage | null) {
  const user = currentUser.value;
  if (!user) return null;
  pendingSequence += 1;
  const sequence = pendingSequence;
  const path = `pending-voice-message:${sequence}`;
  messageAttachmentCache.urls.value = { ...messageAttachmentCache.urls.value, [path]: URL.createObjectURL(file) };
  pendingMessageSequences.add(sequence);
  appendMessage({
    sequence,
    conversationId,
    senderId: user.id,
    senderName: user.name,
    senderNickname: user.nickname ?? undefined,
    content: '',
    createdAt: new Date().toISOString(),
    replyTo: replyTo
      ? {
          sequence: replyTo.sequence,
          senderId: replyTo.senderId,
          senderName: replyTo.senderName,
          senderNickname: replyTo.senderNickname ?? '',
          content: replyTo.content,
          attachmentFileName: replyTo.attachments?.[0]?.fileName ?? null,
          attachmentCount: replyTo.attachments?.length || null,
        }
      : null,
    reactions: [],
    attachments: [
      {
        id: path,
        fileName: file.name,
        contentType: file.type,
        byteSize: file.size,
        url: path,
        voice: recordedVoiceMessageDetails(file),
      },
    ],
  });
  return { sequence, path };
}

function removePendingMessage(pending: { sequence: number; path: string }) {
  pendingMessageSequences.delete(pending.sequence);
  messages.value = messages.value.filter((message) => message.sequence !== pending.sequence);
  const { [pending.path]: localUrl, ...urls } = messageAttachmentCache.urls.value;
  if (localUrl) URL.revokeObjectURL(localUrl);
  messageAttachmentCache.urls.value = urls;
}

function shouldAnimateMessage(message: ConversationMessage) {
  return animatedMessageSequences.value.has(message.sequence);
}

async function loadLatestMessages(conversationId: string) {
  const token = accessToken.value;
  if (!token) return;

  const request = ++messageRequest;
  isLoadingMessages.value = true;
  try {
    const response = await socialApi.listConversationMessages(token, conversationId, undefined, MESSAGE_PAGE_SIZE);
    if (request !== messageRequest || selectedConversation.value?.id !== conversationId) return;

    const previousMessages = messages.value;
    const wasNearBottom = chatPane.value?.isNearBottom() ?? true;
    const previousSequences = new Set(previousMessages.map((message) => message.sequence));
    const latestMessages = response.messages.slice().reverse();
    const newMessages = latestMessages.filter((message) => !previousSequences.has(message.sequence));
    const mergedMessages = new Map(previousMessages.map((message) => [message.sequence, message]));
    latestMessages.forEach((message) => mergedMessages.set(message.sequence, message));
    messages.value = settlePendingVoiceMessages(
      [...mergedMessages.values()].sort((left, right) => left.sequence - right.sequence),
    );
    if (!previousMessages.length) unreadStartSequence.value = response.firstUnreadSequence;
    if (previousMessages.length && newMessages.length) {
      animatedMessageSequences.value = new Set([
        ...animatedMessageSequences.value,
        ...newMessages.map((message) => message.sequence).filter((sequence) => !settledVoiceSequences.has(sequence)),
      ]);
    } else if (!previousMessages.length) {
      animatedMessageSequences.value = new Set();
    }
    nextMessageBefore.value = response.nextBefore;
    await nextTick();
    if (!previousMessages.length) chatPane.value?.scrollToBottom('auto');
    else if (newMessages.length && wasNearBottom) chatPane.value?.scrollToBottom('smooth');
  } catch (error) {
    console.error('[Dashboard] Failed to load messages:', error);
    if (request === messageRequest && selectedConversation.value?.id === conversationId) {
      feedbackError.value = 'Could not load messages. Try again.';
    }
  } finally {
    if (request === messageRequest) isLoadingMessages.value = false;
  }
}

async function loadOlderMessages() {
  const conversationId = selectedConversation.value?.id;
  const token = accessToken.value;
  const before = nextMessageBefore.value;
  const pane = chatPane.value;
  if (
    !conversationId ||
    !token ||
    before === null ||
    !pane ||
    isLoadingMessages.value ||
    isLoadingOlderMessages.value
  ) {
    return false;
  }

  const request = ++messageRequest;
  const scrollState = pane.getScrollState();
  isLoadingOlderMessages.value = true;
  try {
    const response = await socialApi.listConversationMessages(token, conversationId, before, MESSAGE_PAGE_SIZE);
    if (request !== messageRequest || selectedConversation.value?.id !== conversationId) return false;

    const existingSequences = new Set(messages.value.map((message) => message.sequence));
    const olderMessages = response.messages
      .slice()
      .reverse()
      .filter((message) => !existingSequences.has(message.sequence));
    messages.value = [...olderMessages, ...messages.value];
    nextMessageBefore.value = response.nextBefore;
    isLoadingOlderMessages.value = false;
    await nextTick();
    pane.restoreScroll(scrollState);
    return true;
  } catch (error) {
    console.error('[Dashboard] Failed to load older messages:', error);
    if (request === messageRequest && selectedConversation.value?.id === conversationId) {
      feedbackError.value = 'Could not load older messages. Try again.';
    }
    return false;
  } finally {
    if (request === messageRequest) isLoadingOlderMessages.value = false;
  }
}

function handleMessageScroll() {
  void loadOlderMessages();
}

async function loadUnreadMessage(sequence: number) {
  while (!messages.value.some((message) => message.sequence === sequence) && nextMessageBefore.value !== null) {
    if (!(await loadOlderMessages())) break;
  }
  if (messages.value.some((message) => message.sequence === sequence)) {
    await nextTick();
    chatPane.value?.scrollToMessage(sequence);
  }
}

async function sendMessage() {
  const conversationId = selectedConversation.value?.id;
  const token = accessToken.value;
  const content = messageContent.value.trim();
  const attachments = messageAttachments.value;
  if (
    !conversationId ||
    !token ||
    (!content && !attachments.length) ||
    isLoadingMessages.value ||
    isSendingMessage.value
  )
    return;

  clearFeedback();
  isSendingMessage.value = true;
  const replyTo = messageReplyTo.value;
  const isVoiceMessage = !content && attachments.length === 1 && isVoiceMessageFileName(attachments[0]!.name);
  const pending = isVoiceMessage ? showPendingVoiceMessage(conversationId, attachments[0]!, replyTo) : null;
  if (pending) {
    messageAttachments.value = [];
    messageReplyTo.value = null;
    await nextTick();
    chatPane.value?.scrollToBottom('smooth');
  }
  try {
    const replyToSequence = replyTo?.sequence;
    const message = attachments.length
      ? await socialApi.createConversationMessageWithAttachments(
          token,
          conversationId,
          content,
          attachments,
          replyToSequence,
          recordedVoiceMessageDetails,
        )
      : await socialApi.createConversationMessage(token, conversationId, content, replyToSequence);
    if (selectedConversation.value?.id !== conversationId) {
      if (pending) removePendingMessage(pending);
      return;
    }

    playHaptic('light');
    // A pending voice message already played its entrance, so its sent copy takes its place quietly.
    appendMessage(message, { animate: !pending });
    if (selectedConversation.value?.id === conversationId) addConversation(selectedConversation.value);
    if (pending) return;
    messageContent.value = '';
    messageAttachments.value = [];
    messageReplyTo.value = null;
    await nextTick();
    chatPane.value?.scrollToBottom('smooth');
  } catch (error) {
    console.error('[Dashboard] Failed to send message:', error);
    playHaptic('error');
    feedbackError.value = 'Could not send message. Try again.';
    // The recording goes back to the composer, where sending it again retries the upload.
    if (pending && selectedConversation.value?.id === conversationId) {
      removePendingMessage(pending);
      messageAttachments.value = attachments;
      messageReplyTo.value = replyTo;
    }
  } finally {
    isSendingMessage.value = false;
  }
}

// Reactions update optimistically; the server's summary replaces the guess, and a failure restores it.
async function toggleMessageReaction(message: ConversationMessage, emoji: string) {
  const token = accessToken.value;
  // A message that is still uploading has no server copy to react to yet.
  if (!token || isPendingMessage(message)) return;
  const conversationId = message.conversationId;
  const request = (reactionRequestByMessage.get(message.sequence) ?? 0) + 1;
  reactionRequestByMessage.set(message.sequence, request);
  const previous = message.reactions ?? [];
  playHaptic('selection');
  setMessageReactions(message.sequence, toggledReactions(previous, emoji));
  try {
    const reactions = await socialApi.toggleMessageReaction(token, conversationId, message.sequence, emoji);
    if (
      selectedConversation.value?.id === conversationId &&
      reactionRequestByMessage.get(message.sequence) === request
    ) {
      setMessageReactions(message.sequence, reactions);
    }
  } catch (error) {
    console.error('[Dashboard] Failed to update reaction:', error);
    if (
      selectedConversation.value?.id === conversationId &&
      reactionRequestByMessage.get(message.sequence) === request
    ) {
      setMessageReactions(message.sequence, previous);
    }
    toast({ title: 'Could not update the reaction.', variant: 'destructive' });
  }
}

function setMessageReactions(sequence: number, reactions: MessageReaction[]) {
  messages.value = messages.value.map((message) =>
    message.sequence === sequence ? { ...message, reactions } : message,
  );
}

function addConversation(conversation: Conversation) {
  conversations.value = upsertConversationByActivity(conversations.value, conversation, conversationActivity.value);
}

function excludeUnsentDirectDrafts(conversationData: Conversation[]) {
  return conversationData.filter((conversation) => conversation.kind !== 'direct' || conversation.messageCount > 0);
}

async function syncFriendAvatars(nextFriends: Friend[], token: string) {
  const request = ++friendAvatarRequest;
  loadingFriendAvatarIds.value = new Set(nextFriends.filter((friend) => !!friend.avatarUrl).map((friend) => friend.id));
  const entries = await Promise.all(
    nextFriends.map(async (friend) => {
      if (!friend.avatarUrl) return null;
      try {
        return [friend.id, await socialApi.loadAvatar(token, friend.avatarUrl)] as const;
      } catch (error) {
        console.error(`[Dashboard] Failed to load avatar for ${friend.id}:`, error);
        return null;
      }
    }),
  );
  if (!shouldApplyDashboardRequest(request, friendAvatarRequest, isUnmounted)) return;

  const loadedEntries = entries.filter((entry): entry is readonly [string, Blob] => entry !== null);
  const createdUrls: string[] = [];
  let installed = false;
  try {
    const nextAvatarUrls: Record<string, string> = {};
    for (const [id, avatar] of loadedEntries) {
      const objectUrl = URL.createObjectURL(avatar);
      createdUrls.push(objectUrl);
      nextAvatarUrls[id] = objectUrl;
    }
    if (!shouldApplyDashboardRequest(request, friendAvatarRequest, isUnmounted)) return;
    Object.values(friendAvatarUrls.value).forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
    friendAvatarUrls.value = nextAvatarUrls;
    installed = true;
  } finally {
    if (!installed) createdUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
    if (request === friendAvatarRequest && !isUnmounted) loadingFriendAvatarIds.value = new Set();
  }
}

function workspaceGroupAvatarSources(conversationData: Conversation[], invitationData = groupInvitations.value) {
  return [
    ...conversationData.filter((conversation) => conversation.kind === 'group'),
    ...invitationData.map((invitation) => ({ id: invitation.groupId, avatarUrl: invitation.groupAvatarUrl })),
  ];
}

async function syncGroupAvatars(nextGroups: Array<{ id: string; avatarUrl: string | null }>, token: string) {
  const request = ++groupAvatarRequest;
  const groups = Array.from(
    new Map(
      nextGroups
        .filter((group): group is { id: string; avatarUrl: string } => !!group.avatarUrl)
        .map((group) => [group.id, group]),
    ).values(),
  );
  loadingGroupAvatarIds.value = new Set(
    groups
      .filter((group) => groupAvatarSources[group.id] !== group.avatarUrl || !groupAvatarUrls.value[group.id])
      .map((group) => group.id),
  );
  const entries = await Promise.all(
    groups.map(async (group) => {
      if (groupAvatarSources[group.id] === group.avatarUrl && groupAvatarUrls.value[group.id]) {
        return { id: group.id, source: group.avatarUrl, objectUrl: groupAvatarUrls.value[group.id], avatar: null };
      }
      try {
        return {
          id: group.id,
          source: group.avatarUrl,
          objectUrl: null,
          avatar: await socialApi.loadAvatar(token, group.avatarUrl),
        };
      } catch (error) {
        console.error(`[Dashboard] Failed to load group avatar for ${group.id}:`, error);
        return null;
      }
    }),
  );
  if (!shouldApplyDashboardRequest(request, groupAvatarRequest, isUnmounted)) return;

  const loadedEntries = entries.filter((entry): entry is NonNullable<(typeof entries)[number]> => entry !== null);
  const createdUrls: string[] = [];
  let installed = false;
  try {
    const nextUrls: Record<string, string> = {};
    const nextSources: Record<string, string> = {};
    for (const entry of loadedEntries) {
      const objectUrl = entry.objectUrl ?? URL.createObjectURL(entry.avatar!);
      if (!entry.objectUrl) createdUrls.push(objectUrl);
      nextUrls[entry.id] = objectUrl;
      nextSources[entry.id] = entry.source;
    }
    if (!shouldApplyDashboardRequest(request, groupAvatarRequest, isUnmounted)) return;
    Object.entries(groupAvatarUrls.value).forEach(([id, objectUrl]) => {
      if (nextUrls[id] !== objectUrl) URL.revokeObjectURL(objectUrl);
    });
    groupAvatarUrls.value = nextUrls;
    groupAvatarSources = nextSources;
    installed = true;
  } finally {
    if (!installed) createdUrls.forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
    if (request === groupAvatarRequest && !isUnmounted) loadingGroupAvatarIds.value = new Set();
  }
}

async function syncSelectedGroupAvatar(info: GroupInfo) {
  const token = accessToken.value;
  const group = selectedConversation.value;
  if (!token || !group || group.kind !== 'group') return;
  group.avatarUrl = info.avatarUrl;
  await syncGroupAvatars(
    workspaceGroupAvatarSources(conversations.value.map((item) => (item.id === group.id ? group : item))),
    token,
  );
}

async function loadWorkspace() {
  const token = accessToken.value;
  if (!token) return;
  const friendRequest = ++friendRefreshRequest;
  const conversationRequest = ++conversationRefreshRequest;

  try {
    const [friendData, conversationData, requestData, invitationData] = await Promise.all([
      socialApi.listFriends(token),
      socialApi.listConversations(token),
      socialApi.listDirectRequests(token),
      loadGroupInvitations(token),
    ]);
    let applied = false;
    if (shouldApplyDashboardRequest(friendRequest, friendRefreshRequest, isUnmounted)) {
      friends.value = friendData.friends;
      void syncFriendAvatars(
        [...friendData.friends, ...friendData.incomingRequests.map((request) => request.user)],
        token,
      );
      incomingFriendRequests.value = friendData.incomingRequests;
      outgoingFriendRequests.value = friendData.outgoingRequests;
      hasLoadedFriends.value = true;
      applied = true;
    }
    if (shouldApplyDashboardRequest(conversationRequest, conversationRefreshRequest, isUnmounted)) {
      conversations.value = sortConversationsByActivity(
        excludeUnsentDirectDrafts(conversationData),
        conversationActivity.value,
      );
      void syncGroupAvatars(
        workspaceGroupAvatarSources(conversationData, invitationData ?? groupInvitations.value),
        token,
      );
      directRequests.value = requestData;
      if (invitationData) groupInvitations.value = invitationData;
      applied = true;
    }
    if (applied) clearFeedback();
  } catch (error) {
    if (
      !shouldApplyDashboardRequest(friendRequest, friendRefreshRequest, isUnmounted) &&
      !shouldApplyDashboardRequest(conversationRequest, conversationRefreshRequest, isUnmounted)
    )
      return;
    console.error('[Dashboard] Failed to load conversation workspace:', error);
    feedbackError.value = 'Could not load conversations. Try refreshing this page.';
  } finally {
    if (!isUnmounted) isLoading.value = false;
  }
}

async function refreshFriends() {
  const token = accessToken.value;
  if (!token) return;
  if (isRefreshingFriends.value) {
    friendRefreshPending = true;
    return;
  }

  const request = ++friendRefreshRequest;
  isRefreshingFriends.value = true;
  try {
    const friendData = await socialApi.listFriends(token);
    if (!shouldApplyDashboardRequest(request, friendRefreshRequest, isUnmounted)) return;
    friends.value = friendData.friends;
    void syncFriendAvatars(
      [...friendData.friends, ...friendData.incomingRequests.map((request) => request.user)],
      token,
    );
    incomingFriendRequests.value = friendData.incomingRequests;
    outgoingFriendRequests.value = friendData.outgoingRequests;
    hasLoadedFriends.value = true;
  } catch (error) {
    if (isUnmounted) return;
    console.error('[Dashboard] Failed to refresh friends:', error);
  } finally {
    if (shouldApplyDashboardRequest(request, friendRefreshRequest, isUnmounted)) {
      isRefreshingFriends.value = false;
      if (friendRefreshPending) {
        friendRefreshPending = false;
        void refreshFriends();
      }
    }
  }
}

async function refreshConversationWorkspace() {
  const token = accessToken.value;
  if (!token) return;
  if (conversationRefreshPromise) {
    conversationRefreshPending = true;
    return conversationRefreshPromise;
  }

  isRefreshingConversations.value = true;
  conversationRefreshPromise = (async () => {
    do {
      conversationRefreshPending = false;
      const request = ++conversationRefreshRequest;
      try {
        const [conversationData, requestData, invitationData] = await Promise.all([
          socialApi.listConversations(token),
          socialApi.listDirectRequests(token),
          loadGroupInvitations(token),
        ]);
        if (!shouldApplyDashboardRequest(request, conversationRefreshRequest, isUnmounted)) continue;
        const nextConversations = excludeUnsentDirectDrafts(conversationData);
        conversations.value = sortConversationsByActivity(nextConversations, conversationActivity.value);
        void syncGroupAvatars(
          workspaceGroupAvatarSources(conversationData, invitationData ?? groupInvitations.value),
          token,
        );
        directRequests.value = requestData;
        if (invitationData) groupInvitations.value = invitationData;

        if (selectedConversation.value) {
          const selectedId = selectedConversation.value.id;
          const refreshedConversation = conversationData.find((conversation) => conversation.id === selectedId);
          if (refreshedConversation) {
            Object.assign(selectedConversation.value, refreshedConversation);
            await loadLatestMessages(selectedId);
          } else {
            selectedConversation.value = null;
          }
        }
      } catch (error) {
        if (isUnmounted) return;
        console.error('[Dashboard] Failed to refresh conversations:', error);
      }
    } while (conversationRefreshPending);
  })().finally(() => {
    if (!isUnmounted) isRefreshingConversations.value = false;
    conversationRefreshPromise = null;
  });
  return conversationRefreshPromise;
}

function invalidateConversationRefresh() {
  conversationRefreshRequest += 1;
  if (conversationRefreshPromise) conversationRefreshPending = true;
}

function startDashboard() {
  if (hasStartedDashboard || !accessToken.value) return;
  hasStartedDashboard = true;
  void loadWorkspace();
  void chatSegments.load();
}

// Segments: one dialog names a new segment or renames one, and deleting one asks first.
const segmentDialog = reactive<{
  open: boolean;
  mode: 'create' | 'rename';
  segment: ChatSegment | null;
  conversation: Conversation | null;
  busy: boolean;
}>({ open: false, mode: 'create', segment: null, conversation: null, busy: false });
const segmentToDelete = ref<ChatSegment | null>(null);
const isDeletingSegment = ref(false);

function openCreateSegment(conversation?: Conversation) {
  Object.assign(segmentDialog, { open: true, mode: 'create', segment: null, conversation: conversation ?? null });
}

function openRenameSegment(segment: ChatSegment) {
  Object.assign(segmentDialog, { open: true, mode: 'rename', segment, conversation: null });
}

async function submitSegmentDialog(title: string) {
  segmentDialog.busy = true;
  try {
    const saved =
      segmentDialog.mode === 'rename' && segmentDialog.segment
        ? await chatSegments.rename(segmentDialog.segment.id, title)
        : await chatSegments.create(title, segmentDialog.conversation?.id);
    if (saved) {
      segmentDialog.open = false;
      if (segmentDialog.conversation)
        toast({ title: `Added ${conversationName(segmentDialog.conversation)} to ${title}.` });
    }
  } finally {
    segmentDialog.busy = false;
  }
}

async function confirmDeleteSegment() {
  const segment = segmentToDelete.value;
  if (!segment) return;
  isDeletingSegment.value = true;
  await chatSegments.remove(segment.id);
  isDeletingSegment.value = false;
  segmentToDelete.value = null;
}

function toggleConversationSegment(segment: ChatSegment, conversation: Conversation) {
  void chatSegments.toggleConversation(segment.id, conversation.id);
}

watch(
  [isCheckingSession, isAuthenticated, accessToken],
  ([checking, authenticated]) => {
    if (!checking && !authenticated) {
      void router.replace('/login');
      return;
    }
    if (authenticated) startDashboard();
  },
  { immediate: true },
);

// Notifications open a conversation with `/dashboard?conversation=<id>`.
async function openConversationFromRoute(conversationId: string) {
  let conversation = conversations.value.find((item) => item.id === conversationId);
  if (!conversation) {
    await refreshConversationWorkspace();
    conversation = conversations.value.find((item) => item.id === conversationId);
  }
  if (isUnmounted || route.query.conversation !== conversationId) return;
  const query = { ...route.query };
  delete query.conversation;
  void router.replace({ query });
  if (!conversation) return;
  sidebarSection.value = 'messages';
  selectConversation(conversation);
}

watch(
  [() => route.query.conversation, accessToken],
  ([conversationId, token]) => {
    if (typeof conversationId === 'string' && token) void openConversationFromRoute(conversationId);
  },
  { immediate: true },
);

watch(peopleSearchQuery, (query, _, onCleanup) => {
  const normalizedQuery = query.trim();
  const request = ++friendSearchRequest;

  if (normalizedQuery.replace(/\s/g, '').length < 2) {
    peopleSearchResults.value = [];
    isSearchingUsers.value = false;
    return;
  }

  const token = accessToken.value;
  if (!token) return;

  isSearchingUsers.value = true;
  peopleSearchTimer = window.setTimeout(async () => {
    try {
      const results = await socialApi.searchUsers(token, normalizedQuery);
      if (request === friendSearchRequest) peopleSearchResults.value = results;
    } catch (error) {
      console.error('[Dashboard] Failed to find users:', error);
      if (request === friendSearchRequest) {
        peopleSearchResults.value = [];
        feedbackError.value = 'Could not search registered accounts.';
      }
    } finally {
      if (request === friendSearchRequest) isSearchingUsers.value = false;
    }
  }, 500);
  onCleanup(() => {
    if (peopleSearchTimer) window.clearTimeout(peopleSearchTimer);
  });
});

// A new query starts a new search; earlier pages and late answers for the old query are dropped.
watch(groupSearchQuery, (query, _, onCleanup) => {
  const normalizedQuery = query.trim();
  const request = ++groupSearchRequest;
  groupSearchResults.value = [];
  groupSearchNextOffset.value = null;
  isLoadingMoreGroups.value = false;

  if (normalizedQuery.replace(/^#/, '').replace(/\s/g, '').length < 2) {
    isSearchingGroups.value = false;
    return;
  }

  const token = accessToken.value;
  if (!token) return;

  isSearchingGroups.value = true;
  groupSearchTimer = window.setTimeout(async () => {
    try {
      const page = await socialApi.searchGroups(token, normalizedQuery);
      if (request !== groupSearchRequest) return;
      groupSearchResults.value = page.results;
      groupSearchNextOffset.value = page.nextOffset;
    } catch (error) {
      console.error('[Dashboard] Failed to find groups:', error);
      if (request === groupSearchRequest) feedbackError.value = 'Could not search groups.';
    } finally {
      if (request === groupSearchRequest) isSearchingGroups.value = false;
    }
  }, 500);
  onCleanup(() => {
    if (groupSearchTimer) window.clearTimeout(groupSearchTimer);
  });
});

async function loadMoreGroupResults() {
  const token = accessToken.value;
  const offset = groupSearchNextOffset.value;
  if (!token || offset === null || isSearchingGroups.value || isLoadingMoreGroups.value) return;
  const request = groupSearchRequest;
  isLoadingMoreGroups.value = true;
  try {
    const page = await socialApi.searchGroups(token, groupSearchQuery.value.trim(), offset);
    if (request !== groupSearchRequest) return;
    groupSearchResults.value = [...groupSearchResults.value, ...page.results];
    groupSearchNextOffset.value = page.nextOffset;
  } catch (error) {
    console.error('[Dashboard] Failed to load more groups:', error);
    if (request !== groupSearchRequest) return;
    // Stop paging, so the still-visible end of the list does not retry in a loop.
    groupSearchNextOffset.value = null;
    feedbackError.value = 'Could not load more groups.';
  } finally {
    if (request === groupSearchRequest) isLoadingMoreGroups.value = false;
  }
}

// A group found by search opens its Group info with Join. A password group first asks only for its password; the
// server lists friends-only and friends-of-friends groups only to people their friendship rule lets join.
function openGroupSearchResult(result: GroupSearchResult) {
  if (result.accessPolicy === 'password') {
    groupPasswordTarget.value = result;
    searchGroupPassword.value = '';
    groupPasswordError.value = '';
    return;
  }
  groupInfoJoin.value = { groupId: result.id };
  openNonMemberGroupInfo(result.id);
}

function setGroupPasswordDialogOpen(open: boolean) {
  if (open || isCheckingGroupPassword.value) return;
  groupPasswordTarget.value = null;
  searchGroupPassword.value = '';
  groupPasswordError.value = '';
}

async function submitGroupPassword() {
  const token = accessToken.value;
  const target = groupPasswordTarget.value;
  const password = searchGroupPassword.value;
  if (!token || !target || !password || isCheckingGroupPassword.value) return;
  isCheckingGroupPassword.value = true;
  groupPasswordError.value = '';
  try {
    const info = await socialApi.unlockGroupInfo(token, target.id, password);
    if (groupPasswordTarget.value !== target) return;
    groupPasswordTarget.value = null;
    searchGroupPassword.value = '';
    // Joining sends the password again, so it stays only while this Group info is open.
    groupInfoJoin.value = { groupId: target.id, password };
    openNonMemberGroupInfo(target.id, info);
  } catch (error) {
    console.error('[Dashboard] Failed to check group password:', error);
    if (groupPasswordTarget.value === target) {
      groupPasswordError.value =
        error instanceof SocialApiError && error.status === 403
          ? 'That password is not right.'
          : 'Could not check the password. Try again.';
    }
  } finally {
    isCheckingGroupPassword.value = false;
  }
}

async function joinGroupFromInfo() {
  const token = accessToken.value;
  const target = groupInfoJoin.value;
  const info = groupInfo.value;
  if (!token || !target || info?.id !== target.groupId || isJoiningGroupFromInfo.value) return;
  isJoiningGroupFromInfo.value = true;
  try {
    const conversation = await socialApi.joinGroup(token, target.groupId, target.password);
    addConversation(conversation);
    groupSearchResults.value = groupSearchResults.value.filter(({ id }) => id !== target.groupId);
    setGroupProfileDialogOpen(false);
    selectConversation(conversation);
    feedbackMessage.value = 'Group joined.';
    void refreshConversationWorkspace();
  } catch (error) {
    console.error('[Dashboard] Failed to join group from its info:', error);
    feedbackError.value = error instanceof SocialApiError ? error.message : 'Could not join this group.';
  } finally {
    isJoiningGroupFromInfo.value = false;
  }
}

watch([feedbackError, feedbackMessage], ([error, message]) => {
  if (!error && !message) return;

  if (error) toast({ title: error, variant: 'destructive' });
  else toast({ title: message, variant: 'success' });
  clearFeedback();
});

watch(isDesktop, (desktop) => {
  if (desktop) isGroupProfileDialogOpen.value = false;
});

watch(sidebarSection, persistSidebarPanel);

// Navbar workspace tabs link to `/dashboard?panel=<section>`. The query is dropped once applied,
// so pressing the same tab again after switching sections still works.
watch(
  () => route.query.panel,
  (panel) => {
    const sidebar = sidebarForPanelQuery(panel);
    if (!sidebar) return;
    moveSidebarPanels(() => {
      if (sidebar.section) sidebarSection.value = sidebar.section;
      callsPanel.value = sidebar.calls;
    });
    const query = { ...route.query };
    delete query.panel;
    void router.replace({ query });
  },
  { immediate: true },
);
// The navbar highlights the workspace tab that matches the sidebar.
watch(
  activeSidebarSection,
  (panel) => window.dispatchEvent(new CustomEvent('openmeet:dashboard-panel-state', { detail: panel })),
  { immediate: true },
);

watch(selectedConversation, (conversation, previousConversation) => {
  if (conversation?.kind !== 'group') isGroupProfileDialogOpen.value = false;
  if (conversation?.id === previousConversation?.id) return;
  messageRequest += 1;
  messages.value = [];
  animatedMessageSequences.value = new Set();
  messageContent.value = '';
  messageAttachments.value = [];
  invalidateGifSearch();
  unreadStartSequence.value = null;
  nextMessageBefore.value = null;
  isLoadingMessages.value = false;
  isLoadingOlderMessages.value = false;

  if (conversation) {
    markConversationRead(conversation.id);
    void loadLatestMessages(conversation.id);
  }

  if (conversation?.kind === 'group') void loadGroupProfile(conversation);
  else {
    groupProfileRequest += 1;
    groupProfilePromise = null;
    groupInfo.value = null;
    groupMembers.value = [];
    groupMembersNextOffset.value = null;
    groupProfileError.value = '';
    isGroupProfileLoading.value = false;
  }
});

// Profiles open from group participant lists too, so the avatar may belong to a non-friend or to the current user.
const contactProfileAvatarUrls = computed<Record<string, string>>(() => {
  const profile = contactProfile.value;
  if (!profile) return {};
  const url =
    friendAvatarUrls.value[profile.id] ?? (profile.avatarUrl ? memberAvatarCache.urls.value[profile.avatarUrl] : '');
  return url ? { [profile.id]: url } : {};
});
const isContactProfileAvatarLoading = computed(() => {
  const profile = contactProfile.value;
  if (!profile) return false;
  return isFriendAvatarLoading(profile.id) || (!!profile.avatarUrl && memberAvatarCache.isLoading(profile.avatarUrl));
});

watch(contactProfile, (profile) => {
  if (profile?.avatarUrl && !friendAvatarUrls.value[profile.id]) void memberAvatarCache.ensure([profile.avatarUrl]);
});

watch(newPeopleSearchResults, (results) => {
  void memberAvatarCache.ensure(results.flatMap((result) => (result.avatarUrl ? [result.avatarUrl] : [])));
});

watch(groupSearchResults, (results) => {
  void memberAvatarCache.ensure(results.flatMap((result) => (result.avatarUrl ? [result.avatarUrl] : [])));
});

watch(groupMembers, (members) => {
  void memberAvatarCache.ensure(
    members.flatMap((member) => (member.avatarUrl && !friendAvatarUrls.value[member.id] ? [member.avatarUrl] : [])),
  );
});

function selectConversation(conversation: Conversation) {
  pendingDirectFriend.value = null;
  selectedConversation.value = conversation;
  markConversationRead(conversation.id);
  clearFeedback();
}

// Closing a profile also leaves its address. Resolves once the route has changed.
async function setContactProfileDialogOpen(open: boolean) {
  if (!open && isRemovingFriend.value) return;
  isContactProfileDialogOpen.value = open;
  if (!open) {
    closeContactProfile();
    await profileAddress.leave();
  }
}

function closeContactProfile() {
  isContactProfileDialogOpen.value = false;
  contactProfileRequest += 1;
  isContactRemoveConfirmationOpen.value = false;
}

function setContactRemoveConfirmationOpen(open: boolean) {
  if (!open && isRemovingFriend.value) return;
  isContactRemoveConfirmationOpen.value = open;
}

function setGroupProfileDialogOpen(open: boolean) {
  isGroupProfileDialogOpen.value = open;
  if (!open) groupInfoJoin.value = null;
}

// Management dialogs stack above Group info, so cancelling one returns to it. Group info closes only
// when the action removes the group (see handleGroupRemoved).
function openGroupManagement(action: 'add-members' | 'quit-group' | 'remove-group' | 'settings') {
  if (action === 'add-members') detailsPane.value?.openAddMembers();
  else if (action === 'quit-group') detailsPane.value?.openQuitGroup();
  else if (action === 'settings') detailsPane.value?.openSettings();
  else detailsPane.value?.openRemoveGroup();
}

function profileFallback(userId: string, name: string): ContactProfile {
  const member = groupMembers.value.find(({ id }) => id === userId);
  const friend = friendById.value.get(userId);
  const isFriend = !!friend;
  const hasIncomingRequest = incomingFriendRequests.value.some((request) => request.user.id === userId);
  return {
    id: userId,
    name,
    nickname: member?.nickname || friend?.nickname || '',
    email: '',
    avatarUrl: member?.avatarUrl ?? null,
    status: 'offline',
    statusMessage: '',
    createdAt: '',
    lastSeenAt: null,
    isOnline: false,
    relationship: userId === currentUser.value?.id ? 'owner' : isFriend ? 'friend' : 'none',
    friendship: isFriend ? 'friends' : hasIncomingRequest ? 'requestReceived' : 'none',
  };
}

// The user's own profile keeps the workspace address: `/account/<own nickname>` means account settings.
function showContactProfileAddress(profile: ContactProfile) {
  if (profile.relationship !== 'owner' && profile.id !== currentUser.value?.id) profileAddress.show(profile.nickname);
}

function openContactProfile(userId?: string, name?: string) {
  const token = accessToken.value;
  const friend = selectedFriend.value;
  const profileUserId = userId ?? friend?.id;
  const profileName = name ?? friend?.name;
  if (!token || !profileUserId || !profileName || isRemovingFriend.value || (pendingDirectFriend.value && !userId))
    return;

  const request = ++contactProfileRequest;
  isContactRemoveConfirmationOpen.value = false;
  isContactProfileDialogOpen.value = true;
  contactProfile.value = profileFallback(profileUserId, profileName);
  contactProfileError.value = '';
  isContactProfileLoading.value = true;
  showContactProfileAddress(contactProfile.value);

  void socialApi
    .getUserProfile(token, profileUserId)
    .then((profile) => {
      if (!shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) return;
      contactProfile.value = profile;
      showContactProfileAddress(profile);
    })
    .catch((error) => {
      console.error('[Dashboard] Failed to load contact profile:', error);
      if (shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) {
        contactProfileError.value = 'Live profile details are unavailable. Showing available member details.';
      }
    })
    .finally(() => {
      if (shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) {
        isContactProfileLoading.value = false;
      }
    });
}

function openSelectedContactProfile() {
  openContactProfile();
}

// A profile address names a person by nickname only, so the profile loads with no fallback details.
function openContactProfileByNickname(token: string, nickname: string) {
  const request = ++contactProfileRequest;
  isContactRemoveConfirmationOpen.value = false;
  isContactProfileDialogOpen.value = true;
  contactProfile.value = null;
  contactProfileError.value = '';
  isContactProfileLoading.value = true;

  void socialApi
    .getUserProfileByNickname(token, nickname)
    .then((profile) => {
      if (!shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) return;
      if (profile.relationship === 'owner') {
        void router.replace('/account/me');
        return;
      }
      contactProfile.value = profile;
    })
    .catch((error) => {
      if (!shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) return;
      if (error instanceof SocialApiError && error.status === 404) {
        contactProfileError.value = 'Profile not found';
        return;
      }
      console.error('[Dashboard] Failed to load profile by nickname:', error);
      contactProfileError.value = 'Could not load this profile. Try again.';
    })
    .finally(() => {
      if (shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) {
        isContactProfileLoading.value = false;
      }
    });
}

// Back from a profile address closes the profile.
watch(profileAddress.nickname, (nickname, previous) => {
  if (!nickname && previous) closeContactProfile();
});

watch(
  [profileAddress.nickname, accessToken, () => currentUser.value?.nickname],
  ([nickname, token, ownNickname]) => {
    if (!nickname || !token) return;
    if (ownNickname && profileAddress.isAt(ownNickname)) {
      void router.replace('/account/me');
      return;
    }
    const shown = contactProfile.value;
    if (isContactProfileDialogOpen.value && shown && profileAddress.isAt(shown.nickname)) return;
    openContactProfileByNickname(token, nickname);
  },
  { immediate: true },
);

function loadGroupProfile(conversation?: Conversation) {
  const token = accessToken.value;
  const group = conversation ?? selectedConversation.value;
  if (!token || !group || group.kind !== 'group') return;
  if (groupProfilePromise?.groupId === group.id) return groupProfilePromise.promise;

  const request = ++groupProfileRequest;
  // Refreshing the open group keeps its details on screen; clearing them would flash a spinner and
  // resize the Group info dialog.
  if (groupInfo.value?.id !== group.id) {
    groupInfo.value = null;
    groupMembers.value = [];
    groupMembersNextOffset.value = null;
    isGroupProfileLoading.value = true;
  }
  groupProfileError.value = '';

  const promise = Promise.all([socialApi.getGroupInfo(token, group.id), socialApi.listGroupMembers(token, group.id)])
    .then(([info, page]) => {
      if (!shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) return;
      groupInfo.value = info;
      groupMembers.value = page.members;
      groupMembersNextOffset.value = page.nextOffset;
      void syncSelectedGroupAvatar(info);
    })
    .catch((error) => {
      if (isUnmounted) return;
      console.error('[Dashboard] Failed to load group profile:', error);
      if (shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) {
        groupProfileError.value = 'Could not load group details. Try again.';
      }
    })
    .finally(() => {
      if (shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) {
        isGroupProfileLoading.value = false;
      }
      if (groupProfilePromise?.promise === promise) groupProfilePromise = null;
    });
  groupProfilePromise = { groupId: group.id, promise };
  return promise;
}

// Group info has to select its group to load it. Opened from the chats list, it closes back to what was shown
// before (the list, or another chat), not to the group's chat; its Chat and Call buttons still go to the group.
let groupInfoReturn: { groupId: string; conversation: Conversation | null; pendingFriend: Friend | null } | null = null;
watch(isGroupProfileDialogOpen, (open) => {
  const back = groupInfoReturn;
  if (open || !back) return;
  groupInfoReturn = null;
  if (selectedConversation.value?.id !== back.groupId) return;
  selectedConversation.value = back.conversation;
  pendingDirectFriend.value = back.pendingFriend;
});

function openGroupProfile(conversation?: Conversation) {
  const group = conversation ?? selectedConversation.value;
  if (!group || group.kind !== 'group') return;
  groupInfoReturn = null;
  if (selectedConversation.value?.id !== group.id) selectConversation(group);
  else if (!groupInfo.value && !isGroupProfileLoading.value) loadGroupProfile(group);
  isGroupProfileDialogOpen.value = true;
}

function openGroupInvitationInfo(invitation: GroupInvitation) {
  groupInfoJoin.value = null;
  openNonMemberGroupInfo(invitation.groupId);
}

// Group info for a group the user is not in, from an invitation or the Contacts groups search. `unlocked` is info a
// password check already returned, so it shows at once.
function openNonMemberGroupInfo(groupId: string, unlocked?: GroupInfo) {
  const token = accessToken.value;
  if (!token) return;

  const request = ++groupProfileRequest;
  groupInfoReturn = null;
  groupInfo.value = null;
  groupMembers.value = [];
  groupMembersNextOffset.value = null;
  groupProfileError.value = '';
  isGroupProfileLoading.value = true;
  isGroupProfileDialogOpen.value = true;
  void (unlocked ? Promise.resolve(unlocked) : socialApi.getGroupInfo(token, groupId))
    .then((info) => {
      if (!shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) return;
      groupInfo.value = info;
      void syncGroupAvatars(
        [...workspaceGroupAvatarSources(conversations.value), { id: info.id, avatarUrl: info.avatarUrl }],
        token,
      );
    })
    .catch((error) => {
      console.error('[Dashboard] Failed to load group info:', error);
      if (shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) {
        groupProfileError.value = 'Could not load group details. Try again.';
      }
    })
    .finally(() => {
      if (shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) {
        isGroupProfileLoading.value = false;
      }
    });
}

async function loadMoreGroupMembers() {
  const token = accessToken.value;
  const group = selectedConversation.value;
  const offset = groupMembersNextOffset.value;
  if (!token || group?.kind !== 'group' || offset === null || isLoadingMoreGroupMembers.value) return;

  const request = groupProfileRequest;
  isLoadingMoreGroupMembers.value = true;
  try {
    const page = await socialApi.listGroupMembers(token, group.id, offset);
    if (!shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted)) return;
    const knownIds = new Set(groupMembers.value.map(({ id }) => id));
    groupMembers.value = [...groupMembers.value, ...page.members.filter(({ id }) => !knownIds.has(id))];
    groupMembersNextOffset.value = page.nextOffset;
  } catch (error) {
    console.error('[Dashboard] Failed to load more group members:', error);
    toast({ title: 'Could not load more participants.', variant: 'destructive' });
  } finally {
    isLoadingMoreGroupMembers.value = false;
  }
}

const groupMentionLoads = new Map<string, { request: number; promise: Promise<void> }>();
function loadAllGroupMembers() {
  const token = accessToken.value;
  const group = selectedConversation.value;
  if (!token || group?.kind !== 'group' || groupMembersNextOffset.value === null) return;

  const request = groupProfileRequest;
  const groupId = group.id;
  if (groupMentionLoads.get(groupId)?.request === request) return;
  const load = (async () => {
    try {
      while (groupMembersNextOffset.value !== null) {
        const offset = groupMembersNextOffset.value;
        const page = await socialApi.listGroupMembers(token, groupId, offset);
        if (
          !shouldApplyDashboardRequest(request, groupProfileRequest, isUnmounted) ||
          selectedConversation.value?.id !== groupId
        )
          return;
        const knownIds = new Set(groupMembers.value.map(({ id }) => id));
        groupMembers.value = [...groupMembers.value, ...page.members.filter(({ id }) => !knownIds.has(id))];
        groupMembersNextOffset.value = page.nextOffset;
      }
    } catch (error) {
      console.error('[Dashboard] Failed to load group members for mentions:', error);
      if (selectedConversation.value?.id === groupId) {
        toast({ title: 'Could not load all group members for mentions.', variant: 'destructive' });
      }
    } finally {
      if (groupMentionLoads.get(groupId)?.request === request) groupMentionLoads.delete(groupId);
    }
  })();
  groupMentionLoads.set(groupId, { request, promise: load });
}

async function refreshSelectedGroup() {
  const group = selectedConversation.value;
  if (!group || group.kind !== 'group') return;
  await refreshConversationWorkspace();
  if (selectedConversation.value?.id === group.id) await loadGroupProfile(selectedConversation.value);
}

function handleGroupRemoved(groupId: string) {
  isGroupProfileDialogOpen.value = false;
  removeConversationFromWorkspace(groupId);
  void refreshConversationWorkspace();
}

function contextMenuKey(id: string) {
  return `${id}-${contextMenuResets.value[id] ?? 0}`;
}

function activateContextMenu(id: string) {
  const previousId = activeContextMenuId.value;
  activeContextMenuId.value = id;
  if (previousId && previousId !== id) {
    contextMenuResets.value = {
      ...contextMenuResets.value,
      [previousId]: (contextMenuResets.value[previousId] ?? 0) + 1,
    };
  }
}

function handleContextMenuOpen(id: string, open: boolean) {
  if (open) {
    activateContextMenu(id);
  } else if (activeContextMenuId.value === id) {
    activeContextMenuId.value = null;
  }
}

// Section switches the user makes tick once; programmatic switches stay silent.
function moveSidebarPanels(move: () => void) {
  const before = `${sidebarSection.value}/${callsPanel.value}`;
  move();
  if (`${sidebarSection.value}/${callsPanel.value}` !== before) playHaptic('selection');
}

function isExistingFriend(result: UserSearchResult) {
  return friendById.value.has(result.id);
}

function handleSocialNotifications(event: Event) {
  const notifications = (event as CustomEvent<{ kind: string }[]>).detail;
  if (
    notifications.some((notification) => notification.kind === 'friendRequest' || notification.kind === 'friendRemoved')
  ) {
    void refreshFriends();
  }
  if (notifications.some((notification) => notification.kind === 'groupInvitation')) {
    void refreshConversationWorkspace();
  }
}

function handleFriendsUpdated() {
  void refreshFriends();
}

async function handleConversationsUpdated() {
  await refreshConversationWorkspace();
  if (selectedConversation.value?.kind === 'group') await loadGroupProfile(selectedConversation.value);
}

function handleCallsUpdated() {
  void refreshBadges();
  // Live call rings follow who is in each call, which the calls event announces.
  void refreshConversationWorkspace();
  if (callsPanel.value !== 'collapsed') void callHistory.load({ quiet: true });
}

onMounted(() => {
  window.addEventListener('openmeet:notifications-received', handleSocialNotifications);
  window.addEventListener('openmeet:social-friends-updated', handleFriendsUpdated);
  window.addEventListener('openmeet:social-conversations-updated', handleConversationsUpdated);
  window.addEventListener('openmeet:social-calls-updated', handleCallsUpdated);
});

onBeforeUnmount(() => {
  isUnmounted = true;
  window.dispatchEvent(new CustomEvent<boolean>('openmeet:dashboard-chat-state', { detail: false }));
  window.dispatchEvent(new CustomEvent('openmeet:dashboard-panel-state', { detail: null }));
  window.dispatchEvent(new CustomEvent<string | null>('openmeet:active-conversation', { detail: null }));
  friendSearchRequest += 1;
  window.clearTimeout(peopleSearchTimer);
  groupSearchRequest += 1;
  window.clearTimeout(groupSearchTimer);
  friendAvatarRequest += 1;
  groupAvatarRequest += 1;
  contactProfileRequest += 1;
  groupProfileRequest += 1;
  callLaunchRequest += 1;
  Object.values(friendAvatarUrls.value).forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
  Object.values(groupAvatarUrls.value).forEach((objectUrl) => URL.revokeObjectURL(objectUrl));
  window.removeEventListener('openmeet:notifications-received', handleSocialNotifications);
  window.removeEventListener('openmeet:social-friends-updated', handleFriendsUpdated);
  window.removeEventListener('openmeet:social-conversations-updated', handleConversationsUpdated);
  window.removeEventListener('openmeet:social-calls-updated', handleCallsUpdated);
});

function openConversationDetails(conversation: Conversation) {
  if (conversation.kind === 'group') {
    const shown = { conversation: selectedConversation.value, pendingFriend: pendingDirectFriend.value };
    openGroupProfile(conversation);
    if (shown.conversation?.id !== conversation.id) groupInfoReturn = { groupId: conversation.id, ...shown };
    return;
  }

  const friend = friendById.value.get(conversation.otherUserId ?? '');
  if (!friend) {
    feedbackError.value = 'Profile details are unavailable for this conversation.';
    return;
  }
  openContactProfile(friend.id, friend.name);
}

async function openConversationManagement(conversation: Conversation, action: 'add-members' | 'remove-group') {
  if (conversation.kind !== 'group') return;
  selectConversation(conversation);
  await nextTick();
  await loadGroupProfile(conversation);
  if (selectedConversation.value?.id !== conversation.id) return;
  openGroupManagement(action);
}

function removeConversationFromWorkspace(conversationId: string) {
  invalidateConversationRefresh();
  groupAvatarRequest += 1;
  conversations.value = conversations.value.filter((conversation) => conversation.id !== conversationId);
  const activity = { ...conversationActivity.value };
  delete activity[conversationId];
  conversationActivity.value = activity;
  if (selectedConversation.value?.id === conversationId) selectedConversation.value = null;
  if (groupAvatarUrls.value[conversationId]) {
    URL.revokeObjectURL(groupAvatarUrls.value[conversationId]);
    const nextUrls = { ...groupAvatarUrls.value };
    delete nextUrls[conversationId];
    groupAvatarUrls.value = nextUrls;
    delete groupAvatarSources[conversationId];
  }
}

async function hideDirectConversation(conversation: Conversation) {
  const token = accessToken.value;
  if (!token || conversation.kind !== 'direct' || isDeletingConversation.value) return;

  clearFeedback();
  isDeletingConversation.value = conversation.id;
  try {
    await socialApi.hideDirectConversation(token, conversation.id);
    removeConversationFromWorkspace(conversation.id);
    feedbackMessage.value = 'Conversation removed from your messages.';
  } catch (error) {
    console.error('[Dashboard] Failed to hide direct conversation:', error);
    feedbackError.value = 'Could not remove this conversation.';
  } finally {
    isDeletingConversation.value = null;
  }
}

async function leaveGroup(conversation: Conversation) {
  const token = accessToken.value;
  if (!token || conversation.kind !== 'group' || isLeavingGroup.value) return;
  if (conversation.role === 'creator') {
    feedbackError.value = 'Transfer group ownership before leaving.';
    return;
  }

  const mutationToken = beginGroupMutation(conversation.id);
  if (!mutationToken) return;
  clearFeedback();
  isLeavingGroup.value = conversation.id;
  try {
    await socialApi.leaveGroup(token, conversation.id);
    removeConversationFromWorkspace(conversation.id);
    feedbackMessage.value = `You left ${conversationName(conversation)}.`;
  } catch (error) {
    console.error('[Dashboard] Failed to leave group:', error);
    feedbackError.value = error instanceof SocialApiError ? error.message : 'Could not leave this group.';
  } finally {
    isLeavingGroup.value = null;
    endGroupMutation(conversation.id, mutationToken);
  }
}

async function openFriendConversation(friend: Friend): Promise<Conversation | null> {
  const token = accessToken.value;
  if (!token || isOpeningDirect.value) return null;

  clearFeedback();
  isOpeningDirect.value = friend.id;
  try {
    const result = await socialApi.openDirectConversation(token, friend.id);
    if (result.state === 'available' && result.conversation) {
      selectedConversation.value = result.conversation;
      pendingDirectFriend.value = null;
      return result.conversation;
    } else if (result.state === 'pending') {
      selectedConversation.value = null;
      pendingDirectFriend.value = friend;
      feedbackMessage.value = `Direct-message request sent to ${friend.name}.`;
    } else {
      selectedConversation.value = null;
      pendingDirectFriend.value = friend;
      feedbackMessage.value = `Direct-message request for ${friend.name} was declined.`;
    }
  } catch (error) {
    console.error('[Dashboard] Failed to open direct conversation:', error);
    feedbackError.value = 'Could not open this direct conversation.';
  } finally {
    isOpeningDirect.value = null;
  }
  return null;
}

async function addFriend(result: UserSearchResult) {
  const token = accessToken.value;
  if (!token || isAddingFriend.value) return;

  clearFeedback();
  isAddingFriend.value = true;
  try {
    await socialApi.addFriendById(token, result.id);
    isPeopleSearchOpen.value = false;
    peopleSearchQuery.value = '';
    peopleSearchResults.value = [];
    feedbackMessage.value = 'Friend request sent.';
  } catch (error) {
    console.error('[Dashboard] Failed to send friend request:', error);
    feedbackError.value = error instanceof SocialApiError ? error.message : 'Could not send friend request.';
  } finally {
    isAddingFriend.value = false;
  }
}

async function respondToFriendRequest(request: FriendRequest, accept: boolean) {
  const token = accessToken.value;
  if (!token || isRespondingToFriendRequest.value) return;

  clearFeedback();
  isRespondingToFriendRequest.value = request.id;
  try {
    if (accept) {
      await socialApi.acceptFriend(token, request.id);
      feedbackMessage.value = `${request.user.name} is now a friend.`;
    } else {
      await socialApi.declineFriend(token, request.id);
      feedbackMessage.value = 'Friend request declined.';
    }
    // An open profile stays open: its friend button follows the refreshed list.
    await refreshFriends();
  } catch (error) {
    console.error('[Dashboard] Failed to respond to friend request:', error);
    feedbackError.value = 'Could not update friend request.';
  } finally {
    isRespondingToFriendRequest.value = null;
  }
}

async function removeFriend(friend: Friend) {
  const token = accessToken.value;
  if (!token || !friend.friendshipId || isRemovingFriend.value) return false;

  clearFeedback();
  isRemovingFriend.value = friend.id;
  try {
    await socialApi.removeFriend(token, friend.friendshipId);
    if (isUnmounted) return false;
    friends.value = friends.value.filter((item) => item.id !== friend.id);
    feedbackMessage.value = `${friend.name} was removed from your friends.`;
    return true;
  } catch (error) {
    if (isUnmounted) return false;
    console.error('[Dashboard] Failed to remove friend:', error);
    feedbackError.value = 'Could not remove friend.';
    return false;
  } finally {
    if (!isUnmounted) isRemovingFriend.value = null;
  }
}

async function confirmRemoveFriend() {
  const friend = friendToRemove.value;
  if (!friend) return;
  await removeFriend(friend);
  if (friendToRemove.value?.id === friend.id) friendToRemove.value = null;
}

async function removeProfileFriend() {
  const friend = contactProfileFriend.value;
  const profileId = contactProfile.value?.id;
  if (!friend || !profileId) return;
  const removed = await removeFriend(friend);
  if (!removed || contactProfile.value?.id !== profileId) return;
  isContactRemoveConfirmationOpen.value = false;
  void setContactProfileDialogOpen(false);
  await refreshFriends();
}

// Invitations are secondary to the conversation list, so a failure here must not block it.
function loadGroupInvitations(token: string) {
  return socialApi.listGroupInvitations(token).catch((error) => {
    console.error('[Dashboard] Failed to load group invitations:', error);
    return null;
  });
}

function handleGroupInvitationAccepted(invitationId: string, conversation: Conversation) {
  groupInvitations.value = groupInvitations.value.filter((invitation) => invitation.id !== invitationId);
  activeGroupInvitation.value = null;
  addConversation(conversation);
  selectConversation(conversation);
  toast({ title: `You joined ${conversation.title ?? 'the group'}.`, variant: 'success' });
}

async function declineGroupInvitation(invitation: GroupInvitation) {
  const token = accessToken.value;
  if (!token) return;
  try {
    await socialApi.declineGroupInvitation(token, invitation.id);
    groupInvitations.value = groupInvitations.value.filter((item) => item.id !== invitation.id);
  } catch (error) {
    console.error('[Dashboard] Failed to decline group invitation:', error);
    toast({ title: 'Could not decline the invitation.', variant: 'destructive' });
  }
}

// Opening a section's search also expands that section, so results are visible right away.
function setConversationSearchOpen(open: boolean) {
  isConversationSearchOpen.value = open;
  if (open) sidebarSection.value = 'messages';
}

function setPeopleSearchOpen(open: boolean) {
  isPeopleSearchOpen.value = open;
  if (open) sidebarSection.value = 'friends';
}

async function respondToDirectRequest(request: DirectMessageRequest, accept: boolean) {
  const token = accessToken.value;
  if (!token) return;

  clearFeedback();
  try {
    const result = await socialApi.respondToDirectRequest(token, request.id, accept);
    directRequests.value = directRequests.value.filter((item) => item.id !== request.id);
    if (accept && result.conversation) {
      addConversation(result.conversation);
      selectedConversation.value = result.conversation;
      feedbackMessage.value = 'Direct-message request accepted.';
    }
  } catch (error) {
    console.error('[Dashboard] Failed to respond to direct-message request:', error);
    feedbackError.value = 'Could not update direct-message request.';
  }
}

async function createGroup() {
  const token = accessToken.value;
  const title = groupTitle.value.trim();
  if (!token || !title || isCreatingGroup.value) return;
  if (groupPolicy.value === 'password' && !groupPassword.value) {
    feedbackError.value = 'Enter a password for this group.';
    return;
  }

  clearFeedback();
  isCreatingGroup.value = true;
  try {
    const conversation = await socialApi.createGroup(token, {
      title,
      accessPolicy: groupPolicy.value,
      ...(groupPolicy.value === 'password' ? { password: groupPassword.value } : {}),
      memberIds: groupMemberIds.value,
    });
    if (isUnmounted) return;
    addConversation(conversation);
    selectedConversation.value = conversation;
    pendingDirectFriend.value = null;
    setCreateGroupDialogOpen(false, true);
  } catch (error) {
    console.error('[Dashboard] Failed to create group:', error);
    feedbackError.value = error instanceof SocialApiError ? error.message : 'Could not create group.';
  } finally {
    if (!isUnmounted) isCreatingGroup.value = false;
  }
}

function resetCreateGroup() {
  groupTitle.value = '';
  groupPolicy.value = 'open';
  groupPassword.value = '';
  groupMemberSearch.value = '';
  groupMemberIds.value = [];
}

function setCreateGroupDialogOpen(open: boolean, force = false) {
  if (!open && isCreatingGroup.value && !force) return;
  isGroupDialogOpen.value = open;
  if (!open) resetCreateGroup();
}

function toggleCreateGroupMember(friendId: string) {
  groupMemberIds.value = groupMemberIds.value.includes(friendId)
    ? groupMemberIds.value.filter((id) => id !== friendId)
    : [...groupMemberIds.value, friendId];
}

function resetJoinGroup() {
  joinGroupPreviewRequest += 1;
  joinGroupCode.value = '';
  joinGroupPassword.value = '';
  joinGroupPreview.value = null;
  joinGroupError.value = '';
  isPreviewingGroup.value = false;
}

function invalidateJoinGroupPreview() {
  joinGroupPreviewRequest += 1;
  joinGroupPreview.value = null;
  joinGroupPassword.value = '';
  joinGroupError.value = '';
  isPreviewingGroup.value = false;
}

function setJoinGroupDialogOpen(open: boolean) {
  if (!open && isJoiningGroup.value) return;
  isJoinGroupDialogOpen.value = open;
  if (!open) resetJoinGroup();
}

async function previewGroupByCode() {
  const token = accessToken.value;
  const code = joinGroupCode.value.trim();
  if (!token || !code) return;
  const request = ++joinGroupPreviewRequest;
  isPreviewingGroup.value = true;
  joinGroupError.value = '';
  joinGroupPreview.value = null;
  joinGroupPassword.value = '';
  try {
    const preview = await socialApi.getGroupInfoByCode(token, code);
    if (request === joinGroupPreviewRequest) joinGroupPreview.value = preview;
  } catch (error) {
    console.error('[Dashboard] Failed to preview group:', error);
    if (request === joinGroupPreviewRequest) {
      joinGroupError.value = error instanceof SocialApiError ? error.message : 'Could not find a group with that code.';
    }
  } finally {
    if (request === joinGroupPreviewRequest) isPreviewingGroup.value = false;
  }
}

async function joinGroupByCode() {
  const token = accessToken.value;
  const preview = joinGroupPreview.value;
  const code = joinGroupCode.value.trim();
  if (!token || !preview || !code || isJoiningGroup.value) return;
  if (preview.accessPolicy === 'password' && !joinGroupPassword.value) {
    joinGroupError.value = "Enter this group's password.";
    return;
  }

  isJoiningGroup.value = true;
  joinGroupError.value = '';
  try {
    let conversation = conversations.value.find((item) => item.id === preview.id);
    if (!preview.isMember || !conversation) {
      conversation = await socialApi.joinGroupByCode(
        token,
        code,
        preview.accessPolicy === 'password' ? joinGroupPassword.value : undefined,
      );
      addConversation(conversation);
    }
    selectConversation(conversation);
    isJoinGroupDialogOpen.value = false;
    resetJoinGroup();
    feedbackMessage.value = preview.isMember ? 'Group opened.' : 'Group joined.';
    void refreshConversationWorkspace();
  } catch (error) {
    console.error('[Dashboard] Failed to join group:', error);
    joinGroupError.value = error instanceof SocialApiError ? error.message : 'Could not join this group.';
  } finally {
    isJoiningGroup.value = false;
  }
}

async function startSelectedConversationCall() {
  const conversation = selectedConversation.value;
  if (!conversation || pendingDirectFriend.value) return;
  await startConversationCall(conversation);
}

async function startContactProfileCall() {
  const friend = contactProfileFriend.value;
  if (!friend) return;
  // Leave the profile address before the call screen opens, so the two navigations do not race.
  await setContactProfileDialogOpen(false);
  if (isUnmounted) return;
  await startFriendCall(friend);
}

// Profile info's Chat opens the direct chat with the person, in place of the profile.
function openContactProfileChat() {
  const friend = contactProfileFriend.value;
  if (!friend) return;
  void setContactProfileDialogOpen(false);
  void openFriendConversation(friend);
}

// Group info's Chat and Call act on the group's own conversation and close Group info.
function groupInfoConversation() {
  const id = groupInfo.value?.id;
  if (!id) return null;
  return (
    conversations.value.find((conversation) => conversation.id === id) ??
    (selectedConversation.value?.id === id ? selectedConversation.value : null)
  );
}

function openGroupInfoChat() {
  const conversation = groupInfoConversation();
  if (!conversation) return;
  groupInfoReturn = null;
  setGroupProfileDialogOpen(false);
  selectConversation(conversation);
}

async function startGroupInfoCall() {
  const conversation = groupInfoConversation();
  if (!conversation || isCallLaunchActive.value) return;
  groupInfoReturn = null;
  setGroupProfileDialogOpen(false);
  await startConversationCall(conversation);
}

async function startFriendCall(friend: Friend) {
  if (isCallLaunchActive.value) return;
  const conversation = await openFriendConversation(friend);
  if (!conversation) return;
  await startConversationCall(conversation);
}

// Swipe actions: read state updates optimistically and rolls back if the server rejects it.
async function toggleConversationRead(conversation: Conversation) {
  const token = accessToken.value;
  if (!token) return;
  const wasUnread = unreadCount(conversation) > 0 || conversation.markedUnread;
  const previous = conversations.value.find(({ id }) => id === conversation.id);
  const previousActivity = conversationActivity.value[conversation.id];
  if (wasUnread) markConversationRead(conversation.id);
  else setConversationMarkedUnread(conversation.id, true);
  try {
    if (wasUnread) await socialApi.markConversationRead(token, conversation.id);
    else await socialApi.markConversationUnread(token, conversation.id);
  } catch (error) {
    console.error('[Dashboard] Failed to update read state:', error);
    if (previous) conversations.value = conversations.value.map((item) => (item.id === previous.id ? previous : item));
    if (previousActivity)
      conversationActivity.value = { ...conversationActivity.value, [conversation.id]: previousActivity };
    toast({ title: 'Could not update read state.', variant: 'destructive' });
  }
}

// The pin moves the chat at once and rolls back if the server rejects it, for example at the pin limit.
async function toggleConversationPin(conversation: Conversation) {
  const token = accessToken.value;
  if (!token) return;
  const pin = !conversation.pinnedAt;
  const previous = conversations.value.find(({ id }) => id === conversation.id);
  setConversationPinnedAt(conversation.id, pin ? new Date().toISOString() : null);
  try {
    if (pin) await socialApi.pinConversation(token, conversation.id);
    else await socialApi.unpinConversation(token, conversation.id);
  } catch (error) {
    console.error('[Dashboard] Failed to update pin:', error);
    if (previous) setConversationPinnedAt(previous.id, previous.pinnedAt);
    toast({
      title: error instanceof SocialApiError && error.status === 409 ? error.message : 'Could not update pin.',
      variant: 'destructive',
    });
  }
}

function setConversationPinnedAt(conversationId: string, pinnedAt: string | null) {
  conversations.value = sortConversationsByActivity(
    conversations.value.map((conversation) =>
      conversation.id === conversationId ? { ...conversation, pinnedAt } : conversation,
    ),
    conversationActivity.value,
  );
}

function setConversationMarkedUnread(conversationId: string, markedUnread: boolean) {
  conversations.value = conversations.value.map((conversation) =>
    conversation.id === conversationId ? { ...conversation, markedUnread } : conversation,
  );
}

// Participants may not be friends yet; opening a chat with them sends a message request.
function openMemberChat(member: GroupMember) {
  const friend = friends.value.find(({ id }) => id === member.id) ?? {
    id: member.id,
    name: member.name,
    nickname: member.nickname,
    email: '',
    avatarUrl: member.avatarUrl,
    isOnline: false,
  };
  void openFriendConversation(friend);
}

async function changeMemberFriendship(member: GroupMember, change: 'add' | 'remove') {
  const token = accessToken.value;
  if (!token) return false;
  if (change === 'remove') {
    const friend = friends.value.find(({ id }) => id === member.id);
    if (!friend) return false;
    const removed = await removeFriend(friend);
    if (!removed) toast({ title: `Could not remove ${member.name} from your friends.`, variant: 'destructive' });
    return removed;
  }
  try {
    await socialApi.addFriendById(token, member.id);
    toast({ title: `Friend request sent to ${member.name}.`, variant: 'success' });
    return true;
  } catch (error) {
    console.error('[Dashboard] Failed to send friend request:', error);
    toast({
      title: 'Could not send friend request.',
      description: error instanceof SocialApiError ? error.message : undefined,
      variant: 'destructive',
    });
    return false;
  }
}

async function addProfileFriend() {
  const token = accessToken.value;
  const profile = contactProfile.value;
  if (!token || !profile || isUpdatingProfileFriendRequest.value) return;
  isUpdatingProfileFriendRequest.value = true;
  try {
    await socialApi.addFriendById(token, profile.id);
    toast({ title: `Friend request sent to ${profile.name}.`, variant: 'success' });
  } catch (error) {
    console.error('[Dashboard] Failed to send friend request:', error);
    toast({
      title: 'Could not send friend request.',
      description: error instanceof SocialApiError ? error.message : undefined,
      variant: 'destructive',
    });
  } finally {
    // A conflict means the friendship changed elsewhere, so the refreshed list corrects the button either way.
    await refreshFriends();
    isUpdatingProfileFriendRequest.value = false;
  }
}

async function cancelProfileFriendRequest() {
  const token = accessToken.value;
  const profileId = contactProfile.value?.id;
  const request = outgoingFriendRequests.value.find((item) => item.userId === profileId);
  if (!token || !request || isUpdatingProfileFriendRequest.value) return;
  isUpdatingProfileFriendRequest.value = true;
  try {
    await socialApi.cancelFriendRequest(token, request.id);
  } catch (error) {
    console.error('[Dashboard] Failed to cancel friend request:', error);
    toast({ title: 'Could not cancel the friend request.', variant: 'destructive' });
  } finally {
    await refreshFriends();
    isUpdatingProfileFriendRequest.value = false;
  }
}

// A friendship change reveals or hides the details only friends see, so the open profile reloads quietly.
watch(
  [() => contactProfile.value?.id, contactProfileFriendship],
  ([profileId, friendship], [previousId, previousFriendship]) => {
    const profile = contactProfile.value;
    if (
      !profile ||
      profileId !== previousId ||
      friendship === previousFriendship ||
      friendship === profile.friendship ||
      isContactProfileLoading.value
    )
      return;
    void reloadContactProfile(profile.id);
  },
);

async function reloadContactProfile(profileId: string) {
  const token = accessToken.value;
  if (!token) return;
  const request = ++contactProfileRequest;
  try {
    const profile = await socialApi.getUserProfile(token, profileId);
    if (shouldApplyDashboardRequest(request, contactProfileRequest, isUnmounted)) contactProfile.value = profile;
  } catch (error) {
    console.error('[Dashboard] Failed to reload contact profile:', error);
  }
}

async function startMemberCall(member: GroupMember) {
  const token = accessToken.value;
  const friend = friends.value.find((item) => item.id === member.id);
  if (!token || !friend || isCallLaunchActive.value || member.id === currentUser.value?.id) return;

  clearFeedback();
  isOpeningDirect.value = member.id;
  try {
    const result = await socialApi.openDirectConversation(token, friend.id);
    if (result.state !== 'available' || !result.conversation) {
      feedbackError.value = `A direct conversation with ${member.name} is required before calling.`;
      return;
    }
    await startConversationCall(result.conversation);
  } catch (error) {
    console.error('[Dashboard] Failed to start member call:', error);
    feedbackError.value = 'Could not start call.';
  } finally {
    isOpeningDirect.value = null;
  }
}

// Calls: history docked under the friends list, and calls ringing for the user.
const callHistory = useCallHistory(accessToken);
const incomingCalls = useIncomingCalls();
const callsNow = useNow({ interval: 30_000 });
const callDetailsMeeting = ref<MeetingSession | null>(null);
const isCallDetailsOpen = ref(false);
const callingMeetingId = ref<string | null>(null);

function openCallDetails(meeting: MeetingSession) {
  callDetailsMeeting.value = meeting;
  isCallDetailsOpen.value = true;
}

function openCallParticipantProfile(person: MeetingPerson) {
  if (!person.userId) return;
  isCallDetailsOpen.value = false;
  openContactProfile(person.userId, person.name);
}

function joinLiveCall(meeting: MeetingSession) {
  isCallDetailsOpen.value = false;
  void router.push(
    meeting.callSessionId && meeting.conversationId
      ? { path: `/room/${meeting.callSessionId}`, query: { conversation: meeting.conversationId } }
      : { path: `/room/${meeting.roomId}` },
  );
}

// Calls the registered people of a past call again: through its conversation when it had one, a direct call
// for a single friend, or a new hosted meeting that invites everyone else.
async function callAgain(meeting: MeetingSession) {
  const token = accessToken.value;
  if (!token || callingMeetingId.value || isCallLaunchActive.value) return;
  callingMeetingId.value = meeting.id;
  try {
    // History rows name only a few people; the detail lists everyone who joined.
    const full = meeting.participants.some((person) => person.isYou)
      ? meeting
      : await socialApi.getMeetingSession(token, meeting.id);
    const conversation = full.conversationId
      ? conversations.value.find(({ id }) => id === full.conversationId)
      : undefined;
    if (conversation) {
      await startConversationCall(conversation);
      return;
    }
    const targets = callAgainTargets(full);
    if (!targets.length) {
      toast({ title: 'No one to call.', description: 'Only guests joined this call.', variant: 'destructive' });
      return;
    }
    const friend = targets.length === 1 ? friendById.value.get(targets[0]!.userId) : undefined;
    if (friend) {
      await startFriendCall(friend);
      return;
    }
    const room = await socialApi.createMeetingRoom(token, { accessPolicy: 'open' });
    const invitations = await Promise.allSettled(
      targets.map((target) => socialApi.inviteToMeetingRoom(token, room.roomId, target.userId)),
    );
    const failed = invitations.filter((result) => result.status === 'rejected').length;
    if (failed) {
      toast({
        title:
          failed === targets.length ? 'Could not invite anyone.' : `Could not invite ${failed} of ${targets.length}.`,
        description: 'Share the meeting link from the call instead.',
        variant: 'destructive',
      });
    }
    await router.push({ name: 'meeting', params: { id: room.roomId } });
  } catch (error) {
    console.error('[Dashboard] Failed to call again:', error);
    toast({ title: 'Could not start call.', variant: 'destructive' });
  } finally {
    callingMeetingId.value = null;
  }
}

watch(
  accessToken,
  (token) => {
    if (token && !callHistory.hasLoaded.value) void callHistory.load();
  },
  { immediate: true },
);

// Sidebar badges: the server counts unread conversations, friend requests and missed calls.
const badges = ref<BadgeCounts>({ messages: 0, friends: 0, calls: 0 });
let badgeRequest = 0;

async function loadBadges() {
  const token = accessToken.value;
  if (!token) return;
  const request = ++badgeRequest;
  try {
    const counts = await socialApi.getBadges(token);
    if (request === badgeRequest && !isUnmounted) badges.value = counts;
  } catch (error) {
    console.error('[Dashboard] Failed to load badges:', error);
  }
}
const refreshBadges = useDebounceFn(loadBadges, 400);

// Reading a chat, answering a request or a call ending changes these, so the counts are fetched again.
watch(
  () => [
    accessToken.value,
    conversations.value.map((conversation) => `${unreadCount(conversation)}:${conversation.markedUnread}`).join(),
    incomingFriendRequests.value.length,
    directRequests.value.length,
    groupInvitations.value.length,
    incomingCalls.calls.value.length,
  ],
  () => void refreshBadges(),
  { immediate: true },
);
watch(callsPanel, (panel) => {
  if (panel !== 'collapsed' && callHistory.hasLoaded.value) void callHistory.load({ quiet: true });
});
// A call that stops ringing was answered, declined or missed, so it may be in the history now.
watch(
  () => incomingCalls.calls.value.length,
  (count, previous) => {
    if (count < previous) window.setTimeout(() => void callHistory.load({ quiet: true }), 1_500);
  },
);

async function startConversationCall(conversation: Conversation) {
  const token = accessToken.value;
  if (!token || startingCallConversationId.value) return;
  if (conversation.liveCall && conversation.liveCall.id === activeCallSessionId.value) {
    returnToActiveCall();
    return;
  }
  if (!(await leaveActiveCallFor(conversation))) return;

  clearFeedback();
  const request = ++callLaunchRequest;
  startingCallConversationId.value = conversation.id;
  try {
    const callSession = await socialApi.startConversationCall(token, conversation.id);
    if (!shouldApplyDashboardRequest(request, callLaunchRequest, isUnmounted)) return;
    await router.push({
      path: `/room/${callSession.id}`,
      query: { conversation: conversation.id },
    });
  } catch (error) {
    if (!shouldApplyDashboardRequest(request, callLaunchRequest, isUnmounted)) return;
    console.error('[Dashboard] Failed to start conversation call:', error);
    feedbackError.value = 'Could not start call.';
  } finally {
    if (shouldApplyDashboardRequest(request, callLaunchRequest, isUnmounted)) {
      startingCallConversationId.value = null;
    }
  }
}
</script>

<template>
  <div v-if="isCheckingSession" class="flex h-full items-center justify-center bg-harbor-app">
    <LoadingRipple class="size-8 text-harbor-icon" />
    <span class="sr-only">Loading workspace</span>
  </div>
  <main
    v-else-if="isAuthenticated"
    class="marketing-font w-full max-w-full overflow-hidden overscroll-none bg-harbor-app text-harbor-ink sm:px-5 sm:pb-3 sm:pt-0"
    :style="{ '--sidebar-width': `${sidebarSize.shownWidth.value}px` }"
    :class="
      hasSelectedConversation
        ? // Below lg an open chat fills the screen; tablets keep the floating top tabs, so it starts under them,
          // level with the chat list (App.vue gives every workspace page the same 84px).
          'fixed inset-0 h-[100dvh] sm:max-lg:!pt-[84px] lg:static lg:h-full'
        : 'h-full max-sm:[--sidebar-bottom-inset:calc(var(--liquid-bar-bottom)+var(--liquid-bar-height)+12px)]'
    "
  >
    <!-- The page itself fades in (App.vue), so the workspace only settles into place. -->
    <motion.div
      :initial="{ y: 10 }"
      :animate="{ y: 0 }"
      :transition="{ duration: 0.35 }"
      class="relative mx-auto h-full max-w-[1600px] overflow-hidden bg-harbor-surface sm:rounded-[1.75rem] sm:border sm:border-harbor-line sm:shadow-[0_20px_70px_rgba(17,27,33,0.08)] lg:grid lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]"
      :class="
        !sidebarSize.isResizing.value &&
        'lg:transition-[grid-template-columns] lg:duration-300 lg:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
      "
    >
      <aside
        ref="sidebar"
        :data-sidebar-collapsed="isSidebarCollapsed || undefined"
        class="flex h-full min-h-0 flex-col bg-harbor-surface transition-[opacity,transform] max-sm:pt-[env(safe-area-inset-top)] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:border-r lg:border-harbor-line"
        :class="
          hasSelectedConversation
            ? 'pointer-events-none absolute inset-0 -translate-x-3 opacity-0 lg:static lg:translate-x-0 lg:opacity-100 lg:pointer-events-auto'
            : 'relative translate-x-0 opacity-100'
        "
        aria-label="Conversations"
      >
        <!-- One section fills the sidebar; the navbar workspace tabs switch between them. -->
        <div v-show="activeSidebarSection === 'messages'" class="flex min-h-0 flex-1 flex-col">
          <ConversationsSidebar
            v-model:query="searchQuery"
            v-model:filter="chatFilter"
            v-model:segment="chatSegments.activeSegmentId.value"
            :segments="chatSegments.segments.value"
            :segment-unread-counts="segmentUnreadCounts"
            :pin-limit-reached="pinLimitReached"
            :active-context-menu-id="activeContextMenuId"
            :conversations="filteredConversations"
            :context-menu-key="contextMenuKey"
            :conversation-name="conversationName"
            :conversation-identifier="conversationIdentifier"
            :activity-time="conversationActivityTime"
            :direct-avatar-url="(conversation) => friendAvatarUrls[conversation.otherUserId ?? '']"
            :is-direct-online="(conversation) => friendById.get(conversation.otherUserId ?? '')?.isOnline ?? false"
            :direct-status="(conversation) => friendById.get(conversation.otherUserId ?? '')?.status"
            :is-friend-avatar-loading="isFriendAvatarLoading"
            :is-group-avatar-loading="isGroupAvatarLoading"
            :direct-initials="(conversation) => userInitials(friendById.get(conversation.otherUserId ?? '')?.name)"
            :direct-requests="directRequests"
            :group-invitations="groupInvitations"
            expanded
            :badge="badges.messages"
            :group-avatar-urls="groupAvatarUrls"
            :is-loading="isLoading"
            :is-refreshing="isRefreshingConversations"
            :search-open="isConversationSearchOpen"
            :selected-conversation-id="selectedConversation?.id"
            :unread-count="unreadCount"
            @update:search-open="setConversationSearchOpen"
            @create-group="setCreateGroupDialogOpen(true)"
            @join-group="isJoinGroupDialogOpen = true"
            @start-meeting="createMeeting"
            @join-meeting="isJoinRoomDialogOpen = true"
            @select="selectConversation"
            @details="openConversationDetails"
            @delete="
              (conversation) =>
                conversation.kind === 'direct' ? hideDirectConversation(conversation) : leaveGroup(conversation)
            "
            @add-members="openConversationManagement($event, 'add-members')"
            @remove-group="openConversationManagement($event, 'remove-group')"
            @context-open="handleContextMenuOpen"
            @context-activate="activateContextMenu"
            @respond-direct-request="respondToDirectRequest"
            @accept-group-invitation="activeGroupInvitation = $event"
            @decline-group-invitation="declineGroupInvitation"
            @group-invitation-details="openGroupInvitationInfo"
            @toggle-read="toggleConversationRead"
            @toggle-pin="toggleConversationPin"
            @create-segment="openCreateSegment"
            @rename-segment="openRenameSegment"
            @delete-segment="segmentToDelete = $event"
            @toggle-segment="toggleConversationSegment"
          />
        </div>
        <FriendsSidebar
          v-show="activeSidebarSection === 'friends'"
          v-model:query="peopleSearchQuery"
          :active-context-menu-id="activeContextMenuId"
          :context-menu-key="contextMenuKey"
          expanded
          :badge="badges.friends"
          :friend-avatar-urls="friendAvatarUrls"
          :is-avatar-loading="isFriendAvatarLoading"
          :friends="isPeopleSearchActive ? filteredFriends : visibleFriends"
          :incoming-requests="incomingFriendRequests"
          :is-adding="isAddingFriend"
          :is-loading="isLoading"
          :is-opening="isOpeningDirect"
          :is-refreshing="isRefreshingFriends"
          :is-responding="isRespondingToFriendRequest"
          :is-searching="isSearchingUsers"
          :people-search-active="isPeopleSearchActive"
          :results="newPeopleSearchResults"
          :result-avatar-urls="peopleResultAvatarUrls"
          :search-open="isPeopleSearchOpen"
          v-model:group-query="groupSearchQuery"
          :groups="groupConversations"
          :group-avatar-urls="groupAvatarUrls"
          :is-group-avatar-loading="isGroupAvatarLoading"
          :group-results="groupSearchResults"
          :group-result-avatar-urls="groupResultAvatarUrls"
          :is-searching-groups="isSearchingGroups"
          :is-loading-more-groups="isLoadingMoreGroups"
          :has-more-group-results="groupSearchNextOffset !== null"
          @update:search-open="setPeopleSearchOpen"
          @open-group="selectConversation"
          @open-group-result="openGroupSearchResult"
          @load-more-groups="loadMoreGroupResults"
          @create-group="setCreateGroupDialogOpen(true)"
          @open="openFriendConversation"
          @profile="(friend) => openContactProfile(friend.id, friend.name)"
          @call="startFriendCall"
          @remove="friendToRemove = $event"
          @add="addFriend"
          @open-result="(result) => openContactProfile(result.id, result.name)"
          @respond="respondToFriendRequest"
          @context-open="handleContextMenuOpen"
          @context-activate="activateContextMenu"
        />
        <CallsSidebar
          v-show="activeSidebarSection === 'calls'"
          :panel="callsPanel"
          :meetings="callHistory.meetings.value"
          :self-avatar-url="ownAvatarUrl ?? undefined"
          :call-group="callGroup"
          :is-loading="callHistory.isLoading.value"
          :error="callHistory.error.value"
          :has-more="callHistory.nextBefore.value !== null"
          :is-loading-more="callHistory.isLoadingMore.value"
          :now="callsNow.getTime()"
          :avatar-for="callHistory.avatarFor"
          :calling-id="callingMeetingId"
          @open="openCallDetails"
          @call="callAgain"
          @start-meeting="createMeeting"
          @load-more="callHistory.loadMore"
        />
      </aside>
      <!-- The sidebar's resize handle: a thin strip over its edge. Hover shows a faint accent line; pressing or
           dragging turns it solid teal, so the grab shows at once. -->
      <div
        v-if="isDesktop"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        aria-label="Resize chat list"
        :aria-valuenow="sidebarSize.shownWidth.value"
        :aria-valuemin="SIDEBAR_COLLAPSED_WIDTH"
        :aria-valuemax="sidebarSize.maxWidth.value"
        :aria-valuetext="isSidebarCollapsed ? 'Collapsed' : `${sidebarSize.shownWidth.value} pixels`"
        :title="isSidebarCollapsed ? 'Drag right to open the chat list' : 'Drag to resize the chat list'"
        data-sidebar-resize-handle
        :data-resizing="sidebarSize.isResizing.value || undefined"
        class="group/resize absolute inset-y-0 left-[var(--sidebar-width)] z-20 w-3 -translate-x-1/2 cursor-col-resize touch-none outline-none"
        :class="
          !sidebarSize.isResizing.value &&
          'transition-[left] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
        "
        v-on="sidebarSize.handlers"
      >
        <span
          class="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-harbor-accent opacity-0 transition-opacity duration-150 ease-out group-focus-visible/resize:opacity-100 group-data-[resizing]/resize:!opacity-100 motion-reduce:transition-none [@media(hover:hover)]:group-hover/resize:opacity-60"
        />
      </div>
      <ChatPane
        ref="chatPane"
        v-model:content="messageContent"
        v-model:attachments="messageAttachments"
        v-model:reply-to="messageReplyTo"
        :conversation="selectedConversation"
        :pending-friend="pendingDirectFriend"
        :selected-friend="selectedFriend"
        :selected-title="selectedTitle"
        :selected-is-group="selectedIsGroup"
        :group-avatar-url="selectedGroupAvatarUrl"
        :friend-avatar-urls="friendAvatarUrls"
        :is-friend-avatar-loading="isFriendAvatarLoading"
        :is-group-avatar-loading="isGroupAvatarLoading"
        :messages="messages"
        :loading="isLoadingMessages"
        :loading-older="isLoadingOlderMessages"
        :sending="isSendingMessage"
        :call-active="isCallLaunchActive"
        :active-call-session-id="activeCallSessionId"
        :notification-warning="showNotificationPermissionWarning"
        :can-request-notification-permission="canRequestNotificationPermission"
        :is-desktop="isDesktop"
        :prefers-reduced-motion="prefersReducedMotion"
        :should-animate="shouldAnimateMessage"
        :is-local="isLocalMessage"
        :format-time="formatMessageTime"
        :unread-start-sequence="unreadStartSequence"
        :attachment-urls="messageAttachmentUrls"
        :is-attachment-loading="messageAttachmentCache.isLoading"
        :has-attachment-error="messageAttachmentCache.hasError"
        :load-attachment="loadMessageAttachment"
        :group-members="groupMembers"
        :group-members-has-more="groupMembersNextOffset !== null"
        :gif-results="gifResults"
        :gif-search-loading="isSearchingGifs"
        :gif-search-error="gifSearchError"
        :gif-preview-urls="gifPreviewUrls"
        :is-gif-preview-loading="(id) => gifPreviewCache.isLoading(socialApi.gifImagePath(id, 'preview'))"
        :sender-avatar="messageSenderAvatar"
        @back="
          selectedConversation = null;
          pendingDirectFriend = null;
        "
        @profile="openSelectedContactProfile"
        @group-info="openGroupProfile()"
        @join="startSelectedConversationCall()"
        @return-to-call="returnToActiveCall"
        @call="startSelectedConversationCall"
        @scroll-top="handleMessageScroll"
        @load-unread="loadUnreadMessage"
        @send="sendMessage"
        @request-notifications="requestNotificationPermission"
        @react="toggleMessageReaction"
        @load-group-members="loadAllGroupMembers"
        @search-gifs="searchGifs"
        @load-gif-previews="loadGifPreviews"
        @select-gif="selectGif"
        @dismiss-notifications="dismissNotificationWarning"
      />
      <DetailsPane
        ref="detailsPane"
        :access-token="accessToken ?? undefined"
        :avatar-url="selectedGroupAvatarUrl"
        :current-user-id="currentUser?.id"
        :current-user="currentUser"
        :group-error="groupProfileError"
        :group-info="groupInfo"
        :group-loading="isGroupProfileLoading"
        :group-members="groupMembersWithPresence"
        :change-friendship="changeMemberFriendship"
        :group-member-avatar-urls="groupMemberAvatarUrls"
        :group-members-has-more="groupMembersNextOffset !== null"
        :group-members-loading-more="isLoadingMoreGroupMembers"
        :group-mutation-busy="isGroupMutationBusy"
        :begin-mutation="beginGroupMutation"
        :end-mutation="endGroupMutation"
        :friends="friends"
        :pending-friend="pendingDirectFriend"
        :selected-conversation="selectedConversation"
        :selected-is-group="selectedIsGroup"
        :selected-title="selectedTitle"
        :call-active="isCallLaunchActive"
        @call="startSelectedConversationCall"
        @call-member="startMemberCall"
        @account="router.push('/account/me')"
        @open-profile="openContactProfile"
        @refresh-group="refreshSelectedGroup"
        @load-more-members="loadMoreGroupMembers"
        @chat-member="openMemberChat"
        @group-removed="handleGroupRemoved"
      />
    </motion.div>
    <CallDetailsDialog
      v-model:open="isCallDetailsOpen"
      :meeting="callDetailsMeeting"
      :access-token="accessToken ?? ''"
      :now="callsNow.getTime()"
      :calling="callingMeetingId !== null"
      :avatar-for="callHistory.avatarFor"
      :load-avatars="callHistory.loadAvatars"
      @call="callAgain"
      @join="joinLiveCall"
      @profile="openCallParticipantProfile"
    />
    <CreateGroupDialog
      :open="isGroupDialogOpen"
      :title="groupTitle"
      :policy="groupPolicy"
      :password="groupPassword"
      :member-search="groupMemberSearch"
      :member-ids="groupMemberIds"
      :friends="friends"
      :creating="isCreatingGroup"
      :prefers-reduced-motion="prefersReducedMotion"
      @update:open="setCreateGroupDialogOpen"
      @update:title="groupTitle = String($event)"
      @update:policy="groupPolicy = $event"
      @update:password="groupPassword = String($event)"
      @update:member-search="groupMemberSearch = String($event)"
      @toggle-member="toggleCreateGroupMember"
      @submit="createGroup"
    />
    <JoinRoomDialog v-model:open="isJoinRoomDialogOpen" />
    <SegmentNameDialog
      :open="segmentDialog.open"
      :mode="segmentDialog.mode"
      :initial-title="segmentDialog.segment?.title"
      :chat-name="segmentDialog.conversation ? conversationName(segmentDialog.conversation) : undefined"
      :busy="segmentDialog.busy"
      @update:open="segmentDialog.open = $event"
      @submit="submitSegmentDialog"
    />
    <ConfirmDialog
      :open="segmentToDelete !== null"
      :title="`Delete ${segmentToDelete?.title ?? 'segment'}?`"
      description="Its chats stay in your chat list."
      action-label="Delete segment"
      :icon="Trash2"
      :busy="isDeletingSegment"
      busy-label="Deleting"
      @update:open="!$event && !isDeletingSegment && (segmentToDelete = null)"
      @confirm="confirmDeleteSegment"
    />
    <ConfirmDialog
      :open="friendToRemove !== null"
      :icon="UserX"
      :title="`Remove ${friendToRemove?.name ?? 'friend'}?`"
      description="They leave your friends. You can send another request later."
      action-label="Remove friend"
      busy-label="Removing..."
      :busy="isRemovingFriend !== null"
      @update:open="!$event && isRemovingFriend === null && (friendToRemove = null)"
      @confirm="confirmRemoveFriend"
    />
    <JoinGroupDialog
      :open="isJoinGroupDialogOpen"
      :code="joinGroupCode"
      :password="joinGroupPassword"
      :preview="joinGroupPreview"
      :previewing="isPreviewingGroup"
      :joining="isJoiningGroup"
      :error="joinGroupError"
      :prefers-reduced-motion="prefersReducedMotion"
      :access-label="groupAccessPolicyLabel"
      @update:open="setJoinGroupDialogOpen"
      @update:code="joinGroupCode = String($event)"
      @update:password="joinGroupPassword = String($event)"
      @invalidate-preview="invalidateJoinGroupPreview"
      @preview="previewGroupByCode"
      @join="joinGroupByCode"
    />
    <GroupInfoDialog
      :open="isGroupProfileDialogOpen"
      :loading="isGroupProfileLoading"
      :error="groupProfileError"
      :info="groupInfo"
      :members="groupMembersWithPresence"
      :member-avatar-urls="groupMemberAvatarUrls"
      :members-has-more="groupMembersNextOffset !== null"
      :members-loading-more="isLoadingMoreGroupMembers"
      :friends="friends"
      :avatar-url="groupInfoAvatarUrl"
      :avatar-loading="isGroupAvatarLoading(groupInfo?.id ?? '')"
      :current-user-id="currentUser?.id"
      :access-token="accessToken ?? undefined"
      :mutation-busy="isGroupMutationBusy(selectedConversation?.id ?? '')"
      :begin-mutation="beginGroupMutation"
      :end-mutation="endGroupMutation"
      :access-label="groupAccessPolicyLabel"
      :format-date="formatProfileDate"
      @update:open="setGroupProfileDialogOpen"
      @profile="openContactProfile"
      @add-members="openGroupManagement('add-members')"
      @quit-group="openGroupManagement('quit-group')"
      @remove-group="openGroupManagement('remove-group')"
      @group-settings="openGroupManagement('settings')"
      @refresh="refreshSelectedGroup"
      :change-friendship="changeMemberFriendship"
      @load-more-members="loadMoreGroupMembers"
      @chat-member="openMemberChat"
      :joinable="groupInfoJoin !== null && groupInfoJoin.groupId === groupInfo?.id"
      :joining="isJoiningGroupFromInfo"
      @chat="openGroupInfoChat"
      @call="startGroupInfoCall"
      @join="joinGroupFromInfo"
    />
    <GroupPasswordDialog
      v-model:password="searchGroupPassword"
      :open="groupPasswordTarget !== null"
      :group-title="groupPasswordTarget?.title ?? ''"
      :checking="isCheckingGroupPassword"
      :error="groupPasswordError"
      @update:open="setGroupPasswordDialogOpen"
      @submit="submitGroupPassword"
    />
    <AcceptGroupInvitationDialog
      :open="activeGroupInvitation !== null"
      :invitation="activeGroupInvitation"
      :access-token="accessToken ?? undefined"
      @update:open="!$event && (activeGroupInvitation = null)"
      @accepted="handleGroupInvitationAccepted"
    />
    <ContactProfileDialog
      :open="isContactProfileDialogOpen"
      :confirmation-open="isContactRemoveConfirmationOpen"
      :profile="contactProfile"
      :profile-friend="contactProfileFriend"
      :friendship="contactProfileFriendship"
      :pending-request="contactProfilePendingRequest"
      :friend-request-busy="isUpdatingProfileFriendRequest"
      :loading="isContactProfileLoading"
      :error="contactProfileError"
      :removing-id="isRemovingFriend"
      :opening="isOpeningDirect"
      :responding-id="isRespondingToFriendRequest"
      :call-active="isCallLaunchActive"
      :avatar-urls="contactProfileAvatarUrls"
      :avatar-loading="isContactProfileAvatarLoading"
      :format-date="formatProfileDate"
      :shared-conversation-id="contactProfileConversationId"
      :in-live-call="contactProfileInLiveCall"
      :access-token="accessToken ?? undefined"
      :current-user-id="currentUser?.id"
      @update:open="setContactProfileDialogOpen"
      @update:confirmation-open="setContactRemoveConfirmationOpen"
      @call="startContactProfileCall"
      @chat="openContactProfileChat"
      @remove="removeProfileFriend"
      @add-friend="addProfileFriend"
      @cancel-request="cancelProfileFriendRequest"
      @accept-request="respondToFriendRequest($event, true)"
      @decline-request="respondToFriendRequest($event, false)"
    />
  </main>
</template>
