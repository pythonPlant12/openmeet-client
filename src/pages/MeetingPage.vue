<script setup lang="ts">
import { useElementSize, useEventListener, useIntervalFn } from '@vueuse/core';
import { AlertTriangle, ChevronDown } from 'lucide-vue-next';
import { AnimatePresence, motion } from 'motion-v';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import CallAddPeopleCard from '@/components/meeting-page/CallAddPeopleCard.vue';
import CallAudioOutputButton from '@/components/meeting-page/CallAudioOutputButton.vue';
import CallDesktopTopBar from '@/components/meeting-page/CallDesktopTopBar.vue';
import CallPhoneControls from '@/components/meeting-page/CallPhoneControls.vue';
import CallPhoneTopBar from '@/components/meeting-page/CallPhoneTopBar.vue';
import ChatPanel from '@/components/meeting-page/ChatPanel.vue';
import ConnectionErrorDialog from '@/components/meeting-page/ConnectionErrorDialog.vue';
import MeetingCameraPreview from '@/components/meeting-page/MeetingCameraPreview.vue';
import MeetingControls from '@/components/meeting-page/MeetingControls.vue';
import MeetingEntryDialog, { type EntrySettings } from '@/components/meeting-page/MeetingEntryDialog.vue';
import MeetingInviteDialog from '@/components/meeting-page/MeetingInviteDialog.vue';
import MeetingPermissionSheet from '@/components/meeting-page/MeetingPermissionSheet.vue';
import VideoGrid from '@/components/meeting-page/VideoGrid.vue';
import { Expand } from '@/components/ui/expand';
import { LoadingRipple } from '@/components/ui/loading';
import { toast } from '@/components/ui/toast';
import { useActiveSpeaker } from '@/composables/useActiveSpeaker';
import { useAuth } from '@/composables/useAuth';
import { useAvatarCache } from '@/composables/useAvatarCache';
import { useCallControlsVisibility } from '@/composables/useCallControlsVisibility';
import { useCallFormFactor } from '@/composables/useCallFormFactor';
import { useActiveCallLayout } from '@/composables/useCallLayoutState';
import { useCallPopout } from '@/composables/useCallPopout';
import { useConnectionHaptics } from '@/composables/useConnectionHaptics';
import { useFullscreenLock } from '@/composables/useFullscreenLock';
import { useMeetingChat } from '@/composables/useMeetingChat';
import { useMeetingMediaSettings } from '@/composables/useMeetingMediaSettings';
import { useScreenShare } from '@/composables/useScreenShare';
import { useWebrtc } from '@/composables/useWebrtc';
import { MEETING_ACCESS_ERRORS } from '@/config/meeting-access.config';
import { loadCallSettings, needsCameraPreview, saveCallSettings } from '@/lib/call-settings';
import { hasBackCamera, localCameraFacing } from '@/lib/camera-facing';
import { selectCallLayout } from '@/lib/meeting-layout';
import { loadVideoQuality } from '@/lib/video-quality';
import { workspaceReturnRoute } from '@/lib/workspace-return';
import { playHaptic } from '@/services/haptics';
import { showSystemNotification } from '@/services/notifications';
import { type MeetingRoomAccess, SocialApiError, type UserStatus, socialApi } from '@/services/social-api';
import { coverScreenTop } from '@/services/system-bars';
import type { MediaIssue } from '@/services/webrtc-sfu';
import { getServices } from '@/xstate/machines/webrtc/actors';
import type { Participant } from '@/xstate/machines/webrtc/types';

// Lock viewport to prevent scrolling and zooming on mobile
useFullscreenLock();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const meetingId = computed(() => route.params.id as string);
const conversationId = computed(() => {
  const conversation = route.query.conversation;
  return typeof conversation === 'string' && conversation.trim() ? conversation : null;
});
const isConversationCall = computed(() => conversationId.value !== null);

const { isAuthenticated, isCheckingSession, currentUser, accessToken } = useAuth();
const meetingExitRoute = computed(() => (isAuthenticated.value ? '/dashboard' : '/'));

const {
  isIdle,
  isInitializingMedia,
  localStream,
  participantsArray,
  localParticipant,
  localParticipantId,
  localParticipantName,
  roomId: activeRoomId,
  callSessionId: activeCallSessionId,
  isConnected,
  collapse,
  expand,
  connectionState,
  iceConnectionState,
  connectionQuality,
  connectionQualityReason,
  packetLossRatio,
  isReconnecting,
  state,
  error: webrtcError,
  chatMessages,
  hasLoadedChatHistory,
  initMedia,
  joinRoom,
  leaveRoom: endCall,
  toggleParticipantAudio,
  muteParticipant,
  toggleParticipantVideo,
  setCameraEnabled,
  sendChatMessage,
  sendChatReaction,
  retry,
} = useWebrtc();

const { activeSpeakerId, speakingIds, resumeAudioAnalysis } = useActiveSpeaker(participantsArray);
useConnectionHaptics(isReconnecting, connectionState);
const screenShare = useScreenShare();
const popout = useCallPopout();
// Screen shares join as their own participants. Your own share is shown from the local capture, since the
// SFU never sends it back, and every share is labeled with its presenter's name.
const meetingParticipants = computed<Participant[]>(() => {
  const byId = new Map(participantsArray.value.map((participant) => [participant.id, participant]));
  return participantsArray.value.map((participant) => {
    // Your own mute shows as soon as you toggle it, before the call has synced it to your participant.
    if (participant.isLocal && !participant.screenShareOf) return { ...participant, audioEnabled: !isMuted.value };
    if (!participant.screenShareOf) return participant;
    const presenter = byId.get(participant.screenShareOf);
    const name = t('meeting.screenShare.label', { name: presenter?.name ?? participant.name });
    const isOwn = participant.screenShareOf === localParticipantId.value;
    return isOwn && screenShare.stream.value
      ? { ...participant, name, isLocal: true, stream: screenShare.stream.value }
      : { ...participant, name };
  });
});
const participantCount = computed(
  () => participantsArray.value.filter((participant) => !participant.screenShareOf).length,
);
// One banner at a time: joining, then reconnecting, then a poor-quality warning.
const connectionBanner = computed<'joining' | 'reconnecting' | null>(() => {
  if (state.value === 'joiningRoom') return 'joining';
  if (isReconnecting.value && state.value === 'inCall') return 'reconnecting';
  return null;
});
const hasPoorConnection = computed(
  () => connectionQuality.value === 'poor' && state.value === 'inCall' && !connectionBanner.value,
);
const packetLossPercent = computed(() => Math.round((packetLossRatio.value || 0) * 100));
const statusKeys: Record<string, string> = {
  idle: 'meeting.status.idle',
  initializingMedia: 'meeting.status.initializingMedia',
  mediaReady: 'meeting.status.mediaReady',
  joiningRoom: 'meeting.status.joiningRoom',
  inCall: 'meeting.status.inCall',
  endingCall: 'meeting.status.endingCall',
  error: 'meeting.status.error',
  new: 'meeting.status.new',
  connecting: 'meeting.status.connecting',
  checking: 'meeting.status.checking',
  connected: 'meeting.status.connected',
  completed: 'meeting.status.completed',
  disconnected: 'meeting.status.disconnected',
  failed: 'meeting.status.failed',
  closed: 'meeting.status.closed',
};

