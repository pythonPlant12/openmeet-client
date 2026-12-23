import type { MessageBody } from '@/lib/message-format';
import { API_BASE_URL } from '@/services/api-base-url';
import { authApi } from '@/services/auth-api';
import { cookieUtils } from '@/utils';

let refreshInFlight: { refreshToken: string; promise: Promise<string> } | null = null;

function expireSession() {
  cookieUtils.remove('accessToken');
  cookieUtils.remove('refreshToken');
  window.dispatchEvent(new Event('openmeet:session-expired'));
}

export type UserStatus = 'available' | 'away' | 'doNotDisturb' | 'sleeping' | 'offline';

export interface Friend {
  id: string;
  name: string;
  nickname?: string;
  email: string;
  avatarUrl?: string | null;
  isOnline: boolean;
  /** Null when the viewer may not see this person's status. */
  status?: UserStatus | null;
  friendshipId?: string;
}

/** People search returns public identity only. */
export interface UserSearchResult {
  id: string;
  name: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface ContactProfile {
  id: string;
  name: string;
  nickname: string;
  email: string;
  avatarUrl: string | null;
  status: UserStatus;
  statusMessage: string;
  createdAt: string;
  lastSeenAt: string | null;
  isOnline: boolean;
  /** `none` means not friends: only public fields are filled in. */
  relationship: 'owner' | 'friend' | 'none';
  /** The viewer's friendship with this person, including pending requests. Always `none` on the viewer's own profile. */
  friendship: Friendship;
}

export type Friendship = 'none' | 'requestSent' | 'requestReceived' | 'friends';

export interface UpdateCurrentUserProfileRequest {
  name: string;
  nickname: string;
  statusMessage: string;
}

/** A user's own named set of conversations, shown as a chip above the chat list. */
export interface ChatSegment {
  id: string;
  title: string;
  conversationIds: string[];
}

export interface FriendRequest {
  id: string;
  user: Friend;
  createdAt: string;
}

/** A friend request the viewer sent that waits for an answer. Only the person's ID: they are not a friend yet. */
export interface OutgoingFriendRequest {
  id: string;
  userId: string;
  createdAt: string;
}

export interface FriendsResponse {
  friends: Friend[];
  incomingRequests: FriendRequest[];
  outgoingRequests: OutgoingFriendRequest[];
}

export interface UserNotification {
  id: string;
  kind: string;
  actorId: string;
  actorName: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface CallSession {
  id: string;
  roomId: string;
  expiresAt: string;
  /** True when the conversation already had a live call and this call joined it. */
  joined: boolean;
}

export interface CallSessionJoinResponse {
  roomId: string;
}

export interface CallSessionResponse {
  accepted: boolean;
  roomId?: string;
}

export interface CallSessionNotification {
  id: string;
  conversationId: string;
  initiatorId: string;
  initiatorName: string;
  /** The group's title for a group call; null for a direct call. */
  conversationTitle: string | null;
  expiresAt: string;
  createdAt: string;
}

/** One person in a recorded meeting; reconnects are merged. Guests have no user ID. */
export interface MeetingPerson {
  userId: string | null;
  name: string;
  nickname: string | null;
  avatarUrl: string | null;
  joinedAt: string;
  /** Null while the person is still in the meeting. */
  leftAt: string | null;
  isYou: boolean;
}

export interface MeetingSession {
  id: string;
  roomId: string;
  /** Set for calls started from a conversation; their links use this ID. */
  callSessionId: string | null;
  conversationId: string | null;
  /** Who could join a hosted meeting; null for conversation calls and meetings without a host. */
  accessPolicy: GroupAccessPolicy | null;
  startedAt: string;
  /** Null while the meeting is live. */
  endedAt: string | null;
  participantCount: number;
  /** History lists name a few other people; the detail lists everyone, including you. */
  participants: MeetingPerson[];
  /** A call that rang for you and that you never answered. */
  missed: boolean;
  /** A missed call you have not opened or marked read yet. */
  unread: boolean;
}

/** Sidebar badge counts, computed by the server from unread, pending and missed items. */
export interface BadgeCounts {
  /** Conversations with unread messages, plus pending direct-message requests and group invitations. */
  messages: number;
  /** Incoming friend requests. */
  friends: number;
  /** Missed calls the user has not read yet. */
  calls: number;
}

export interface MeetingSessionsPage {
  meetings: MeetingSession[];
  nextBefore: string | null;
}

export interface MeetingRoomSummary {
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
  participantCount: number;
  liveParticipantCount: number;
}

export interface MeetingParticipantPresence {
  participantId: string;
  userId: string;
  /** Null when the person does not share their status with meeting peers. */
  status: UserStatus | null;
  avatarUrl: string | null;
}

export interface MeetingRoomAccess {
  roomId: string;
  /** False for rooms without a host; they are open and have no settings. */
  managed: boolean;
  accessPolicy: GroupAccessPolicy;
  isOwner: boolean;
  canJoin: boolean;
  requiresPassword: boolean;
  ownerName: string | null;
  deniedReason: string | null;
}

export interface MeetingRoomSettings {
  accessPolicy: GroupAccessPolicy;
  /** Required when switching to a password; omitted keeps the current password. */
  password?: string;
}

export interface MeetingInvitationCandidate {
  id: string;
  name: string;
  nickname: string;
  avatarUrl: string | null;
  isFriend: boolean;
  invited: boolean;
}

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  hasImage: boolean;
}

export type AvatarSize = 'thumb' | 'full';
/** A meeting chat belongs to one meeting room and is never in the conversations list. */
export type ConversationKind = 'group' | 'direct' | 'meeting';
export type GroupAccessPolicy = 'open' | 'password' | 'friendsOnly' | 'friendsOfFriends';
export type GroupMemberRole = 'admin' | 'member';

export interface Conversation {
  id: string;
  kind: ConversationKind;
  title: string | null;
  accessPolicy: GroupAccessPolicy | null;
  groupCode: string | null;
  avatarUrl: string | null;
  role: string | null;
  otherUserId: string | null;
  messageCount: number;
  unreadCount: number;
  markedUnread: boolean;
  /** The start of the last edited message the user has not seen since the edit. */
  unreadEditPreview?: string | null;
  /** When the current user pinned the conversation, or null when they have not. Only they see it. */
  pinnedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The conversation's live call, which any member can join, with the users connected to it. */
  liveCall: LiveCall | null;
}

export interface LiveCall {
  id: string;
  memberIds: string[];
}

export interface CreateGroupRequest {
  title: string;
  accessPolicy: GroupAccessPolicy;
  password?: string;
  memberIds?: string[];
}

export interface UpdateGroupPolicyRequest {
  accessPolicy: GroupAccessPolicy;
  password?: string;
}

export interface UpdateGroupRequest {
  title?: string;
  accessPolicy?: GroupAccessPolicy;
  password?: string;
}

export interface GroupInfo {
  id: string;
  title: string;
  accessPolicy: GroupAccessPolicy;
  groupCode: string;
  avatarUrl: string | null;
  createdAt: string;
  memberCount: number;
  isMember: boolean;
  role: string | null;
  canJoin: boolean;
}

/** A group the user is not in, found by name or group code. Only open and password groups are discoverable. */
export interface GroupSearchResult {
  id: string;
  title: string;
  groupCode: string;
  avatarUrl: string | null;
  accessPolicy: GroupAccessPolicy;
  memberCount: number;
}

export interface GroupSearchPage {
  results: GroupSearchResult[];
  nextOffset: number | null;
}

export interface GroupMember {
  id: string;
  name: string;
  nickname: string;
  avatarUrl: string | null;
  isOnline: boolean;
  status: UserStatus | null;
  role: string;
  joinedAt: string;
  /** Set by the workspace while this member is in the group's live call. */
  inLiveCall?: boolean;
}

export interface GroupMembersPage {
  members: GroupMember[];
  nextOffset: number | null;
}

export interface GroupCandidate {
  id: string;
  name: string;
  nickname: string;
}

export interface GroupCandidatesPage {
  results: GroupCandidate[];
  nextOffset: number | null;
}

export interface GroupInvitation {
  id: string;
  groupId: string;
  groupTitle: string;
  groupAvatarUrl: string | null;
  accessPolicy: GroupAccessPolicy;
  inviterId: string;
  inviterName: string;
  createdAt: string;
}

export interface OpenDirectConversationResponse {
  state: 'available' | 'pending' | 'declined';
  conversation: Conversation | null;
  requestId: string | null;
}

export interface DirectMessageRequest {
  id: string;
  requesterId: string;
  createdAt: string;
}

export interface MessageReplyPreview {
  sequence: number;
  senderId: string;
  /** The quoted message is a guest's: see `ConversationMessage.senderIsGuest`. */
  senderIsGuest?: boolean;
  senderName: string;
  senderNickname: string;
  /** Short excerpt of the quoted message. */
  content: string;
  /** First attached file, when the quoted message has attachments. */
  attachmentFileName?: string | null;
  /** Total attached files, when the quoted message has attachments. */
  attachmentCount?: number | null;
}

export interface GifSearchResult {
  id: string;
  title: string;
  width: number;
  height: number;
}

export interface MessageReaction {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ConversationMessageAttachment {
  id: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  url: string;
  /** Present on voice messages recorded with a measured waveform. */
  voice?: VoiceMessageDetails;
}

export type SharedMediaKind = 'media' | 'files' | 'voice' | 'links' | 'gifs';

export interface SharedMediaItem {
  sequence: number;
  senderId: string;
  /** A guest in a meeting shared it: see `ConversationMessage.senderIsGuest`. */
  senderIsGuest?: boolean;
  senderName: string;
  createdAt: string;
  /** Set for every kind except links. */
  attachment?: ConversationMessageAttachment;
  /** The message text, set for links only. */
  content?: string;
  formatted?: boolean;
}

export interface SharedMediaPage {
  items: SharedMediaItem[];
  nextBefore?: number | null;
}

export type SharedMediaCounts = Record<SharedMediaKind, number>;

export interface VoiceMessageDetails {
  durationMs: number;
  /** Loudness bars from 0 to 255, oldest first. */
  waveform: number[];
}

export interface ConversationMessage {
  sequence: number;
  conversationId: string;
  /** The sender's account, or a guest's in-room ID when `senderIsGuest`. */
  senderId: string;
  /** A guest in a meeting sent it: they have no account, only the name they joined with. */
  senderIsGuest?: boolean;
  senderName: string;
  senderNickname?: string;
  content: string;
  /** `content` is in the stored form of lib/message-format.ts; otherwise it shows exactly as typed. */
  formatted?: boolean;
  createdAt: string;
  editedAt?: string | null;
  replyTo?: MessageReplyPreview | null;
  reactions?: MessageReaction[];
  attachments?: ConversationMessageAttachment[];
  /**
   * Set on the reader's own meeting chat messages: the receipts of the people that message went to, everyone else in
   * the room when it was sent. They replace the conversation's receipts for this message.
   */
  receipts?: MessageReceipts;
}

/** The sequences through which every other participant has received and read the conversation's messages. */
export interface MessageReceipts {
  deliveredThroughSequence: number;
  readThroughSequence: number;
}

export interface ConversationMessagesResponse extends MessageReceipts {
  messages: ConversationMessage[];
  nextBefore: number | null;
  firstUnreadSequence: number | null;
  /** Messages edited after the reader had read them, oldest first. Filled on the latest page only. */
  unreadEditSequences?: number[];
}

export class SocialApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'SocialApiError';
  }
}

