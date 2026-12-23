<script setup lang="ts">
import { useElementBounding, useWindowSize } from '@vueuse/core';
import { MonitorUp } from 'lucide-vue-next';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import ParticipantMenuItems from '@/components/meeting-page/ParticipantMenuItems.vue';
import ParticipantNameTag from '@/components/meeting-page/ParticipantNameTag.vue';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { LoadingRipple } from '@/components/ui/loading';
import { useElementVisibility } from '@/composables/useOwnWindowObservers';
import { useAutoReceiveLayer, useReceiveQuality } from '@/composables/useReceiveQuality';
import { userStatusOption } from '@/config/user-status.config';
import { localCameraMirrored } from '@/lib/camera-facing';
import { TILE_LONG_PRESS_MS } from '@/lib/meeting-layout';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

interface Props {
  participant: Participant;
  /** Only registered participants have a status; guests show none. */
  status?: UserStatus | null;
  /** The person's avatar, shown while the camera is off and in the name tag; initials show without one. */
  avatarUrl?: string;
  /** The participant is the active speaker. */
  speaking?: boolean;
  size?: 'full' | 'sidebar' | 'mobile' | 'grid';
  isExpanded?: boolean;
  interactive?: boolean;
  /** Small strip tiles hide the name until it is asked for. */
  showNameTag?: boolean;
  /** How the video fills the tile; by default only large and screen tiles fit whole. */
  fit?: 'cover' | 'contain';
  /** Full screen and the mini call show the media on the stage (near-black in the dark call screen). */
  dark?: boolean;
  /** Full screen's main tile runs edge to edge, without corners, border, or shadow. */
  bleed?: boolean;
  /**
   * The name tag, and a right-click or long-press on the tile, open a menu with pin, full screen, and the
   * participant's sound.
   */
  showActions?: boolean;
  /** This tile is the one shown in full screen, so its menu offers to leave full screen. */
  isFullscreen?: boolean;
  /** The tile's menu can show or hide the name, for small tiles that hide it. */
  nameToggle?: boolean;
  /** The call controls are hidden, so the name tag shrinks to the mic-off icon. */
  collapsed?: boolean;
  /**
   * The tile is off screen, such as on another grid page: it drops the person's video, so the device does not
   * render cameras nobody sees. Their audio plays from the call's audio layer (CallAudio), not from the tile.
   */
  offscreen?: boolean;
  /**
   * How much of the screen's bottom the full screen call controls cover, as a CSS length, while they show. The
   * name tag rises so it stays above them.
   */
  controlsReserve?: string;
  /** The tile's corner radius as a CSS length, such as one that follows a phone's rounded screen; 1.4rem if unset. */
  cornerRadius?: string;
}

const props = withDefaults(defineProps<Props>(), {
  size: 'grid',
  isExpanded: false,
  interactive: true,
  status: null,
  speaking: false,
  showNameTag: true,
  fit: undefined,
  dark: false,
  bleed: false,
  showActions: true,
  isFullscreen: false,
  nameToggle: false,
  collapsed: false,
  offscreen: false,
  controlsReserve: undefined,
  cornerRadius: undefined,
});
const { t } = useI18n();

const emit = defineEmits<{
  (e: 'click'): void;
  /** The video's width / height, so the layout can keep portrait and landscape cameras uncropped. */
  (e: 'aspect', aspect: number): void;
  (e: 'togglePin'): void;
  (e: 'toggleFullscreen'): void;
  (e: 'toggleName'): void;
  /** Your own tile's menu turns your microphone on or off. */
  (e: 'toggleMicrophone'): void;
  (e: 'muteForEveryone'): void;
}>();

// The tile shrinks slightly while pressed, so a touch visibly lands; pointer events work on every platform.
const pressed = ref(false);
const isOptionsOpen = ref(false);