const statusLabel = (status: string | null | undefined) => {
  if (!status) return t('meeting.none');
  return t(statusKeys[status] ?? 'meeting.status.unknown', { value: status });
};

const isMuted = ref(false);
const isVideoOff = ref(false);
const {
  viewMode,
  pinnedParticipantId,
  togglePin: handleTogglePin,
  setViewMode: handleSetViewMode,
  isFullscreen,
  toggleFullscreen: handleToggleFullscreen,
  setFullscreen,
} = useActiveCallLayout();
const callFormFactor = useCallFormFactor();
// Phones, and desktop windows narrower than the phone breakpoint, get the phone call chrome: a top bar and a
// bottom bar with a drag-up panel. Desktop gets its own top row and controls bar.
const usesPhoneChrome = computed(() => callFormFactor.value !== 'desktop');
// The phone call screen asks to add people while you are alone in the call.
const showsAddPeople = computed(
  () => usesPhoneChrome.value && showsControls.value && participantCount.value <= 1 && inviteMode.value !== 'hidden',
);
// The video area sits between the call screen's top chrome and its controls (and the "Add people" card above
// them); VideoGrid reads these variables. The controls and the card are measured, so the gaps stay exact: the
// video sits 1rem below the top bar and 1rem above the card, and the card sits 0.5rem (its row's bottom padding)
// above the controls. VideoGrid pads the video area by 0.5rem itself.
const phoneControls = ref<InstanceType<typeof CallPhoneControls> | null>(null);
const addPeopleRow = ref<HTMLElement | null>(null);
const { height: addPeopleRowHeight } = useElementSize(addPeopleRow, undefined, { box: 'border-box' });
const phoneControlsHeight = computed(() => {
  const measured = phoneControls.value?.restingHeight ?? 0;
  const tray = measured > 0 ? `${measured}px` : 'calc(var(--meeting-control-size) + 2.25rem)';
  // The bar's gap to the screen bottom, as CallPhoneControls pads it: 18px, or 0.5rem above the home indicator.
  return `calc(max(1.125rem, calc(env(safe-area-inset-bottom) + 0.5rem)) + ${tray})`;
});
const callAreaStyle = computed(() =>
  usesPhoneChrome.value
    ? {
        '--call-area-top': 'calc(env(safe-area-inset-top) + 3.75rem)',
        '--call-controls-height': phoneControlsHeight.value,
        // The top edge of everything at the bottom of the screen: the controls, and the "Add people" card (its row
        // holds the card and the gap under it) while it shows.
        '--call-bottom-chrome': showsAddPeople.value
          ? `calc(${phoneControlsHeight.value} + ${addPeopleRowHeight.value || 64}px)`
          : phoneControlsHeight.value,
        '--call-area-bottom': showsAddPeople.value
          ? `calc(${phoneControlsHeight.value} + ${addPeopleRowHeight.value || 64}px + 0.5rem)`
          : phoneControlsHeight.value,
      }
    : {
        '--call-area-top': 'calc(2.25rem + var(--meeting-control-size))',
        // The controls bar's top edge: 1.5rem from the bottom (1.75rem in full screen, see MeetingControls), plus
        // the tray (the buttons, its padding and border).
        '--call-controls-height': isFullscreen.value
          ? 'calc(var(--meeting-control-size) + 2.25rem + 2px)'
          : 'calc(var(--meeting-control-size) + 2rem + 2px)',
        '--call-bottom-chrome': 'var(--call-controls-height)',
        '--call-area-bottom': 'calc(var(--meeting-control-size) + 3.5rem)',
      },
);
// Banners and the connection details sit in the top row on desktop, and just below the top bar on phones.
const belowTopRowClass = computed(() => (usesPhoneChrome.value ? 'top-[var(--call-area-top)]' : 'top-5'));
const roomName = computed(() => (isConversationCall.value ? t('meeting.callTitle') : meetingId.value));
// The menus show the layout on screen, which follows the call's size and form factor until the person picks one.
// A phone shows a speaker layout with only one other tile as the corner picture, which still counts as Speaker.
const shownViewMode = computed(() => {
  const { kind } = selectCallLayout({
    participants: meetingParticipants.value,
    formFactor: callFormFactor.value,
    viewMode: viewMode.value,
    pinnedParticipantId: pinnedParticipantId.value,
    activeSpeakerId: activeSpeakerId.value,
  });
  if (kind === 'speaker') return 'speaker';
  return kind === 'self-view' && (viewMode.value === 'speaker' || pinnedParticipantId.value) ? 'speaker' : 'grid';
});
const audioAvailable = ref(false);
const videoAvailable = ref(false);
// Why the call has no microphone or camera, such as a refused permission; the button warns and asks again.
const audioIssue = ref<MediaIssue | null>(null);
const videoIssue = ref<MediaIssue | null>(null);
const audioWarning = computed(() => !!audioIssue.value && !audioAvailable.value);
const videoWarning = computed(() => !!videoIssue.value && !videoAvailable.value);
const permissionSheetKind = ref<'audio' | 'video' | null>(null);
const isPermissionSheetOpen = ref(false);
const showConnectionStatus = ref(false);
const showConnectionQualityDetails = ref(false);
const shouldJoinRoom = ref(false);
const pendingRoomId = ref<string | null>(null);
const sfuRoomId = ref<string | null>(null);
const pendingMediaSettings = ref<{ audioEnabled: boolean; videoEnabled: boolean } | null>(null);

const showEntryDialog = ref(false);
const showConnectionError = ref(false);
const participantName = ref<string>('');
const initialDialogName = ref<string>('');
const showNameInput = ref(true);

// Chat state. A call's chat is the conversation it started from, and a signed-in person's meeting chat is the
// room's kept meeting chat (ChatPanel follows the unread count of either). Guests still use the signaling chat.
const isChatOpen = ref(false);
const unreadCount = ref(0);
const conversationUnreadCount = ref(0);
const meetingChat = useMeetingChat({
  roomId: computed(() => sfuRoomId.value ?? meetingId.value),
  accessToken,
  inRoom: computed(() => isAuthenticated.value && !isConversationCall.value && state.value === 'inCall'),
});
const chatConversationId = computed(() => conversationId.value ?? meetingChat.conversationId.value);
const chatUnreadCount = computed(() => (chatConversationId.value ? conversationUnreadCount.value : unreadCount.value));
const observedMessageCount = ref(0);
const isTrackingLiveMessages = ref(false);

