<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import CallAudio from '@/components/meeting-page/CallAudio.vue';
import CallPopout from '@/components/meeting-page/CallPopout.vue';
import MiniCall from '@/components/meeting-page/MiniCall.vue';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast/store';
import { useAuth } from '@/composables/useAuth';
import { useActiveCallLayout } from '@/composables/useCallLayoutState';
import { useCallPopout } from '@/composables/useCallPopout';
import { useConnectionWarning } from '@/composables/useConnectionWarning';
import { useScreenShare } from '@/composables/useScreenShare';
import { useWebrtc } from '@/composables/useWebrtc';
import { needsCameraPreview, saveCallSettings } from '@/lib/call-settings';
import { answerLeaveCallPrompt, askToLeaveActiveCall, leaveCallPrompt } from '@/lib/leave-call-prompt';
import { leavesActiveCall } from '@/lib/live-call';
import { lastWorkspaceRoute, workspaceReturnRoute } from '@/lib/workspace-return';
import { followAudioOutput } from '@/services/audio-output';
import { focusCallWindow } from '@/services/call-popout';
import { socialApi } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

// The active call's owner (ADR 0001): what used to end with the call screen now lives for the whole call. The
// chosen speaker follows the call's audio wherever it plays, the screen share stops when the call ends, a
// conversation call stops ringing when its call ends or the tab closes, and the collapsed call shows as the
// mini call over every page, or in the call popout while that is open.
const router = useRouter();
const { t } = useI18n();
const { isAuthenticated, accessToken } = useAuth();
const {
  isConnected,
  collapsed,
  callSessionId,
  roomId,
  roomPassword,
  activeCallRoute,
  participantsArray,
  localParticipant,
  localParticipantId,
  localParticipantName,
  localStream,
  collapse,
  expand,
  leaveRoom,
  setCameraEnabled,
  toggleParticipantAudio,
  toggleParticipantVideo,
} = useWebrtc();
const screenShare = useScreenShare();
const popout = useCallPopout();
const layout = useActiveCallLayout();

// Leaving the call screen while the call runs collapses it to the mini call (ADR 0001): browser Back, the
// system back gesture and the collapse button alike. Only Leave ends the call, before the route changes.
router.beforeEach((to, from) => {
  if (from.name === 'meeting' && to.name !== 'meeting' && isAuthenticated.value && isConnected.value) collapse();
});
// Only one active call at a time: opening a different room (a Join button, a menu item, an accepted ring, a
// room link, Call again) first asks whether to leave the current call. Returning to the active call never asks.
router.beforeEach(async (to) => {
  if (to.name !== 'meeting' || !isAuthenticated.value) return;
  const targetId = String(to.params.id ?? '');
  const active = { connected: isConnected.value, callSessionId: callSessionId.value, roomId: roomId.value };
  if (!leavesActiveCall(active, targetId)) return;
  if (!(await askToLeaveActiveCall())) return false;
  endActiveCall();
});

/** Ends the active call; the screen share stops with it (see the connection watch). */
function endActiveCall() {
  screenShare.stop();
  leaveRoom();
}
router.afterEach((to) => {
  if (to.name !== 'meeting') lastWorkspaceRoute.value = to.fullPath;
});

let stopFollowingAudioOutput: (() => void) | null = null;
watch(
  isConnected,
  (connected) => {
    if (connected) {
      stopFollowingAudioOutput ??= followAudioOutput();
      return;
    }
    stopFollowingAudioOutput?.();
    stopFollowingAudioOutput = null;
    screenShare.stop();
    popout.close();
    layout.reset();
  },
  { immediate: true },
);

// A caller who leaves a call nobody else is in stops it ringing for everyone. The server ignores the request
// from anyone else, or while someone is still in the call.
function cancelRinging(sessionId: string, keepalive = false) {
  const token = accessToken.value;
  if (!token) return;
  socialApi
    .cancelCallSession(token, sessionId, { keepalive })
    .catch((error) => console.error('[ActiveCall] Failed to stop the call ringing:', error));
}
watch(callSessionId, (current, previous) => {
  if (previous && !current) cancelRinging(previous);
});
useEventListener(window, 'pagehide', () => {
  if (callSessionId.value) cancelRinging(callSessionId.value, true);
});

const hasActiveCall = computed(() => isAuthenticated.value && isConnected.value);
// The collapsed call's audio plays from here, whether the mini call or the popout shows it.
const isCollapsedCall = computed(() => hasActiveCall.value && collapsed.value);
const showsMiniCall = computed(() => isCollapsedCall.value && !popout.isOpen.value);
// Your own screen share is shown from the local capture, since the SFU never sends it back.
const miniParticipants = computed<Participant[]>(() =>
  participantsArray.value.map((participant) =>
    participant.screenShareOf === localParticipantId.value && screenShare.stream.value
      ? { ...participant, isLocal: true, stream: screenShare.stream.value }
      : participant,
  ),
);

// The call's layout and pin are shared by the call screen and the mini call, so they follow the call here, where
// they run whichever of the two shows. A pin ends when that person leaves. A new screen share from someone else
// takes the stage, unless the viewer pinned someone themselves; when it ends, the automatic layout takes over.
watch(
  () => miniParticipants.value.map((participant) => participant.id),
  (participantIds) => layout.keepPinAmong(participantIds),
);
watch(
  () =>
    miniParticipants.value
      .filter((participant) => participant.screenShareOf && !participant.isLocal)
      .map((participant) => participant.id),
  (screenIds, previousIds = []) => {
    if (screenIds.some((id) => !previousIds.includes(id))) layout.followScreenShare();
  },
);