async function refreshAccessToken(): Promise<string> {
  const previousAccessToken = cookieUtils.get('accessToken');
  const refreshToken = cookieUtils.get('refreshToken');
  if (!refreshToken) {
    expireSession();
    throw new SocialApiError('Missing refresh token', 401);
  }

  const refreshRequest =
    refreshInFlight?.refreshToken === refreshToken
      ? refreshInFlight
      : {
          refreshToken,
          promise: authApi.refresh(refreshToken).then(({ access_token }) => access_token),
        };
  refreshInFlight = refreshRequest;

  let accessToken: string;
  try {
    accessToken = await refreshRequest.promise;
  } catch (error) {
    if (cookieUtils.get('accessToken') === previousAccessToken && cookieUtils.get('refreshToken') === refreshToken) {
      expireSession();
    }
    throw error;
  } finally {
    if (refreshInFlight === refreshRequest) refreshInFlight = null;
  }

  const currentAccessToken = cookieUtils.get('accessToken');
  if (cookieUtils.get('refreshToken') !== refreshToken) {
    throw new SocialApiError('Session changed while refreshing', 401);
  }
  if (currentAccessToken !== previousAccessToken) {
    if (currentAccessToken) return currentAccessToken;
    throw new SocialApiError('Session changed while refreshing', 401);
  }

  cookieUtils.set('accessToken', accessToken, 1);
  window.dispatchEvent(new CustomEvent<string>('openmeet:access-token-refreshed', { detail: accessToken }));
  return accessToken;
}