// Track unread messages for chat
watch(chatMessages, (messages) => {
  if (!isTrackingLiveMessages.value || messages.length < observedMessageCount.value) {
    observedMessageCount.value = messages.length;
    return;
  }

  const newMessages = messages.slice(observedMessageCount.value);
  observedMessageCount.value = messages.length;
  const messagesFromOthers = newMessages.filter((message) => message.participantId !== localParticipantId.value);

  if (!isChatOpen.value) {
    unreadCount.value += messagesFromOthers.length;
  } else {
    unreadCount.value = 0;
  }

  if (document.hidden && messagesFromOthers.length) {
    showSystemNotification(
      t('notifications.newMessageTitle'),
      {
        body: t('notifications.newMessageBody'),
        icon: '/favicon.svg',
        tag: `openmeet-chat-${meetingId.value}`,
      },
      () => {
        isChatOpen.value = true;
      },
    );
  }
});

watch(
  hasLoadedChatHistory,
  (hasLoaded) => {
    isTrackingLiveMessages.value = hasLoaded;
    observedMessageCount.value = chatMessages.value.length;
  },
  { immediate: true },
);

watch(
  localStream,
  (stream, _, onCleanup) => {
    const observedTracks = new Set<MediaStreamTrack>();
    const updateAvailability = () => readMediaAvailability(stream);
    const observeTrack = (track: MediaStreamTrack) => {
      if (observedTracks.has(track)) return;
      observedTracks.add(track);
      track.addEventListener('ended', updateAvailability);
    };
    const handleAddTrack = (event: MediaStreamTrackEvent) => {
      observeTrack(event.track);
      updateAvailability();
    };

    stream?.getTracks().forEach(observeTrack);
    stream?.addEventListener('addtrack', handleAddTrack);
    stream?.addEventListener('removetrack', updateAvailability);
    updateAvailability();

    onCleanup(() => {
      for (const track of observedTracks) track.removeEventListener('ended', updateAvailability);
      stream?.removeEventListener('addtrack', handleAddTrack);
      stream?.removeEventListener('removetrack', updateAvailability);
    });
  },
  { immediate: true },
);

// Reset unread count when chat is opened
watch(isChatOpen, (isOpen) => {
  if (isOpen) {
    unreadCount.value = 0;
  }
  window.dispatchEvent(new CustomEvent('openmeet:meeting-chat-state', { detail: isOpen }));
});

// App skips message notifications for the conversation whose chat is open in the room.
watch(
  () => (isChatOpen.value ? chatConversationId.value : null),
  (shown) => window.dispatchEvent(new CustomEvent<string | null>('openmeet:room-chat-conversation', { detail: shown })),
);

const hasJoined = computed(() => !!participantName.value && state.value !== 'idle');

// Each other person gets their own copy of your video from the SFU, so auto quality aims lower as the
// meeting grows.
watch(
  [participantCount, () => state.value],
  ([count]) => {
    const otherPeople = Math.max(count - 1, 0);
    getServices().webrtcService?.setAudienceSize(otherPeople);
    screenShare.setAudienceSize(otherPeople);
  },
  { immediate: true },
);

// A rejoin gives this tab a new participant ID, which the old screen share no longer belongs to.
watch(localParticipantId, (current, previous) => {
  if (previous && current !== previous) screenShare.stop();
});

async function handleStartScreenShare() {
  if (!localParticipantId.value) return;
  await screenShare.start({
    roomId: sfuRoomId.value ?? meetingId.value,
    presenterId: localParticipantId.value,
    presenterName: participantName.value,
    password: joinPassword,
  });
  // The share joins as a participant, so the audience size it starts with is set now.
  screenShare.setAudienceSize(Math.max(participantCount.value - 1, 0));
}

// Statuses of registered participants, keyed by participant ID. The server records joins a moment
// after they happen, so a roster change is followed by a short delay before asking again.
const PARTICIPANT_STATUS_POLL_MS = 20_000;
const PARTICIPANT_STATUS_SETTLE_MS = 1_500;
const participantStatuses = ref<Record<string, UserStatus>>({});
// Avatar paths of registered participants; the cache turns them into images, since avatars need the token.
const participantAvatarPaths = ref<Record<string, string>>({});
const avatarCache = useAvatarCache((path) => socialApi.loadAvatar(accessToken.value ?? '', path));
const participantAvatars = computed(() =>
  Object.fromEntries(
    Object.entries(participantAvatarPaths.value).flatMap(([participantId, path]) => {
      const url = avatarCache.urls.value[path];
      return url ? [[participantId, url]] : [];
    }),
  ),
);
let participantStatusTimer: number | undefined;

async function refreshParticipantStatuses() {
  const roomId = sfuRoomId.value ?? meetingId.value;
  if (!isAuthenticated.value || state.value !== 'inCall' || !roomId) return;
  try {
    const presence = await socialApi.listMeetingRoomPresence(accessToken.value ?? '', roomId);
    participantStatuses.value = Object.fromEntries(
      presence.flatMap((entry) => (entry.status ? [[entry.participantId, entry.status]] : [])),
    );
    participantAvatarPaths.value = Object.fromEntries(
      presence.flatMap((entry) => (entry.avatarUrl ? [[entry.participantId, entry.avatarUrl]] : [])),
    );
    void avatarCache.ensure(Object.values(participantAvatarPaths.value));
  } catch (error) {
    // Not recorded yet right after joining; the next roster change or poll tries again.
    if (!(error instanceof SocialApiError && error.status === 404)) {
      console.error('[MeetingRoom] Failed to load participant statuses:', error);
    }
  }
}

useIntervalFn(() => void refreshParticipantStatuses(), PARTICIPANT_STATUS_POLL_MS);

watch([() => participantsArray.value.map((participant) => participant.id).join(','), () => state.value], () => {
  window.clearTimeout(participantStatusTimer);
  participantStatusTimer = window.setTimeout(() => void refreshParticipantStatuses(), PARTICIPANT_STATUS_SETTLE_MS);
});

// Track if we need to send initial media state after joining
const pendingInitialMediaState = ref<{ audioEnabled: boolean; videoEnabled: boolean } | null>(null);

// Redirect to Join Dialog if media initialization fails (permission denied)
watch(
  () => state.value,
  (newState) => {
    if (newState === 'error' && webrtcError.value) {
      console.error('[MeetingRoom] WebRTC error:', webrtcError.value.message);

      // The room refused the join (wrong password, access changed): ask for the password again.
      if (MEETING_ACCESS_ERRORS.includes(webrtcError.value.message)) {
        accessError.value = webrtcError.value.message;
        joinPassword = null;
        participantName.value = '';
        void loadMeetingAccess();
        showEntryDialog.value = true;
        isJoining.value = false;
        return;
      }

      showConnectionError.value = true;
    }
  },
);

