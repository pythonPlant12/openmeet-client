<script setup lang="ts">
import { computed, onBeforeUnmount, ref, toRef, watch } from 'vue';

import MiniCallView from '@/components/meeting-page/MiniCallView.vue';
import { useAppearance } from '@/composables/useAppearance';
import { useCallPopout } from '@/composables/useCallPopout';
import { useShownParticipant } from '@/composables/useShownParticipant';
import type { PoorConnection } from '@/lib/connection-warning';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

/** The placeholder frame drawn for system Picture-in-Picture while the person shown has no video. */
const PLACEHOLDER_WIDTH = 640;
const PLACEHOLDER_HEIGHT = 360;

// The call popout's content (see useCallPopout). A popout window gets the mini call's view filling it, rendered
// from this page. System Picture-in-Picture can show only a video, so it gets the shown person's camera or screen
// share, or a frame with their initial and name while they have none. The video is kept ready for the whole call,
// because Picture-in-Picture must start during the press on the popout button.
const props = defineProps<{
  participants: Participant[];
  isMuted?: boolean;
  isVideoOff?: boolean;
  meetingId: string;
  inviteMode: 'enabled' | 'signedOut' | 'hidden';
  canPresent?: boolean;
  isPresenting?: boolean;
  statuses?: Record<string, UserStatus>;
  avatarUrls?: Record<string, string>;
  /** Set while the call's connection is poor; the popout window shows a compact warning. */
  poorConnection?: PoorConnection | null;
}>();
const emit = defineEmits<{
  (e: 'expand'): void;
  (e: 'mute'): void;
  (e: 'toggle-video'): void;
  (e: 'leave'): void;
  (e: 'open-call-screen'): void;
  (e: 'start-screen-share'): void;
  (e: 'stop-screen-share'): void;
}>();

const popout = useCallPopout();
const { resolvedAppAppearance } = useAppearance();
// A new popout document (see useCallPopout) gets a fresh render rather than the old one moved into it, so the
// view's observers belong to the window it shows in.
const popoutDocument = ref(0);
watch(popout.body, () => popoutDocument.value++);
const { shown } = useShownParticipant(toRef(props, 'participants'));

const video = ref<HTMLVideoElement | null>(null);
watch(video, (element) => popout.registerVideo(element));
onBeforeUnmount(() => popout.registerVideo(null));

let placeholder: { canvas: HTMLCanvasElement; stream: MediaStream } | null = null;
function placeholderStream(name: string) {
  if (!placeholder) {
    const canvas = document.createElement('canvas');
    canvas.width = PLACEHOLDER_WIDTH;
    canvas.height = PLACEHOLDER_HEIGHT;
    placeholder = { canvas, stream: canvas.captureStream() };
  }
  const context = placeholder.canvas.getContext('2d');
  if (context) {
    const tokens = getComputedStyle(document.documentElement);
    const color = (name: string) => `rgb(${tokens.getPropertyValue(name).trim().split(/\s+/).join(', ')})`;
    context.fillStyle = color('--harbor-app');
    context.fillRect(0, 0, PLACEHOLDER_WIDTH, PLACEHOLDER_HEIGHT);
    context.fillStyle = color('--harbor-avatar');
    context.beginPath();
    context.arc(PLACEHOLDER_WIDTH / 2, PLACEHOLDER_HEIGHT / 2 - 24, 64, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = color('--harbor-ink');
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '600 56px system-ui, sans-serif';
    context.fillText(name.charAt(0).toUpperCase(), PLACEHOLDER_WIDTH / 2, PLACEHOLDER_HEIGHT / 2 - 22);
    context.font = '500 28px system-ui, sans-serif';
    context.fillText(name, PLACEHOLDER_WIDTH / 2, PLACEHOLDER_HEIGHT / 2 + 80, PLACEHOLDER_WIDTH - 64);
  }
  return placeholder.stream;
}

// Tracks keep their identity while the participant list is rebuilt, so the video changes only with the person.
const shownTrack = computed(() => {
  const participant = shown.value;
  return participant?.videoEnabled ? (participant.stream?.getVideoTracks()[0] ?? null) : null;
});
const placeholderName = computed(() => (shownTrack.value ? null : (shown.value?.name ?? '')));
watch(
  [video, shownTrack, placeholderName, resolvedAppAppearance],
  ([element, track, name]) => {
    if (!element) return;
    const source = track ? new MediaStream([track]) : placeholderStream(name ?? '');
    if (element.srcObject === source) return;
    element.srcObject = source;
    void element.play().catch(() => undefined);
  },
  { immediate: true },
);

// Inside system Picture-in-Picture, the browser's own buttons mute, turn the camera on or off, and leave, where it
// offers them (Chrome).
type CallAction = 'togglemicrophone' | 'togglecamera' | 'hangup';
const callActions: [CallAction, () => void][] = [
  ['togglemicrophone', () => emit('mute')],
  ['togglecamera', () => emit('toggle-video')],
  ['hangup', () => emit('leave')],
];
function setCallActions(enabled: boolean) {
  const session = navigator.mediaSession as MediaSession & {
    setMicrophoneActive?: (active: boolean) => Promise<void>;
    setCameraActive?: (active: boolean) => Promise<void>;
  };
  if (!session) return;
  for (const [action, handler] of callActions) {
    try {
      session.setActionHandler(action as MediaSessionAction, enabled ? handler : null);
    } catch {
      // This browser does not know the action.
    }
  }
  if (!enabled) return;
  void session.setMicrophoneActive?.(!props.isMuted).catch(() => undefined);
  void session.setCameraActive?.(!props.isVideoOff).catch(() => undefined);
}
watch(
  () => [popout.isVideoActive.value, props.isMuted, props.isVideoOff] as const,
  ([active]) => setCallActions(active),
);
onBeforeUnmount(() => {
  setCallActions(false);
  placeholder?.stream.getTracks().forEach((track) => track.stop());
});
</script>

<template>
  <video
    v-if="popout.kind === 'video'"
    ref="video"
    class="pointer-events-none fixed left-0 top-0 size-px opacity-0"
    muted
    autoplay
    playsinline
    aria-hidden="true"
    data-call-popout-video
  />
  <Teleport v-if="popout.body.value" :to="popout.body.value">
    <div :key="popoutDocument" class="fixed inset-0 overflow-hidden bg-harbor-stage" data-call-popout>
      <MiniCallView
        :participants="participants"
        :is-muted="isMuted"
        :is-video-off="isVideoOff"
        :meeting-id="meetingId"
        :invite-mode="inviteMode"
        :can-present="canPresent"
        :is-presenting="isPresenting"
        :statuses="statuses"
        :avatar-urls="avatarUrls"
        :poor-connection="poorConnection"
        warning-form="compact"
        tap-selects
        @expand="emit('expand')"
        @mute="emit('mute')"
        @toggle-video="emit('toggle-video')"
        @leave="emit('leave')"
        @open-call-screen="emit('open-call-screen')"
        @start-screen-share="emit('start-screen-share')"
        @stop-screen-share="emit('stop-screen-share')"
      />
    </div>
  </Teleport>
</template>
