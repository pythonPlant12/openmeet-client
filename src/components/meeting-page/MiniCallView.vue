<script setup lang="ts">
import { useEventListener, useMutationObserver } from '@vueuse/core';
import { Maximize2, PhoneOff, PictureInPicture2 } from 'lucide-vue-next';
import { computed, provide, ref, toRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import MeetingActionMenu from '@/components/meeting-page/MeetingActionMenu.vue';
import MeetingMediaControl from '@/components/meeting-page/MeetingMediaControl.vue';
import VideoGrid from '@/components/meeting-page/VideoGrid.vue';
import { useActiveSpeaker } from '@/composables/useActiveSpeaker';
import { useActiveCallLayout } from '@/composables/useCallLayoutState';
import { useElementSize } from '@/composables/useOwnWindowObservers';
import { callFormFactor, selectCallLayout } from '@/lib/meeting-layout';
import { MENU_CONTAINER_PADDING, menuContainerKey } from '@/lib/menu-container';
import { playHaptic } from '@/services/haptics';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

// The collapsed call, shared by the mini call over the workspace and the call popout window. It is the call
// screen at a small size: the same video grid with the call's layout and pin, and the call screen's controls
// (microphone and camera with their device menus, the ⋮ menu with the layout, and Leave), only smaller. Expand
// and pop out sit at the top right. The controls show on hover with a mouse, while `controlsShown` is set, and
// while one of their menus is open. Their menus open inside this view in the call's dark style, and it reports
// the room they need (`menu-space`), so the mini call can grow to hold them.
const props = defineProps<{
  participants: Participant[];
  isMuted?: boolean;
  isVideoOff?: boolean;
  /** Shows the button that pops the call out into a window that stays on top. */
  canPopOut?: boolean;
  /** Forces the controls into view (a tap on a touch screen). */
  controlsShown?: boolean;
  /** Phones get smaller controls, to fit. */
  compact?: boolean;
  meetingId: string;
  inviteMode: 'enabled' | 'signedOut' | 'hidden';
  canPresent?: boolean;
  isPresenting?: boolean;
  statuses?: Record<string, UserStatus>;
  avatarUrls?: Record<string, string>;
}>();
const emit = defineEmits<{
  /** A single tap on the video. */
  (e: 'tap'): void;
  (e: 'expand'): void;
  (e: 'pop-out'): void;
  (e: 'mute'): void;
  (e: 'toggle-video'): void;
  (e: 'leave'): void;
  /** Something that lives on the call screen: the camera preview, the invite dialog, the dev tools. */
  (e: 'open-call-screen'): void;
  (e: 'start-screen-share'): void;
  (e: 'stop-screen-share'): void;
  /** The size this view needs to hold its open menus above the controls, or null with none open. */
  (e: 'menu-space', size: { width: number; height: number } | null): void;
}>();
const { t } = useI18n();

const participants = toRef(props, 'participants');
const { activeSpeakerId, speakingIds } = useActiveSpeaker(participants);
const layout = useActiveCallLayout();

// The ⋮ menu marks the layout on screen, which follows this view's own size until the person picks one.
const root = ref<HTMLElement | null>(null);
const { width, height } = useElementSize(root);
const shownViewMode = computed(() => {
  const { kind } = selectCallLayout({
    participants: props.participants,
    formFactor: callFormFactor(width.value, height.value),
    viewMode: layout.viewMode.value,
    pinnedParticipantId: layout.pinnedParticipantId.value,
    activeSpeakerId: activeSpeakerId.value,
  });
  if (kind === 'speaker') return 'speaker';
  return kind === 'self-view' && (layout.viewMode.value === 'speaker' || layout.pinnedParticipantId.value)
    ? 'speaker'
    : 'grid';
});

// The controls stay while a menu opened from them is open, even after the pointer leaves for the menu.
const openMenus = ref(0);
function onMenuOpenChange(open: boolean) {
  openMenus.value = Math.max(0, openMenus.value + (open ? 1 : -1));
}
const showsControls = computed(() => props.controlsShown || openMenus.value > 0);
const revealClass = computed(() =>
  showsControls.value
    ? 'pointer-events-auto opacity-100'
    : 'pointer-events-none opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100',
);

// The menus portal into a layer inside this view and stay within its edges. Open menus sit side by side (a
// submenu opens beside its menu) above the controls, so the view needs their widths together and the tallest
// of them on top of the controls.
const menuLayer = ref<HTMLElement | null>(null);
const controls = ref<HTMLElement | null>(null);
provide(menuContainerKey, { target: menuLayer, boundary: root });
const MENU_GAP = 8;
const MENU_OFFSET = 10;
const menuSpace = ref<{ width: number; height: number } | null>(null);
// A press in a menu keeps the size until it ends: a slider being dragged (the input volume) shows its value above
// the thumb, and growing for that would move the menu from under the pointer and stop the drag.
let pressingInMenu = false;
function measureMenus() {
  if (pressingInMenu) return;
  const menus = Array.from(menuLayer.value?.querySelectorAll<HTMLElement>('[role="menu"][data-state="open"]') ?? []);
  if (!menus.length) {
    menuSpace.value = null;
    return;
  }
  const width =
    menus.reduce((sum, menu) => sum + menu.offsetWidth, 0) + MENU_GAP * (menus.length - 1) + 2 * MENU_CONTAINER_PADDING;
  const height =
    Math.max(...menus.map((menu) => menu.scrollHeight + 2)) +
    (controls.value?.offsetHeight ?? 0) +
    MENU_OFFSET +
    MENU_CONTAINER_PADDING;
  if (menuSpace.value?.width !== width || menuSpace.value?.height !== height) menuSpace.value = { width, height };
}
useMutationObserver(menuLayer, measureMenus, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['data-state'],
});
useEventListener(menuLayer, 'pointerdown', () => (pressingInMenu = true));
// The press can end anywhere in the window this view shows in (the page, or the popout's own window).
const ownDocument = computed(() => menuLayer.value?.ownerDocument ?? null);
for (const type of ['pointerup', 'pointercancel']) {
  useEventListener(ownDocument, type, () => {
    if (!pressingInMenu) return;
    pressingInMenu = false;
    measureMenus();
  });
}
watch(menuSpace, (space) => emit('menu-space', space));