watch(
  () => state.value,
  (newState) => {
    if (newState === 'mediaReady') {
      const service = getServices().webrtcService;
      if (service) service.onLocalTrackLost = handleLocalTrackLost;
      refreshMediaAvailability();

      // Apply initial media settings before joining
      if (pendingMediaSettings.value && localStream.value) {
        // A call without a microphone, such as a refused permission, starts muted and listen-only.
        const audioEnabled = pendingMediaSettings.value.audioEnabled && localStream.value.getAudioTracks().length > 0;
        const { videoEnabled } = pendingMediaSettings.value;

        // Apply audio setting
        localStream.value.getAudioTracks().forEach((track) => {
          track.enabled = audioEnabled;
        });
        isMuted.value = !audioEnabled;

        // The camera was already released when media started; its sender stays for turning it on.
        isVideoOff.value = !videoEnabled;

        // Store for sending after joining if not default (both enabled)
        if (!audioEnabled || !videoEnabled) {
          pendingInitialMediaState.value = { audioEnabled, videoEnabled };
        }

        pendingMediaSettings.value = null;
      }

      if (shouldJoinRoom.value && pendingRoomId.value) {
        joinRoom(
          pendingRoomId.value,
          participantName.value,
          joinPassword ?? undefined,
          isConversationCall.value && conversationId.value
            ? { callSessionId: meetingId.value, conversationId: conversationId.value }
            : undefined,
        );
        shouldJoinRoom.value = false;
      }
    }

    // Send initial media state to other participants after joining
    if (newState === 'inCall') {
      if (!hasPlayedJoinedHaptic) {
        hasPlayedJoinedHaptic = true;
        playHaptic('success');
      }
      if (pendingInitialMediaState.value && localParticipantId.value) {
        const { audioEnabled, videoEnabled } = pendingInitialMediaState.value;
        toggleParticipantAudio(localParticipantId.value, audioEnabled);
        toggleParticipantVideo(localParticipantId.value, videoEnabled);
        pendingInitialMediaState.value = null;
      }
    }
  },
);

// Show connection error dialog when the peer connection reaches a terminal failure.
watch(connectionState, (newState) => {
  if (newState === 'failed') {
    showConnectionError.value = true;
  }
});

watch(connectionQuality, (newQuality) => {
  if (newQuality === 'good') {
    showConnectionQualityDetails.value = false;
  }
});

let hasInitializedMeeting = false;

// The route shows the call that is already active: the call screen expands over it without re-joining.
const isActiveCallRoute = computed(
  () =>
    isConnected.value &&
    (activeCallSessionId.value === meetingId.value ||
      (!activeCallSessionId.value && activeRoomId.value === meetingId.value)),
);

function resumeActiveCall() {
  sfuRoomId.value = activeRoomId.value;
  participantName.value = localParticipantName.value;
  showNameInput.value = false;
  isMuted.value = !(localParticipant.value?.audioEnabled ?? true);
  isVideoOff.value = !(localParticipant.value?.videoEnabled ?? false);
  hasPlayedJoinedHaptic = true;
  const service = getServices().webrtcService;
  if (service) service.onLocalTrackLost = handleLocalTrackLost;
  refreshMediaAvailability();
  expand();
}

const initializeMeeting = async () => {
  if (hasInitializedMeeting) return;
  hasInitializedMeeting = true;

  if (isAuthenticated.value && isActiveCallRoute.value) {
    resumeActiveCall();
    return;
  }
  // A different room while a call is active: that call ends first (the workspace asks before coming here).
  if (isConnected.value) {
    screenShare.stop();
    endCall();
  }

  if (isConversationCall.value) {
    const token = accessToken.value;
    if (!isAuthenticated.value || !token) {
      await router.replace('/login');
      return;
    }

    try {
      // Callers already accepted when they start the session; invitees accept here.
      try {
        sfuRoomId.value = (await socialApi.getCallSession(token, meetingId.value)).roomId;
      } catch {
        const response = await socialApi.respondToCallSession(token, meetingId.value, true);
        if (!response.accepted || !response.roomId) {
          throw new Error('Call session was not accepted');
        }
        sfuRoomId.value = response.roomId;
      }
    } catch (error) {
      console.error('[MeetingRoom] Failed to join conversation call:', error);
      await router.replace('/dashboard');
      return;
    }
  }

  if (!isConversationCall.value) await loadMeetingAccess();

  // Signed-in people and guests who already gave their name enter directly. Only a missing name or a room
  // password needs asking first.
  const name = isAuthenticated.value
    ? currentUser.value?.name || t('meeting.fallbackUser')
    : (sessionStorage.getItem('participantName') ?? '');
  initialDialogName.value = name;
  showNameInput.value = !isAuthenticated.value;

  const access = isConversationCall.value ? null : meetingAccess.value;
  const needsAsking = !name || !!access?.requiresPassword || (!!access && !access.canJoin);
  if (needsAsking) {
    showEntryDialog.value = true;
    return;
  }
  enterCall(name);
};

watch(isCheckingSession, (checking) => {
  if (!checking) {
    void initializeMeeting();
  }
});

// A caller who leaves a call nobody else is in, including before joining it, stops it ringing for
// everyone. The server ignores the request from anyone else, or while someone is still in the call.
// The call ID is kept from when the page opened: by unmount the route already shows the next page.
const openedCallSessionId = isConversationCall.value ? meetingId.value : null;

// Once the call is joined, the active call's owner (the app shell) stops the ringing when the call ends.
function cancelRingingCall(keepalive = false) {
  const token = accessToken.value;
  if (!openedCallSessionId || !token || activeCallSessionId.value === openedCallSessionId) return;
  socialApi
    .cancelCallSession(token, openedCallSessionId, { keepalive })
    .catch((error) => console.error('[MeetingRoom] Failed to stop the call ringing:', error));
}

const handlePageHide = () => cancelRingingCall(true);

onMounted(() => {
  window.addEventListener('openmeet:close-meeting-chat', closeMeetingChat);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('keydown', handleFullscreenKeydown);
  if (!isCheckingSession.value) {
    void initializeMeeting();
  }
});

onUnmounted(() => {
  window.clearTimeout(participantStatusTimer);
  window.removeEventListener('openmeet:close-meeting-chat', closeMeetingChat);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('keydown', handleFullscreenKeydown);
  coverScreenTop('call', false);
  document.documentElement.classList.remove('meeting-immersive');
  window.dispatchEvent(new CustomEvent<boolean>('openmeet:meeting-fullscreen', { detail: false }));
  window.dispatchEvent(new CustomEvent<boolean>('openmeet:meeting-call-chrome', { detail: false }));
  cancelRingingCall();
  window.dispatchEvent(new CustomEvent('openmeet:meeting-chat-state', { detail: false }));
  window.dispatchEvent(new CustomEvent<string | null>('openmeet:room-chat-conversation', { detail: null }));
  // Guests have no workspace to collapse into, so for them leaving the screen still ends the call.
  if (!isAuthenticated.value) {
    screenShare.stop();
    endCall();
  }
});