// What the mini call's ⋮ menu needs from the call: its invite link (meetings only) and screen sharing.
const meetingId = computed(() => roomId.value ?? '');
const inviteMode = computed(() => (callSessionId.value ? 'hidden' : 'enabled'));
const isPresenting = computed(() => !!screenShare.session.value);

// The mini call and the popout warn about a poor connection like the call screen does, from the same banner rule.
const { poorConnection } = useConnectionWarning();

const isMuted = computed(() => !(localParticipant.value?.audioEnabled ?? true));
const isVideoOff = computed(() => !(localParticipant.value?.videoEnabled ?? false));

function handleExpand() {
  expand();
  if (activeCallRoute.value) void router.push(activeCallRoute.value);
}

// Returning from the popout closes it and brings the app, with the call screen, back to the front.
function handleExpandFromPopout() {
  popout.close();
  focusCallWindow();
  handleExpand();
}

// Mute from the mini call works like the call screen's mic button: the tracks, the saved setting, the room.
function handleMute() {
  const stream = localStream.value;
  const participantId = localParticipantId.value;
  if (!stream || !participantId) return;
  const micOn = isMuted.value;
  stream.getAudioTracks().forEach((track) => (track.enabled = micOn));
  saveCallSettings({ micOn });
  toggleParticipantAudio(participantId, micOn);
}

// The camera from the mini call or the popout works like the call screen's camera button. Turning it on for the
// first time on this device needs the camera preview, which is on the call screen.
let isTogglingCamera = false;
async function handleToggleVideo() {
  const participantId = localParticipantId.value;
  if (!participantId || isTogglingCamera) return;
  const turnOn = isVideoOff.value;
  if (turnOn && needsCameraPreview()) {
    if (popout.isOpen.value) handleExpandFromPopout();
    else handleExpand();
    return;
  }
  isTogglingCamera = true;
  try {
    await setCameraEnabled(turnOn);
  } catch (error) {
    console.error('[ActiveCall] Failed to toggle the camera:', error);
    toast({
      title: t('meeting.controls.cameraFailed'),
      description: error instanceof Error ? error.message : undefined,
      variant: 'destructive',
    });
    return;
  } finally {
    isTogglingCamera = false;
  }
  toggleParticipantVideo(participantId, turnOn);
}

async function handleStartScreenShare() {
  const presenterId = localParticipantId.value;
  if (!presenterId || !roomId.value) return;
  await screenShare.start({
    roomId: roomId.value,
    presenterId,
    presenterName: localParticipantName.value,
    password: roomPassword.value ?? null,
  });
  screenShare.setAudienceSize(Math.max(participantsArray.value.filter((p) => !p.screenShareOf).length - 1, 0));
}

function handleLeave() {
  endActiveCall();
}

// Leave in the popout ends the call like the call screen's Leave: the app returns to the workspace, where the
// call screen would otherwise stay open behind it with no call, and comes back to the front in the popout's place.
function handleLeaveFromPopout() {
  const onCallScreen = router.currentRoute.value.name === 'meeting';
  endActiveCall();
  if (onCallScreen) void router.push(workspaceReturnRoute());
  focusCallWindow();
}
</script>

<template>
  <ConfirmDialog
    :open="!!leaveCallPrompt"
    title="Leave current call?"
    description="You'll leave the call you are in and join the other one."
    action-label="Leave and join"
    cancel-label="Cancel"
    @update:open="(open) => !open && answerLeaveCallPrompt(false)"
    @confirm="answerLeaveCallPrompt(true)"
    @cancel="answerLeaveCallPrompt(false)"
  />
  <CallAudio v-if="isCollapsedCall" :participants="miniParticipants" />
  <MiniCall
    v-if="showsMiniCall"
    :participants="miniParticipants"
    :is-muted="isMuted"
    :is-video-off="isVideoOff"
    :can-pop-out="popout.canPopOut"
    :meeting-id="meetingId"
    :invite-mode="inviteMode"
    :can-present="screenShare.isSupported"
    :is-presenting="isPresenting"
    :poor-connection="poorConnection"
    @expand="handleExpand"
    @mute="handleMute"
    @toggle-video="handleToggleVideo"
    @leave="handleLeave"
    @pop-out="popout.open"
    @open-call-screen="handleExpand"
    @start-screen-share="handleStartScreenShare"
    @stop-screen-share="screenShare.stop()"
  />
  <CallPopout
    v-if="hasActiveCall"
    :participants="miniParticipants"
    :is-muted="isMuted"
    :is-video-off="isVideoOff"
    :meeting-id="meetingId"
    :invite-mode="inviteMode"
    :can-present="screenShare.isSupported"
    :is-presenting="isPresenting"
    :poor-connection="poorConnection"
    @expand="handleExpandFromPopout"
    @mute="handleMute"
    @toggle-video="handleToggleVideo"
    @leave="handleLeaveFromPopout"
    @open-call-screen="handleExpandFromPopout"
    @start-screen-share="handleStartScreenShare"
    @stop-screen-share="screenShare.stop()"
  />
</template>