const videoRef = ref<HTMLVideoElement | null>(null);
// A remote camera is "loading" from joining until its first frame renders.
const hasVideoFrames = ref(false);
// Video renders only while the tile is on screen: not on another grid page (`offscreen`) and not scrolled out of
// the strip or the grid, which clip it. The tile's video is always muted; everyone's audio plays from CallAudio.
const tileRoot = ref<HTMLElement | null>(null);
const isOnScreen = useElementVisibility(tileRoot, { initialValue: true });
const rendersVideo = computed(() => !props.offscreen && isOnScreen.value);
const mediaStream = computed(() => (rendersVideo.value ? props.participant.stream : null));
// Another person's video you turned off shows their avatar, not its last frame.
const receiveQuality = useReceiveQuality();
const receivesVideo = computed(
  () => props.participant.isLocal || receiveQuality.layerOf(props.participant.id) !== 'off',
);
const showsVideo = computed(() => props.participant.videoEnabled && rendersVideo.value && receivesVideo.value);
// On Auto (the default), the tile's rendered size picks the layer it receives.
useAutoReceiveLayer(() => props.participant, tileRoot);
const isMediaLoading = computed(
  () =>
    !props.participant.isLocal &&
    showsVideo.value &&
    (!props.participant.stream || (props.participant.stream.getVideoTracks().length > 0 && !hasVideoFrames.value)),
);

function reportAspect() {
  const video = videoRef.value;
  if (video && video.videoWidth > 0 && video.videoHeight > 0) emit('aspect', video.videoWidth / video.videoHeight);
}

function markVideoFrames() {
  if (!videoRef.value || videoRef.value.videoWidth <= 0) return;
  hasVideoFrames.value = true;
  reportAspect();
  if (!props.participant.isLocal) {
    receiveQuality.reportSize(props.participant.id, videoRef.value.videoWidth, videoRef.value.videoHeight);
  }
}

const playAttachedVideo = async () => {
  const video = videoRef.value;
  if (!video || !mediaStream.value) {
    return;
  }

  try {
    await video.play();
  } catch {
    // Ignore autoplay errors; a muted video normally plays at once.
    console.log(`[ParticipantTile] Autoplay may be blocked for ${props.participant.name}`);
  }
};