function handleCollapse() {
  collapse();
  void router.push(workspaceReturnRoute());
}

// The call popout belongs to the signed-in active call (ActiveCallHost), like the mini call.
const canPopOut = computed(() => isAuthenticated.value && popout.canPopOut);
// Like the float button, popping the call out collapses it and returns to the workspace; the popout shows it.
async function handleTogglePopout() {
  if (popout.isOpen.value) {
    popout.close();
    return;
  }
  await popout.open();
  if (popout.isOpen.value) handleCollapse();
}
// The popout's microphone and camera buttons act on the call directly, so the controls here follow them. Someone
// else can mute you for everyone at any time, so a mute always reaches the controls.
watch(
  () => [localParticipant.value?.audioEnabled, localParticipant.value?.videoEnabled] as const,
  ([audioEnabled, videoEnabled]) => {
    if (audioEnabled === false) isMuted.value = true;
    if (!popout.isOpen.value) return;
    if (audioEnabled !== undefined) isMuted.value = !audioEnabled;
    if (videoEnabled !== undefined) isVideoOff.value = !videoEnabled;
  },
);

function closeMeetingChat() {
  isChatOpen.value = false;
}

// Room access: who may join a hosted meeting, checked before media starts so a refusal keeps the dialog.
const meetingAccess = ref<MeetingRoomAccess | null>(null);
const accessError = ref('');
const isJoining = ref(false);
const isInviteOpen = ref(false);
let joinPassword: string | null = null;
const inviteMode = computed<'enabled' | 'signedOut' | 'hidden'>(() => {
  if (isConversationCall.value) return 'hidden';
  return isAuthenticated.value ? 'enabled' : 'signedOut';
});

async function loadMeetingAccess() {
  try {
    meetingAccess.value = await socialApi.getMeetingRoomAccess(meetingId.value);
  } catch (error) {
    // The server enforces access on join anyway; without the check the dialog simply asks nothing extra.
    console.error('[MeetingRoom] Failed to load meeting access:', error);
  }
}

const handleEntry = async (settings: EntrySettings) => {
  accessError.value = '';
  if (!isConversationCall.value && settings.password !== undefined) {
    isJoining.value = true;
    try {
      await socialApi.checkMeetingRoomPassword(meetingId.value, settings.password);
      joinPassword = settings.password;
    } catch (error) {
      accessError.value = error instanceof SocialApiError ? error.message : t('meeting.join.accessFailed');
      return;
    } finally {
      isJoining.value = false;
    }
  }
  enterCall(settings.name);
};

let hasPlayedJoinedHaptic = false;

// Every meeting and call starts the same way: one capture asks for microphone and camera permission, the saved
// devices and mic state come back, and the camera always starts off.
function enterCall(name: string) {
  void resumeAudioAnalysis().catch(() => undefined);
  participantName.value = name;
  showEntryDialog.value = false;
  hasPlayedJoinedHaptic = false;

  const saved = loadCallSettings();
  pendingMediaSettings.value = { audioEnabled: saved.micOn, videoEnabled: false };

  if (meetingId.value) {
    // In SFU architecture, everyone just "joins" the room
    shouldJoinRoom.value = true;
    pendingRoomId.value = sfuRoomId.value ?? meetingId.value;
  }

  if (!isIdle.value) {
    retry();
  }

  initMedia(participantName.value, {
    audioDeviceId: saved.microphoneId,
    videoDeviceId: saved.cameraId,
    videoQuality: loadVideoQuality(),
    cameraOff: true,
  });
}

const handleCancelJoin = () => {
  router.push(meetingExitRoute.value);
};

const handleToggleMute = () => {
  if (!localStream.value || !localParticipantId.value) return;

  const audioTracks = localStream.value.getAudioTracks();
  const newMutedState = !isMuted.value;

  audioTracks.forEach((track) => {
    track.enabled = !newMutedState;
  });

  isMuted.value = newMutedState;
  saveCallSettings({ micOn: !newMutedState });
  toggleParticipantAudio(localParticipantId.value, !newMutedState);
};

let isTogglingCamera = false;
const isCameraPreviewOpen = ref(false);

const handleToggleVideo = () => {
  if (!localStream.value || !localParticipantId.value) return;
  // The first camera turn-on on this device shows the camera preview first.
  if (isVideoOff.value && needsCameraPreview()) {
    isCameraPreviewOpen.value = true;
    return;
  }
  void setCamera(isVideoOff.value);
};

// Turning the camera on from the camera preview sends the track it already shows.
function handleCameraPreviewConfirm(track: MediaStreamTrack | null) {
  if (track) void setCamera(true, track);
}

async function setCamera(turnOn: boolean, capturedTrack?: MediaStreamTrack) {
  if (!localParticipantId.value || isTogglingCamera) {
    capturedTrack?.stop();
    return;
  }
  isTogglingCamera = true;
  try {
    await setCameraEnabled(turnOn, capturedTrack);
  } catch (error) {
    console.error('[MeetingRoom] Failed to toggle the camera:', error);
    toast({
      title: t('meeting.controls.cameraFailed'),
      description: error instanceof Error ? error.message : undefined,
      variant: 'destructive',
    });
    return;
  } finally {
    isTogglingCamera = false;
  }

  isVideoOff.value = !turnOn;
  refreshMediaAvailability();
  if (localParticipantId.value) toggleParticipantVideo(localParticipantId.value, turnOn);
}

const handleToggleStats = () => {
  showConnectionStatus.value = !showConnectionStatus.value;
};

const handleToggleChat = () => {
  if (isChatOpen.value) {
    isChatOpen.value = false;
    return;
  }

  // Let a menu selection finish before mounting the non-modal sheet so the
  // selection's pointer event is not mistaken for an outside interaction.
  window.setTimeout(() => {
    isChatOpen.value = true;
  });
};

// Full screen works in grid and speaker view alike: only the media shows, on a near-black background. It stays
// inside the page and never asks the browser for the display's full screen. The call controls (top bar, controls,
// and full name tags) hide after 3 s without mouse movement on desktop in full screen, and on a swipe down on a
// phone. Out of full screen on desktop they stay. Full screen belongs to the active call's layout, so the call
// screen comes back from the popout or the always-on-top window as it was left.
const callControls = useCallControlsVisibility(computed(() => !usesPhoneChrome.value && isFullscreen.value));
const showsControls = callControls.shown;

// Full screen starts with only the media. On desktop moving the mouse brings the controls back; on a phone a swipe up
// does, and a swipe down hides them again.
watch(
  isFullscreen,
  (fullscreen) => {
    if (fullscreen) callControls.hide();
    else callControls.show();
  },
  { immediate: true },
);

// In the OpenMeet app, a full screen call on a phone in portrait covers the whole screen, around the notch too
// (the home indicator area is always covered); the rest of the call stays below the status bar.
const coversSystemBars = computed(() => isFullscreen.value && callFormFactor.value === 'phone-portrait');
watch(coversSystemBars, (covers) => coverScreenTop('call', covers), { immediate: true });