async function sendAuthorizedRequest(send: (accessToken: string) => Promise<Response>): Promise<Response> {
  let accessToken = cookieUtils.get('accessToken') ?? (await refreshAccessToken());
  let response = await send(accessToken);

  if (response.status === 401) {
    accessToken = await refreshAccessToken();
    response = await send(accessToken);
  }

  if (response.status === 401 && cookieUtils.get('accessToken') === accessToken && cookieUtils.get('refreshToken')) {
    expireSession();
  }
  return response;
}

async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const message = (await response.text()) || `Request failed with status ${response.status}`;
    throw new SocialApiError(message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

/** Endpoints guests may call too: signed-in users send their token, guests send none. */
async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (hasStoredSession()) return request<T>(path, '', init);
  return readResponse<T>(
    await fetch(`${API_BASE_URL}/social${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    }),
  );
}

const GUEST_SCHEME = 'Guest ';

/**
 * The credential a guest uses for the meeting chat of the room they are in: the guest pass from the signaling join,
 * sent as `Authorization: Guest <pass>`. Pass it where the chat calls take an access token. The server accepts it
 * only on the meeting chat routes, and only while the guest is in the room.
 */
export function guestChatCredential(guestPass: string) {
  return `${GUEST_SCHEME}${guestPass}`;
}

/** Whether `accessToken` is a guest's chat credential rather than a signed-in user's token. */
export function isGuestChatCredential(accessToken: string) {
  return accessToken.startsWith(GUEST_SCHEME);
}

/**
 * Sends a request as a guest when `accessToken` is a guest chat credential, else as the signed-in user. A guest pass
 * has no refresh: a 401 means the guest left the room.
 */
function sendChatRequest(accessToken: string, send: (authorization: string) => Promise<Response>) {
  if (isGuestChatCredential(accessToken)) return send(accessToken);
  return sendAuthorizedRequest((token) => send(`Bearer ${token}`));
}

async function request<T>(path: string, accessToken: string, init?: RequestInit): Promise<T> {
  const response = await sendChatRequest(accessToken, (authorization) =>
    fetch(`${API_BASE_URL}/social${path}`, {
      ...init,
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        Authorization: authorization,
        ...init?.headers,
      },
    }),
  );
  return readResponse<T>(response);
}

/** Guests have no tokens; calling the API without one would end a session that never existed. */
export function hasStoredSession() {
  return !!(cookieUtils.get('accessToken') || cookieUtils.get('refreshToken'));
}

export const socialApi = {
  resolveMediaUrl(path: string | null) {
    if (!path || /^https?:\/\//.test(path)) return path;
    return `${API_BASE_URL}${path}`;
  },

  // Lists and avatars use small server-rendered thumbnails; only expanded previews request the full image.
  async loadAvatar(_accessToken: string, path: string, size: AvatarSize = 'thumb') {
    const sizedPath = size === 'thumb' ? `${path}${path.includes('?') ? '&' : '?'}size=thumb` : path;
    const response = await sendAuthorizedRequest((accessToken) =>
      fetch(this.resolveMediaUrl(sizedPath)!, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (!response.ok) {
      throw new SocialApiError((await response.text()) || 'Could not load avatar', response.status);
    }
    return response.blob();
  },

  async loadConversationAttachment(accessToken: string, path: string) {
    const response = await sendChatRequest(accessToken, (authorization) =>
      fetch(this.resolveMediaUrl(path)!, {
        headers: { Authorization: authorization },
      }),
    );
    if (!response.ok) {
      throw new SocialApiError((await response.text()) || 'Could not load attachment', response.status);
    }
    return response.blob();
  },

  gifImagePath(id: string, size: 'preview' | 'full' = 'full') {
    return `/social/gifs/${encodeURIComponent(id)}/image${size === 'preview' ? '?size=preview' : ''}`;
  },

  async loadGifImage(accessToken: string, id: string, size: 'preview' | 'full' = 'full') {
    return this.loadConversationAttachment(accessToken, this.gifImagePath(id, size));
  },

  searchGifs(accessToken: string, query: string) {
    const params = new URLSearchParams({ q: query, limit: '24' });
    return request<GifSearchResult[]>(`/gifs?${params.toString()}`, accessToken);
  },

  searchUsers(accessToken: string, query: string) {
    return request<UserSearchResult[]>(`/users?query=${encodeURIComponent(query)}`, accessToken);
  },

  getUserProfile(accessToken: string, userId: string) {
    return request<ContactProfile>(`/users/${userId}/profile`, accessToken);
  },

  /** Rejects with a 404 `SocialApiError` when no one has this nickname. */
  getUserProfileByNickname(accessToken: string, nickname: string) {
    return request<ContactProfile>(`/users/by-nickname/${encodeURIComponent(nickname)}/profile`, accessToken);
  },

  updateCurrentUserProfile(accessToken: string, profile: UpdateCurrentUserProfileRequest) {
    return request<ContactProfile>('/me/profile', accessToken, {
      method: 'PATCH',
      body: JSON.stringify(profile),
    });
  },

  updateCurrentUserStatus(accessToken: string, status: UserStatus) {
    return request<ContactProfile>('/me/profile', accessToken, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  getCurrentUserProfile(accessToken: string) {
    return request<ContactProfile>('/me/profile', accessToken);
  },

  uploadCurrentUserAvatar(accessToken: string, avatar: File) {
    const body = new FormData();
    body.append('avatar', avatar);
    return request<ContactProfile>('/me/profile/avatar', accessToken, { method: 'POST', body });
  },

  removeCurrentUserAvatar(accessToken: string) {
    return request<void>('/me/profile/avatar', accessToken, { method: 'DELETE' });
  },

  listFriends(accessToken: string) {
    return request<FriendsResponse>('/friends', accessToken);
  },

  addFriend(accessToken: string, email: string) {
    return request<void>('/friends', accessToken, {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  addFriendById(accessToken: string, userId: string) {
    return request<void>('/friends', accessToken, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  acceptFriend(accessToken: string, requestId: string) {
    return request<void>(`/friends/${requestId}/accept`, accessToken, { method: 'POST' });
  },

  declineFriend(accessToken: string, requestId: string) {
    return request<void>(`/friends/${requestId}`, accessToken, { method: 'DELETE' });
  },

  /** Withdraws a friend request the viewer sent. */
  cancelFriendRequest(accessToken: string, requestId: string) {
    return request<void>(`/friends/${requestId}`, accessToken, { method: 'DELETE' });
  },

  removeFriend(accessToken: string, friendshipId: string) {
    return request<void>(`/friends/${friendshipId}`, accessToken, { method: 'DELETE' });
  },

  listNotifications(accessToken: string) {
    return request<UserNotification[]>('/notifications', accessToken);
  },

  markNotificationRead(accessToken: string, notificationId: string) {
    return request<void>(`/notifications/${notificationId}/read`, accessToken, { method: 'POST' });
  },

  updatePresence(accessToken: string) {
    return request<void>('/presence', accessToken, { method: 'POST' });
  },

  startConversationCall(accessToken: string, conversationId: string) {
    return request<CallSession>(`/conversations/${conversationId}/call-sessions`, accessToken, {
      method: 'POST',
    });
  },

  getCallSession(accessToken: string, callSessionId: string) {
    return request<CallSessionJoinResponse>(`/call-sessions/${callSessionId}`, accessToken);
  },

  respondToCallSession(accessToken: string, callSessionId: string, accept: boolean) {
    return request<CallSessionResponse>(`/call-sessions/${callSessionId}/respond`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ accept }),
    });
  },

  /**
   * The caller leaves a call. When nobody else is in it, it stops ringing for everyone. `keepalive`
   * lets the request finish while the page closes.
   */
  cancelCallSession(accessToken: string, callSessionId: string, options: { keepalive?: boolean } = {}) {
    return request<void>(`/call-sessions/${callSessionId}/cancel`, accessToken, {
      method: 'POST',
      keepalive: options.keepalive,
    });
  },

  listIncomingCallSessions(accessToken: string) {
    return request<CallSessionNotification[]>('/call-sessions/incoming', accessToken);
  },

  createMeetingRoom(accessToken: string, settings: MeetingRoomSettings) {
    return request<MeetingRoomAccess>('/meeting-rooms', accessToken, {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  },

  getMeetingRoomAccess(roomId: string) {
    return publicRequest<MeetingRoomAccess>(`/meeting-rooms/${encodeURIComponent(roomId)}`);
  },

  checkMeetingRoomPassword(roomId: string, password: string) {
    return publicRequest<void>(`/meeting-rooms/${encodeURIComponent(roomId)}/password`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  updateMeetingRoom(accessToken: string, roomId: string, settings: MeetingRoomSettings) {
    return request<MeetingRoomAccess>(`/meeting-rooms/${encodeURIComponent(roomId)}`, accessToken, {
      method: 'PATCH',
      body: JSON.stringify(settings),
    });
  },

  listMeetingInvitationCandidates(accessToken: string, roomId: string, query = '') {
    const params = new URLSearchParams({ query });
    return request<MeetingInvitationCandidate[]>(
      `/meeting-rooms/${encodeURIComponent(roomId)}/candidates?${params.toString()}`,
      accessToken,
    );
  },

  inviteToMeetingRoom(accessToken: string, roomId: string, userId: string) {
    return request<void>(`/meeting-rooms/${encodeURIComponent(roomId)}/invitations`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  listMeetingSessions(accessToken: string, before?: string) {
    const query = before ? `?${new URLSearchParams({ before }).toString()}` : '';
    return request<MeetingSessionsPage>(`/meeting-sessions${query}`, accessToken);
  },

  getBadges(accessToken: string) {
    return request<BadgeCounts>('/badges', accessToken);
  },

  markMeetingRead(accessToken: string, meetingId: string) {
    return request<void>(`/meeting-sessions/${encodeURIComponent(meetingId)}/read`, accessToken, { method: 'POST' });
  },

  markMeetingUnread(accessToken: string, meetingId: string) {
    return request<void>(`/meeting-sessions/${encodeURIComponent(meetingId)}/unread`, accessToken, { method: 'POST' });
  },

  getMeetingSession(accessToken: string, meetingId: string) {
    return request<MeetingSession>(`/meeting-sessions/${encodeURIComponent(meetingId)}`, accessToken);
  },

  getMeetingRoomSummary(accessToken: string, roomRef: string) {
    return request<MeetingRoomSummary>(`/meeting-sessions/rooms/${encodeURIComponent(roomRef)}/summary`, accessToken);
  },

  /** The meeting chat of the room the user is in, created on first use. Fails with 403 outside the room. */
  openMeetingChat(accessToken: string, roomId: string) {
    return request<Conversation>(`/meeting-rooms/${encodeURIComponent(roomId)}/chat`, accessToken, {
      method: 'POST',
    });
  },

  listMeetingRoomPresence(accessToken: string, roomId: string) {
    return request<MeetingParticipantPresence[]>(
      `/meeting-sessions/rooms/${encodeURIComponent(roomId)}/presence`,
      accessToken,
    );
  },

  getLinkPreview(accessToken: string, url: string) {
    return request<LinkPreview>(`/link-previews?${new URLSearchParams({ url }).toString()}`, accessToken);
  },

  async loadLinkPreviewImage(_accessToken: string, url: string) {
    const response = await sendAuthorizedRequest((accessToken) =>
      fetch(`${API_BASE_URL}/social/link-previews/image?${new URLSearchParams({ url }).toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    );
    if (!response.ok) {
      throw new SocialApiError((await response.text()) || 'Could not load preview image', response.status);
    }
    return response.blob();
  },

  listConversations(accessToken: string) {
    return request<Conversation[]>('/conversations', accessToken);
  },

  /** One conversation with the user's unread count, also a meeting chat, which the list never has. */
  getConversation(accessToken: string, conversationId: string) {
    return request<Conversation>(`/conversations/${conversationId}`, accessToken);
  },

  listSegments(accessToken: string) {
    return request<ChatSegment[]>('/segments', accessToken);
  },

  createSegment(accessToken: string, title: string, conversationIds: string[] = []) {
    return request<ChatSegment>('/segments', accessToken, {
      method: 'POST',
      body: JSON.stringify({ title, conversationIds }),
    });
  },

  renameSegment(accessToken: string, segmentId: string, title: string) {
    return request<void>(`/segments/${segmentId}`, accessToken, { method: 'PATCH', body: JSON.stringify({ title }) });
  },

  deleteSegment(accessToken: string, segmentId: string) {
    return request<void>(`/segments/${segmentId}`, accessToken, { method: 'DELETE' });
  },

  setSegmentConversation(accessToken: string, segmentId: string, conversationId: string, included: boolean) {
    return request<void>(`/segments/${segmentId}/conversations/${conversationId}`, accessToken, {
      method: included ? 'POST' : 'DELETE',
    });
  },

  listGroups(accessToken: string) {
    return request<Conversation[]>('/conversations/groups', accessToken);
  },

  createGroup(accessToken: string, group: CreateGroupRequest) {
    return request<Conversation>('/conversations/groups', accessToken, {
      method: 'POST',
      body: JSON.stringify(group),
    });
  },

  getGroupInfo(accessToken: string, groupId: string) {
    return request<GroupInfo>(`/conversations/groups/${groupId}/info`, accessToken);
  },

  searchGroups(accessToken: string, query: string, offset = 0) {
    const params = new URLSearchParams({ query, offset: String(offset) });
    return request<GroupSearchPage>(`/conversations/groups/search?${params.toString()}`, accessToken);
  },

  /** Checks a password group's password and returns its info, before the person joins it. */
  unlockGroupInfo(accessToken: string, groupId: string, password: string) {
    return request<GroupInfo>(`/conversations/groups/${groupId}/unlock`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  getGroupInfoByCode(accessToken: string, code: string) {
    return request<GroupInfo>('/conversations/groups/code/info', accessToken, {
      method: 'POST',
      body: JSON.stringify({ groupCode: code }),
    });
  },

  listGroupMembers(accessToken: string, groupId: string, offset = 0) {
    return request<GroupMembersPage>(`/conversations/groups/${groupId}/members?offset=${offset}`, accessToken);
  },

  searchGroupCandidates(accessToken: string, groupId: string, query: string, offset = 0) {
    const params = new URLSearchParams({ query, offset: String(offset) });
    return request<GroupCandidatesPage>(
      `/conversations/groups/${groupId}/candidates?${params.toString()}`,
      accessToken,
    );
  },

  inviteToGroup(accessToken: string, groupId: string, userId: string) {
    return request<void>(`/conversations/groups/${groupId}/invitations`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  listGroupInvitations(accessToken: string) {
    return request<GroupInvitation[]>('/conversations/groups/invitations', accessToken);
  },

  acceptGroupInvitation(accessToken: string, invitationId: string, password?: string) {
    return request<Conversation>(`/conversations/groups/invitations/${invitationId}/accept`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  declineGroupInvitation(accessToken: string, invitationId: string) {
    return request<void>(`/conversations/groups/invitations/${invitationId}/decline`, accessToken, {
      method: 'POST',
    });
  },

  joinGroup(accessToken: string, groupId: string, password?: string) {
    return request<Conversation>(`/conversations/groups/${groupId}/join`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  joinGroupByCode(accessToken: string, code: string, password?: string) {
    return request<Conversation>('/conversations/groups/code/join', accessToken, {
      method: 'POST',
      body: JSON.stringify({ groupCode: code, password }),
    });
  },

  leaveGroup(accessToken: string, groupId: string) {
    return request<void>(`/conversations/groups/${groupId}/leave`, accessToken, { method: 'POST' });
  },

  updateGroup(accessToken: string, groupId: string, group: UpdateGroupRequest) {
    return request<Conversation>(`/conversations/groups/${groupId}`, accessToken, {
      method: 'PATCH',
      body: JSON.stringify(group),
    });
  },

  updateGroupPolicy(accessToken: string, groupId: string, policy: UpdateGroupPolicyRequest) {
    return request<Conversation>(`/conversations/groups/${groupId}/policy`, accessToken, {
      method: 'POST',
      body: JSON.stringify(policy),
    });
  },

  deleteGroup(accessToken: string, groupId: string) {
    return request<void>(`/conversations/groups/${groupId}`, accessToken, { method: 'DELETE' });
  },

  uploadGroupAvatar(accessToken: string, groupId: string, avatar: File) {
    const body = new FormData();
    body.append('avatar', avatar);
    return request<Conversation>(`/conversations/groups/${groupId}/avatar`, accessToken, { method: 'POST', body });
  },

  removeGroupAvatar(accessToken: string, groupId: string) {
    return request<void>(`/conversations/groups/${groupId}/avatar`, accessToken, { method: 'DELETE' });
  },

  addGroupMember(accessToken: string, groupId: string, userId: string) {
    return request<Conversation>(`/conversations/groups/${groupId}/members`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  removeGroupMember(accessToken: string, groupId: string, userId: string) {
    return request<void>(`/conversations/groups/${groupId}/members/${userId}`, accessToken, {
      method: 'DELETE',
    });
  },

  updateGroupMemberRole(accessToken: string, groupId: string, userId: string, role: GroupMemberRole) {
    return request<void>(`/conversations/groups/${groupId}/members/${userId}/role`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  },

  openDirectConversation(accessToken: string, userId: string) {
    return request<OpenDirectConversationResponse>(`/conversations/direct/${userId}`, accessToken, {
      method: 'POST',
    });
  },

  hideDirectConversation(accessToken: string, conversationId: string) {
    return request<void>(`/conversations/${conversationId}`, accessToken, { method: 'DELETE' });
  },

  listDirectRequests(accessToken: string) {
    return request<DirectMessageRequest[]>('/conversations/direct/requests', accessToken);
  },

  respondToDirectRequest(accessToken: string, requestId: string, accept: boolean) {
    return request<OpenDirectConversationResponse>(`/conversations/direct/requests/${requestId}/respond`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ accept }),
    });
  },

  listConversationMessages(accessToken: string, conversationId: string, before?: number, limit = 50) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before !== undefined) params.set('before', String(before));
    const query = `?${params.toString()}`;
    return request<ConversationMessagesResponse>(`/conversations/${conversationId}/messages${query}`, accessToken);
  },

  listSharedMedia(accessToken: string, conversationId: string, kind: SharedMediaKind, before?: number) {
    const params = new URLSearchParams({ kind });
    if (before !== undefined) params.set('before', String(before));
    return request<SharedMediaPage>(`/conversations/${conversationId}/shared?${params.toString()}`, accessToken);
  },

  getSharedMediaCounts(accessToken: string, conversationId: string) {
    return request<SharedMediaCounts>(`/conversations/${conversationId}/shared/counts`, accessToken);
  },

  markConversationRead(accessToken: string, conversationId: string) {
    return request<void>(`/conversations/${conversationId}/read`, accessToken, { method: 'POST' });
  },

  /** Reports that every message so far in the user's conversations reached this device. */
  markConversationsDelivered(accessToken: string) {
    return request<void>('/conversations/delivered', accessToken, { method: 'POST' });
  },

  markConversationUnread(accessToken: string, conversationId: string) {
    return request<void>(`/conversations/${conversationId}/unread`, accessToken, { method: 'POST' });
  },

  /** Pins the conversation for the current user. Fails with 409 at the pin limit. */
  pinConversation(accessToken: string, conversationId: string) {
    return request<void>(`/conversations/${conversationId}/pin`, accessToken, { method: 'POST' });
  },

  unpinConversation(accessToken: string, conversationId: string) {
    return request<void>(`/conversations/${conversationId}/unpin`, accessToken, { method: 'POST' });
  },

  createConversationMessage(
    accessToken: string,
    conversationId: string,
    { content, formatted }: MessageBody,
    replyToSequence?: number,
  ) {
    return request<ConversationMessage>(`/conversations/${conversationId}/messages`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ content, formatted, replyToSequence }),
    });
  },

  editConversationMessage(accessToken: string, conversationId: string, sequence: number, body: MessageBody) {
    return request<ConversationMessage>(`/conversations/${conversationId}/messages/${sequence}`, accessToken, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  /** Reports that the reader saw the new text of an edited message. */
  markMessageEditRead(accessToken: string, conversationId: string, sequence: number) {
    return request<void>(`/conversations/${conversationId}/messages/${sequence}/edit/read`, accessToken, {
      method: 'POST',
    });
  },

  createConversationMessageWithAttachments(
    accessToken: string,
    conversationId: string,
    { content, formatted }: MessageBody,
    attachments: File[],
    replyToSequence?: number,
    voiceDetails?: (file: File) => VoiceMessageDetails | undefined,
  ) {
    const body = new FormData();
    body.append('content', content);
    body.append('formatted', String(formatted));
    if (replyToSequence !== undefined) body.append('replyToSequence', String(replyToSequence));
    attachments.forEach((attachment) => {
      body.append('file', attachment);
      // The server reads `voice` as describing the file just before it.
      const voice = voiceDetails?.(attachment);
      if (voice) body.append('voice', JSON.stringify(voice));
    });
    return request<ConversationMessage>(`/conversations/${conversationId}/messages/attachments`, accessToken, {
      method: 'POST',
      body,
    });
  },

  toggleMessageReaction(accessToken: string, conversationId: string, sequence: number, emoji: string) {
    return request<MessageReaction[]>(`/conversations/${conversationId}/messages/${sequence}/reactions`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },
};