const initials = computed(() => {
  const name = props.participant.name || t('meeting.fallbackUser');
  return name
    .split(' ')
    .map((word) => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
});

const sizeClasses = computed(() => {
  switch (props.size) {
    case 'full':
      return 'w-full h-full';
    case 'sidebar':
      return 'aspect-video';
    case 'mobile':
      return 'size-full';
    case 'grid':
    default:
      return 'w-full h-full';
  }
});

const statusOption = computed(() => (props.status ? userStatusOption(props.status) : null));
// While the call controls are hidden only a muted person keeps a (shrunk) name tag.
const showsNameTag = computed(() => props.showNameTag && (!props.collapsed || !props.participant.audioEnabled));
// Over the full screen controls the tag rises by the part of the controls that overlaps this tile, measured from
// the tile's bottom edge to the screen's, so tiles higher up keep their tag in place.
const { bottom: tileBottom, update: measureTile } = useElementBounding(tileRoot);
const { height: windowHeight } = useWindowSize();
watch(
  () => props.controlsReserve,
  () => measureTile(),
);
const nameTagStyle = computed(() => {
  if (!props.controlsReserve) return undefined;
  const belowTile = Math.max(0, windowHeight.value - tileBottom.value);
  const base = isCompact.value ? '0.375rem' : '0.5rem';
  return { bottom: `max(${base}, calc(${props.controlsReserve} - ${belowTile}px))` };
});
const nameTagProps = computed(() => ({
  name: props.participant.name,
  isLocal: props.participant.isLocal,
  muted: !props.participant.audioEnabled,
  collapsed: props.collapsed,
  align: 'start' as const,
  compact: isCompact.value,
  statusLabel: statusLabel.value,
}));
// "Appear offline" is a choice the person made; everyone else sees it as plain offline.
const statusLabel = computed(() =>
  props.status === 'offline' ? t('meeting.participant.offline') : (statusOption.value?.label ?? ''),
);
const isCompact = computed(() => props.size === 'sidebar' || props.size === 'mobile');
const menuProps = computed(() => ({
  participant: props.participant,
  isExpanded: props.isExpanded,
  isFullscreen: props.isFullscreen,
  nameToggle: props.nameToggle,
  showNameTag: props.showNameTag,
}));
const menuListeners = {
  togglePin: () => emit('togglePin'),
  toggleFullscreen: () => emit('toggleFullscreen'),
  toggleName: () => emit('toggleName'),
  toggleMicrophone: () => emit('toggleMicrophone'),
  muteForEveryone: () => emit('muteForEveryone'),
};
// What sits inside the tile's 2px border is rounded to the border's inner curve, so the speaking border hugs the
// video with no gap at the corners. Phone webviews do not always clip a video to its parent's corners, so the
// video and the layers over it carry the curve themselves.
const innerRadiusClass = computed(() => (props.bleed ? 'rounded-none' : 'rounded-[calc(1.4rem-2px)]'));
// A custom radius overrides both curves inline.
const outerRadiusStyle = computed(() =>
  props.cornerRadius && !props.bleed ? { borderRadius: props.cornerRadius } : undefined,
);
const innerRadiusStyle = computed(() =>
  props.cornerRadius && !props.bleed ? { borderRadius: `calc(${props.cornerRadius} - 2px)` } : undefined,
);

// Screens are never cropped or mirrored, so their text stays whole and readable.
const isScreen = computed(() => !!props.participant.screenShareOf);
// Like other video calls, only your own selfie camera shows like a mirror, so moving left moves the picture left.
// A phone's back camera, and everyone else's camera, show the right way round, as the camera sees it.
const isMirrored = computed(() => props.participant.isLocal && !isScreen.value && localCameraMirrored.value);
const objectFitClass = computed(() => {
  if (isScreen.value) return 'object-contain';
  if (props.fit) return props.fit === 'cover' ? 'object-cover' : 'object-contain';
  return props.size === 'full' ? 'object-contain' : 'object-cover';
});
const surfaceClass = computed(() => (props.dark ? 'bg-harbor-stage-tile' : 'bg-harbor-line'));

const attachStream = async () => {
  await nextTick();
  const stream = mediaStream.value;
  // An off-screen tile lets go of the stream, so its video stops decoding.
  if (videoRef.value && !stream) videoRef.value.srcObject = null;
  if (videoRef.value && stream) {
    // Only set srcObject if it's different from what's currently set
    if (videoRef.value.srcObject !== stream) {
      console.log(`[ParticipantTile] Attaching stream for ${props.participant.name}`);
      videoRef.value.srcObject = stream;
    }

    stream.getTracks().forEach((track) => {
      track.onunmute = () => {
        void playAttachedVideo();
      };
    });

    await playAttachedVideo();
  }
};

watch(mediaStream, async (stream) => {
  console.log(`[ParticipantTile] Stream changed for ${props.participant.name}:`, stream);
  hasVideoFrames.value = false;
  await attachStream();
});

watch(
  () => props.participant.videoEnabled,
  async (enabled) => {
    console.log(`[ParticipantTile] videoEnabled changed for ${props.participant.name}:`, enabled);
    if (enabled) {
      await attachStream();
    }
  },
);

onMounted(async () => {
  console.log(`[ParticipantTile] Mounted for ${props.participant.name}`);
  await attachStream();
});
</script>

<template>
  <div
    ref="tileRoot"
    :class="['group relative', sizeClasses]"
    data-testid="participant-tile"
    :data-participant-id="participant.id"
    :data-participant-local="participant.isLocal"
    :data-screen-share="isScreen"
    :data-speaking="speaking"
    :data-pressed="pressed || undefined"
  >
    <ContextMenu :press-open-delay="TILE_LONG_PRESS_MS">
      <ContextMenuTrigger as-child :disabled="!showActions">
        <component
          :is="interactive ? 'button' : 'div'"
          :type="interactive ? 'button' : undefined"
          :class="[
            'relative size-full overflow-hidden text-left transition-[border-color,box-shadow,transform] duration-300',
            bleed ? 'rounded-none border-0' : 'rounded-[1.4rem] border-2 shadow-[0_16px_40px_rgba(16,47,53,0.12)]',
            surfaceClass,
            speaking
              ? 'border-harbor-accent ring-[3px] ring-harbor-accent/25'
              : dark
                ? 'border-transparent'
                : 'border-harbor-line',
            interactive
              ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-faint'
              : '',
            pressed ? 'scale-[0.97] duration-100' : '',
          ]"
          :style="outerRadiusStyle"
          data-participant-surface
          :aria-label="
            interactive
              ? t(isExpanded ? 'meeting.participant.unpin' : 'meeting.participant.pin', { name: participant.name })
              : undefined
          "
          :aria-pressed="interactive ? isExpanded : undefined"
          @pointerdown="pressed = interactive"
          @pointerup="pressed = false"
          @pointercancel="pressed = false"
          @pointerleave="pressed = false"
          @click="interactive && emit('click')"
        >
          <!-- The camera, hidden while it is off. Muted: everyone's audio plays from CallAudio. -->
          <video
            v-if="participant.stream"
            ref="videoRef"
            data-testid="participant-video"
            :data-participant-id="participant.id"
            :data-participant-local="participant.isLocal"
            autoplay
            playsinline
            :muted="true"
            @loadedmetadata="
              reportAspect();
              playAttachedVideo();
            "
            @canplay="playAttachedVideo"
            @loadeddata="markVideoFrames"
            @playing="markVideoFrames"
            @resize="markVideoFrames"
            :class="[
              'w-full h-full',
              innerRadiusClass,
              surfaceClass,
              objectFitClass,
              { hidden: !showsVideo, '-scale-x-100': isMirrored },
            ]"
            :style="innerRadiusStyle"
          />

          <!-- Avatar (shown when no stream or video disabled) -->
          <div
            v-if="!participant.stream || !showsVideo"
            data-participant-avatar
            class="absolute inset-0 flex items-center justify-center"
            :class="[surfaceClass, innerRadiusClass]"
            :style="innerRadiusStyle"
          >
            <div
              :class="[
                'flex items-center justify-center overflow-hidden rounded-full bg-harbor-accent font-bold text-harbor-app shadow-[0_8px_24px_rgba(16,47,53,0.25)]',
                size === 'sidebar' || size === 'mobile' ? 'w-12 h-12 text-xl' : 'w-28 h-28 text-4xl',
              ]"
            >
              <MonitorUp v-if="isScreen" :class="size === 'sidebar' || size === 'mobile' ? 'size-5' : 'size-10'" />
              <img v-else-if="avatarUrl" :src="avatarUrl" alt="" class="size-full object-cover" />
              <template v-else>{{ initials }}</template>
            </div>
          </div>

          <!-- Media loading: shown until a remote camera renders its first frame -->
          <div
            v-if="isMediaLoading"
            data-participant-loading
            class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-harbor-accent backdrop-blur-[2px]"
            :class="[dark ? 'bg-harbor-stage-tile/70' : 'bg-harbor-line/70', innerRadiusClass]"
            :style="innerRadiusStyle"
            role="status"
          >
            <LoadingRipple :size="isCompact ? 'sm' : 'lg'" />
            <span v-if="!isCompact" class="text-sm font-semibold text-harbor-ink-soft">{{
              t('meeting.participant.connecting')
            }}</span>
            <span v-else class="sr-only">{{ t('meeting.participant.connecting') }}</span>
          </div>
        </component>
      </ContextMenuTrigger>
      <ContextMenuContent v-if="showActions" class="w-60 max-w-[calc(100vw-1.5rem)]">
        <ParticipantMenuItems context v-bind="menuProps" v-on="menuListeners" />
      </ContextMenuContent>
    </ContextMenu>

    <ParticipantNameTag v-if="showsNameTag && !showActions" v-bind="nameTagProps" :style="nameTagStyle" />

    <!-- Per-person actions open from the name tag, or from a right-click or long-press on the tile; tiles carry no
             other buttons. -->
    <DropdownMenu v-if="showActions" v-model:open="isOptionsOpen" :modal="false">
      <DropdownMenuTrigger as-child>
        <ParticipantNameTag
          v-show="showsNameTag"
          v-bind="nameTagProps"
          :style="nameTagStyle"
          as="button"
          :aria-label="t('meeting.participant.options', { name: participant.name })"
          @click.stop
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" :side-offset="6" class="w-60 max-w-[calc(100vw-1.5rem)]">
        <ParticipantMenuItems v-bind="menuProps" v-on="menuListeners" />
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