function handleVideoSwipe(direction: 'up' | 'down') {
  if (!usesPhoneChrome.value || !isFullscreen.value) return;
  if (direction === 'up' && !showsControls.value) {
    callControls.show();
    playHaptic('selection');
  } else if (direction === 'down' && showsControls.value) {
    callControls.hide();
    playHaptic('selection');
  }
}

// Hiding your own tile is a per-device view choice; your camera keeps reaching the others.
const showOwnCamera = ref(loadCallSettings().showOwnCamera);
function toggleOwnCamera() {
  showOwnCamera.value = !showOwnCamera.value;
  saveCallSettings({ showOwnCamera: showOwnCamera.value });
}

// The top bar's camera flip turns between the selfie camera and the back camera of a phone. It shows only where a
// back camera exists; the camera list has names and facings once the camera is allowed, so it is read again when
// the camera turns on or a camera comes or goes.
const cameraSettings = useMeetingMediaSettings('video');
const canFlipCamera = computed(
  () => localCameraFacing.value === 'environment' || hasBackCamera(cameraSettings.devices.value),
);
watch(
  () => hasJoined.value && !isVideoOff.value,
  (cameraOn) => {
    if (cameraOn) void cameraSettings.refresh();
  },
  { immediate: true },
);
useEventListener(
  () => navigator.mediaDevices,
  'devicechange',
  () => void cameraSettings.refresh(),
);

let isFlippingCamera = false;
async function flipCamera() {
  const service = getServices().webrtcService;
  if (!service || isFlippingCamera) return;
  isFlippingCamera = true;
  try {
    const issue = await service.flipCamera();
    refreshMediaAvailability();
    if (issue === 'denied') {
      permissionSheetKind.value = 'video';
      isPermissionSheetOpen.value = true;
    } else if (issue) {
      toast({ title: t('meeting.controls.flipCameraFailed'), variant: 'destructive' });
    } else {
      playHaptic('light');
      const cameraId = service.getActiveDeviceId('video');
      if (cameraId) saveCallSettings({ cameraId });
    }
  } finally {
    isFlippingCamera = false;
  }
}

// The call screen draws its own bars on phones and on desktop alike, so the navbar steps aside while it shows.
watch(
  hasJoined,
  (joined) => window.dispatchEvent(new CustomEvent<boolean>('openmeet:meeting-call-chrome', { detail: joined })),
  { immediate: true },
);

// The call screen is always dark. Menus, the chat, and the camera preview open in portals outside the page, so the
// dark theme for them hangs off the document.
watch(hasJoined, (joined) => document.documentElement.classList.toggle('meeting-immersive', joined), {
  immediate: true,
});

watch(
  isFullscreen,
  (fullscreen) => window.dispatchEvent(new CustomEvent<boolean>('openmeet:meeting-fullscreen', { detail: fullscreen })),
  { immediate: true },
);

// Escape first closes an open menu, chat, or dialog; only with none open does it leave full screen.
function handleFullscreenKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !isFullscreen.value || event.defaultPrevented) return;
  if (document.querySelector('[role="menu"], [role="dialog"]')) return;
  setFullscreen(false);
}

// A device switch swaps tracks without the browser's track events, so availability is read again.
function refreshMediaAvailability() {
  readMediaAvailability(localStream.value);
}

function readMediaAvailability(stream: MediaStream | null | undefined) {
  const service = getServices().webrtcService;
  audioAvailable.value = stream?.getAudioTracks().some((track) => track.readyState === 'live') ?? false;
  videoAvailable.value = hasCamera(stream);
  audioIssue.value = service?.getMediaIssue('audio') ?? null;
  videoIssue.value = service?.getMediaIssue('video') ?? null;
}

// Tapping a warning asks for the microphone or camera again. A permanently refused permission shows how to allow
// it instead, since the browser would refuse without a prompt.
async function handleRequestAccess(kind: 'audio' | 'video') {
  const service = getServices().webrtcService;
  if (!service) return;
  const issue = await service.requestMedia(kind);
  refreshMediaAvailability();
  if (issue === 'denied') {
    permissionSheetKind.value = kind;
    isPermissionSheetOpen.value = true;
    return;
  }
  if (issue) {
    toast({
      title: t(kind === 'audio' ? 'meeting.permission.unavailableMicrophone' : 'meeting.permission.unavailableCamera'),
      variant: 'destructive',
    });
    return;
  }
  // Allowing a medium is asking to use it, so it turns on.
  if (kind === 'audio') {
    isMuted.value = false;
    saveCallSettings({ micOn: true });
    if (localParticipantId.value) toggleParticipantAudio(localParticipantId.value, true);
  } else {
    isVideoOff.value = false;
    if (localParticipantId.value) toggleParticipantVideo(localParticipantId.value, true);
  }
}

// A revoked permission or an unplugged device stops the track; the others see it off and the button warns.
function handleLocalTrackLost(kind: 'audio' | 'video') {
  playHaptic('warning');
  refreshMediaAvailability();
  if (kind === 'audio') isMuted.value = true;
  else isVideoOff.value = true;
  if (localParticipantId.value) {
    if (kind === 'audio') toggleParticipantAudio(localParticipantId.value, false);
    else toggleParticipantVideo(localParticipantId.value, false);
  }
}

// A camera turned off has no live track, but it is still there to turn back on.
function hasCamera(stream: MediaStream | null | undefined) {
  const live = stream?.getVideoTracks().some((track) => track.readyState === 'live') ?? false;
  return live || (getServices().webrtcService?.hasCamera() ?? false);
}

const handleSendMessage = (message: string, replyToId?: number) => {
  playHaptic('light');
  sendChatMessage(message, replyToId);
};

const handleChatReaction = (messageId: number, emoji: string) => {
  playHaptic('selection');
  sendChatReaction(messageId, emoji);
};

const handleEndCall = () => {
  screenShare.stop();
  endCall();
  router.push(meetingExitRoute.value);
};

const handleGoHome = () => {
  showConnectionError.value = false;
  screenShare.stop();
  endCall();
  router.push('/');
};

const handleReconnect = () => {
  window.location.reload();
};
</script>