function onLeave() {
  playHaptic('medium');
  emit('leave');
}
</script>

<template>
  <div ref="root" class="group relative size-full bg-[#0B0F10]" data-mini-call-view>
    <!-- Menus opened from the controls: dark like the call screen's, and a size smaller. -->
    <div ref="menuLayer" class="mini-call-menus meeting-immersive absolute left-0 top-0" />
    <VideoGrid
      :active-speaker-id="activeSpeakerId"
      :speaking-ids="speakingIds"
      :participants="participants"
      :pinned-participant-id="layout.pinnedParticipantId.value"
      :view-mode="layout.viewMode.value"
      :participant-statuses="statuses"
      :participant-avatars="avatarUrls"
      :controls-hidden="!showsControls"
      :with-audio="false"
      contained
      data-mini-call-tile
      @tap="emit('tap')"
      @toggle-fullscreen="emit('expand')"
    />
    <div
      class="meeting-controls-dark absolute right-0 top-0 z-10 flex items-center gap-1 p-1.5 transition-opacity duration-200 [--meeting-control-icon:1rem] [--meeting-control-size:2rem]"
      :class="revealClass"
      data-mini-call-top-controls
    >
      <button
        v-if="canPopOut"
        type="button"
        class="call-button call-chip"
        :aria-label="t('meeting.miniCall.popOut')"
        :title="t('meeting.miniCall.popOut')"
        data-mini-call-pop-out
        @click.stop="emit('pop-out')"
      >
        <PictureInPicture2 />
      </button>
      <button
        type="button"
        class="call-button call-chip"
        :aria-label="t('meeting.miniCall.expand')"
        :title="t('meeting.miniCall.expand')"
        data-mini-call-expand
        @click.stop="emit('expand')"
      >
        <Maximize2 />
      </button>
    </div>
    <!-- The call screen's controls bar, smaller: [mic▾ camera▾] [⋮] then Leave in red, as tall as the trays. -->
    <div
      class="meeting-controls-dark marketing-font absolute inset-x-0 bottom-0 z-10 flex items-center justify-center gap-1 p-1.5 text-harbor-ink transition-opacity duration-200 [--meeting-control-icon:1rem]"
      :class="[revealClass, compact ? '[--meeting-control-size:1.75rem]' : 'gap-1.5 [--meeting-control-size:2rem]']"
      data-mini-call-controls
      ref="controls"
    >
      <div class="call-tray" data-controls-group="media">
        <MeetingMediaControl
          kind="audio"
          :off="!!isMuted"
          available
          variant="split"
          data-mini-call-mute
          @toggle="emit('mute')"
          @open-change="onMenuOpenChange"
        />
        <MeetingMediaControl
          kind="video"
          :off="!!isVideoOff"
          available
          variant="split"
          data-mini-call-video
          @toggle="emit('toggle-video')"
          @open-change="onMenuOpenChange"
          @preview-camera="emit('open-call-screen')"
        />
      </div>
      <div class="call-tray" data-controls-group="actions">
        <MeetingActionMenu
          :participants="participants"
          :pinned-participant-id="layout.pinnedParticipantId.value"
          :view-mode="shownViewMode"
          :meeting-id="meetingId"
          :invite-mode="inviteMode"
          :can-present="canPresent"
          :is-presenting="isPresenting"
          @open-change="onMenuOpenChange"
          @set-view-mode="layout.setViewMode"
          @toggle-pin="layout.togglePin"
          @invite="emit('open-call-screen')"
          @toggle-stats="emit('open-call-screen')"
          @start-screen-share="emit('start-screen-share')"
          @stop-screen-share="emit('stop-screen-share')"
        />
      </div>
      <button
        type="button"
        class="call-button call-button-leave call-button-tall"
        :aria-label="t('meeting.miniCall.leave')"
        data-mini-call-leave
        @click.stop="onLeave"
      >
        <PhoneOff />
      </button>
    </div>
  </div>
</template>