<template>
  <div
    class="relative h-[calc(100dvh-84px)] overflow-hidden px-3 pb-3 pt-0 sm:px-5 sm:pb-3 sm:pt-0"
    :class="
      hasJoined
        ? ['call-screen-dark !fixed inset-0 !h-auto', isFullscreen ? 'bg-[#0B0F10]' : 'bg-harbor-app']
        : 'bg-harbor-surface'
    "
    :data-fullscreen="isFullscreen ? 'true' : undefined"
    :style="callAreaStyle"
  >
    <div
      v-if="isCheckingSession"
      class="marketing-font h-full bg-harbor-ink flex items-center justify-center text-harbor-hover"
    >
      <div class="text-center">
        <LoadingRipple size="lg" class="mb-4 text-harbor-faint" />
        <p class="text-harbor-line">{{ t('meeting.checkingAuth') }}</p>
      </div>
    </div>

    <div
      v-if="!hasJoined && !isCheckingSession"
      class="fixed inset-0 overflow-hidden bg-harbor-surface"
      aria-hidden="true"
    >
      <div class="absolute -left-28 top-16 size-96 rounded-full bg-harbor-faint/45 blur-3xl" />
      <div class="absolute -right-24 bottom-0 size-80 rounded-full bg-harbor-avatar/65 blur-3xl" />
      <div class="absolute inset-x-8 top-10 h-px bg-harbor-faint/50" />
    </div>

    <MeetingEntryDialog
      v-if="showEntryDialog"
      open
      :meeting-id="meetingId"
      :initial-name="initialDialogName"
      :show-name-input="showNameInput"
      :access="isConversationCall ? null : meetingAccess"
      :access-error="accessError"
      :joining="isJoining"
      @join="handleEntry"
      @cancel="handleCancelJoin"
    />

    <div v-if="hasJoined && !isCheckingSession" class="marketing-font h-full text-harbor-ink flex flex-col">
      <Transition name="call-controls-top">
        <CallPhoneTopBar
          v-if="usesPhoneChrome && showsControls"
          :room-name="roomName"
          :can-collapse="isAuthenticated"
          :can-flip-camera="!isVideoOff && canFlipCamera"
          :can-pop-out="canPopOut"
          :is-popped-out="popout.isOpen.value"
          :meeting-id="meetingId"
          :invite-mode="inviteMode"
          :is-chat-open="isChatOpen"
          :unread-count="chatUnreadCount"
          @toggle-chat="handleToggleChat"
          @collapse="handleCollapse"
          @open-panel="phoneControls?.open()"
          @flip-camera="flipCamera"
          @toggle-pop-out="handleTogglePopout"
          @invite="isInviteOpen = true"
        >
          <template #audio-output><CallAudioOutputButton /></template>
        </CallPhoneTopBar>
      </Transition>
      <Transition name="call-controls-top">
        <CallDesktopTopBar
          v-if="!usesPhoneChrome && showsControls"
          :room-name="roomName"
          :can-collapse="isAuthenticated"
          :can-pop-out="canPopOut"
          :is-popped-out="popout.isOpen.value"
          :is-chat-open="isChatOpen"
          :unread-count="chatUnreadCount"
          @toggle-chat="handleToggleChat"
          @collapse="handleCollapse"
          @toggle-pop-out="handleTogglePopout"
        />
      </Transition>

      <!-- Motion animates `transform`, which would replace a translate-based centering, so a full-width row centers it.
           Phones place it below the top bar. -->
      <div
        v-if="!isFullscreen"
        class="pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4"
        :class="belowTopRowClass"
      >
        <AnimatePresence>
          <motion.div
            v-if="connectionBanner"
            :key="connectionBanner"
            data-testid="connection-banner"
            :data-banner="connectionBanner"
            role="status"
            :initial="{ opacity: 0, y: -8 }"
            :animate="{ opacity: 1, y: 0 }"
            :exit="{ opacity: 0, y: -8 }"
            class="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-full border px-4 py-2 text-center text-sm font-semibold shadow-lg"
            :class="
              connectionBanner === 'reconnecting'
                ? 'border-harbor-danger/25 bg-harbor-danger-soft text-harbor-danger-strong'
                : 'border-harbor-line bg-harbor-surface text-harbor-ink-soft'
            "
          >
            <LoadingRipple
              size="sm"
              class="shrink-0"
              :class="connectionBanner === 'reconnecting' ? 'text-harbor-danger' : 'text-harbor-accent'"
            />
            {{ t(connectionBanner === 'reconnecting' ? 'meeting.reconnecting' : 'meeting.joiningCall') }}
          </motion.div>
        </AnimatePresence>
      </div>

      <button
        v-if="hasPoorConnection && !isFullscreen"
        type="button"
        :class="belowTopRowClass"
        class="fixed left-1/2 z-50 w-[calc(100%-3.5rem)] max-w-md -translate-x-1/2 rounded-xl border border-harbor-danger/25 bg-harbor-danger-soft px-4 py-3 text-left text-sm text-harbor-danger-strong shadow-lg"
        data-testid="connection-quality-warning"
        @click="showConnectionQualityDetails = !showConnectionQualityDetails"
      >
        <div class="flex items-center gap-3">
          <span class="rounded-full bg-white/75 p-1.5 text-harbor-danger">
            <AlertTriangle class="h-4 w-4" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="font-semibold text-harbor-danger-strong">{{ t('meeting.poorConnection') }}</span>
              <span class="rounded-full bg-harbor-danger px-2 py-0.5 text-xs font-medium text-white">
                {{ t('meeting.warning') }}
              </span>
            </div>
            <Expand :open="showConnectionQualityDetails">
              <p class="mt-1 text-xs text-harbor-danger-strong">
                {{ connectionQualityReason || t('meeting.mediaWarning') }}
                <span v-if="packetLossPercent > 0">
                  {{ t('meeting.packetLoss', { percent: packetLossPercent }) }}
                </span>
              </p>
            </Expand>
          </div>
          <ChevronDown
            class="h-4 w-4 shrink-0 text-harbor-danger-strong transition-transform"
            :class="{ 'rotate-180': showConnectionQualityDetails }"
          />
        </div>
      </button>

      <!-- Debug Info Panel -->
      <div
        v-if="showConnectionStatus && !isFullscreen"
        class="fixed right-7 top-[var(--call-area-top)] z-50 space-y-1 rounded-lg border border-harbor-line bg-harbor-hover p-3 text-xs text-harbor-ink shadow-lg sm:right-9"
      >
        <div class="flex items-center gap-2">
          <span class="text-harbor-icon">{{ t('meeting.state') }}</span>
          <span class="font-mono text-harbor-accent">{{ statusLabel(String(state)) }}</span>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-harbor-icon">{{ t('meeting.connection') }}</span>
          <span
            class="font-mono"
            :class="{
              'text-harbor-accent': connectionState === 'connected',
              'text-harbor-danger':
                connectionState === 'connecting' || connectionState === 'failed' || connectionState === 'disconnected',
              'text-harbor-icon': !connectionState,
            }"
          >
            {{ statusLabel(connectionState) }}
          </span>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-harbor-icon">{{ t('meeting.ice') }}</span>
          <span
            class="font-mono"
            :class="{
              'text-harbor-accent': iceConnectionState === 'connected' || iceConnectionState === 'completed',
              'text-harbor-danger':
                iceConnectionState === 'checking' ||
                iceConnectionState === 'new' ||
                iceConnectionState === 'failed' ||
                iceConnectionState === 'disconnected',
              'text-harbor-icon': !iceConnectionState,
            }"
          >
            {{ statusLabel(iceConnectionState) }}
          </span>
        </div>
        <div class="flex items-center gap-2 pt-1 border-t border-harbor-line">
          <span class="text-harbor-icon">{{ t('meeting.participants') }}</span>
          <span class="font-mono text-harbor-accent font-bold">{{ participantCount }}</span>
        </div>
      </div>

      <div v-if="isInitializingMedia" class="flex-1 flex items-center justify-center">
        <div class="text-center">
          <LoadingRipple size="lg" class="mb-4 text-harbor-accent" />
          <p class="text-harbor-ink-soft">{{ t('meeting.settingUpMedia') }}</p>
        </div>
      </div>

      <div v-else class="flex-1 flex flex-col">
        <VideoGrid
          :active-speaker-id="activeSpeakerId"
          :speaking-ids="speakingIds"
          :participants="meetingParticipants"
          :pinned-participant-id="pinnedParticipantId"
          :participant-statuses="participantStatuses"
          :participant-avatars="participantAvatars"
          :view-mode="viewMode"
          :fullscreen="isFullscreen"
          :controls-shown="isFullscreen && showsControls"
          :controls-hidden="!showsControls"
          :hide-own-camera="!showOwnCamera"
          @toggle-pin="handleTogglePin"
          @show-grid="handleSetViewMode('grid')"
          @toggle-fullscreen="handleToggleFullscreen"
          @toggle-microphone="handleToggleMute"
          @mute-for-everyone="muteParticipant"
          @swipe="handleVideoSwipe"
        />

        <Transition name="meeting-controls">
          <div
            v-if="showsAddPeople"
            ref="addPeopleRow"
            class="pointer-events-none fixed inset-x-0 bottom-[var(--call-controls-height)] z-40 flex justify-center px-4 pb-2"
          >
            <CallAddPeopleCard alone @invite="isInviteOpen = true" />
          </div>
        </Transition>
        <Transition name="meeting-controls">
          <CallPhoneControls
            ref="phoneControls"
            v-if="usesPhoneChrome"
            v-show="showsControls"
            :audio-available="audioAvailable"
            :video-available="videoAvailable"
            :is-muted="isMuted"
            :is-video-off="isVideoOff"
            :can-present="screenShare.isSupported"
            :show-own-camera="showOwnCamera"
            :audio-warning="audioWarning"
            :video-warning="videoWarning"
            :participants="meetingParticipants"
            :pinned-participant-id="pinnedParticipantId"
            :view-mode="shownViewMode"
            :meeting-id="meetingId"
            :invite-mode="inviteMode"
            :is-presenting="!!screenShare.session.value"
            :show-connection-status="showConnectionStatus"
            @toggle-mute="handleToggleMute"
            @toggle-video="handleToggleVideo"
            @request-access="handleRequestAccess"
            @preview-camera="isCameraPreviewOpen = true"
            @end-call="handleEndCall"
            @media-changed="refreshMediaAvailability"
            @start-screen-share="handleStartScreenShare"
            @stop-screen-share="screenShare.stop()"
            @toggle-own-camera="toggleOwnCamera"
            @set-view-mode="handleSetViewMode"
            @toggle-pin="handleTogglePin"
            @invite="isInviteOpen = true"
            @toggle-stats="handleToggleStats"
          />
          <MeetingControls
            v-else
            v-show="showsControls"
            dark
            :audio-available="audioAvailable"
            :is-muted="isMuted"
            :is-video-off="isVideoOff"
            :meeting-id="meetingId"
            :show-connection-status="showConnectionStatus"
            :video-available="videoAvailable"
            :audio-warning="audioWarning"
            :video-warning="videoWarning"
            :invite-mode="inviteMode"
            :can-present="screenShare.isSupported"
            :is-presenting="!!screenShare.session.value"
            :participants="meetingParticipants"
            :pinned-participant-id="pinnedParticipantId"
            :view-mode="shownViewMode"
            :fullscreen="isFullscreen"
            @toggle-fullscreen="handleToggleFullscreen"
            @set-view-mode="handleSetViewMode"
            @toggle-pin="handleTogglePin"
            @start-screen-share="handleStartScreenShare"
            @stop-screen-share="screenShare.stop()"
            @toggle-mute="handleToggleMute"
            @toggle-video="handleToggleVideo"
            @toggle-stats="handleToggleStats"
            @end-call="handleEndCall"
            @invite="isInviteOpen = true"
            @media-changed="refreshMediaAvailability"
            @request-access="handleRequestAccess"
            @preview-camera="isCameraPreviewOpen = true"
          />
        </Transition>
      </div>

      <!-- Chat Panel -->
      <ChatPanel
        v-model:open="isChatOpen"
        :conversation-id="chatConversationId"
        :access-token="accessToken"
        :local-user-id="currentUser?.id ?? null"
        :room-id="sfuRoomId ?? meetingId"
        :messages="chatMessages"
        :local-participant-id="localParticipantId"
        @send="handleSendMessage"
        @react="handleChatReaction"
        @unread-count="conversationUnreadCount = $event"
      />
    </div>

    <MeetingCameraPreview
      v-if="isCameraPreviewOpen"
      v-model:open="isCameraPreviewOpen"
      :camera-on="!isVideoOff"
      :phone="usesPhoneChrome"
      @confirm="handleCameraPreviewConfirm"
    />

    <MeetingPermissionSheet
      v-if="permissionSheetKind"
      v-model:open="isPermissionSheetOpen"
      :kind="permissionSheetKind"
    />

    <MeetingInviteDialog
      v-if="inviteMode !== 'hidden'"
      v-model:open="isInviteOpen"
      :phone="usesPhoneChrome"
      :guest="inviteMode === 'signedOut'"
      :room-id="meetingId"
      :access="meetingAccess"
      @access-updated="meetingAccess = $event"
    />

    <!-- Connection Error Dialog -->
    <ConnectionErrorDialog
      :open="showConnectionError"
      :connection-state="connectionState"
      :error-message="webrtcError?.message"
      @leave="handleGoHome"
      @reload="handleReconnect"
      @close="showConnectionError = false"
    />
  </div>
</template>

<style>
/* The call controls slide out towards their edge and fade: the bottom bar down, the top bar up. */
.meeting-controls-enter-active,
.meeting-controls-leave-active,
.call-controls-top-enter-active,
.call-controls-top-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}

.meeting-controls-enter-from,
.meeting-controls-leave-to {
  opacity: 0;
  transform: translateY(1.25rem);
}

.call-controls-top-enter-from,
.call-controls-top-leave-to {
  opacity: 0;
  transform: translateY(-1.25rem);
}

@media (prefers-reduced-motion: reduce) {
  .meeting-controls-enter-active,
  .meeting-controls-leave-active,
  .call-controls-top-enter-active,
  .call-controls-top-leave-active {
    transition: none;
  }
}
</style>
