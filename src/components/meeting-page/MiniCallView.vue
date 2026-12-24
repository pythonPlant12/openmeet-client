<script setup lang="ts">
import { useEventListener, useMutationObserver } from '@vueuse/core';
import { Maximize2, PhoneOff, PictureInPicture2 } from 'lucide-vue-next';
import { computed, nextTick, provide, ref, toRef, watch, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';

import ConnectionQualityWarning from '@/components/meeting-page/ConnectionQualityWarning.vue';
import MeetingActionMenu from '@/components/meeting-page/MeetingActionMenu.vue';
import MeetingMediaControl from '@/components/meeting-page/MeetingMediaControl.vue';
import VideoGrid from '@/components/meeting-page/VideoGrid.vue';
import { useActiveSpeaker } from '@/composables/useActiveSpeaker';
import { useAppearance } from '@/composables/useAppearance';
import { useActiveCallLayout } from '@/composables/useCallLayoutState';
import { useElementSize } from '@/composables/useOwnWindowObservers';
import type { PoorConnection } from '@/lib/connection-warning';
import { callFormFactor, selectCallLayout } from '@/lib/meeting-layout';
import { MENU_CONTAINER_PADDING, type MenuBounds, menuContainerKey } from '@/lib/menu-container';
import { playHaptic } from '@/services/haptics';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

// The collapsed call, shared by the mini call over the workspace and the call popout window. It is the call
// screen at a small size: the same video grid with the call's layout and pin, and the call screen's controls
// (microphone and camera with their device menus, the ⋮ menu with the layout, and Leave), only smaller. Expand
// and pop out sit at the top right. The controls show on hover with a mouse, while `controlsShown` is set, and
// while one of their menus is open. The whole view, its menus included, takes the call screen's appearance (see
// useAppearance). Its menus open inside this view, and it reports where they reach (`menu-bounds`), so the mini
// call can grow to hold them. While the connection is poor, a
// warning shows at the top left in `warningForm` (a dot on the mini call, compact in the popout), controls or not.
const props = defineProps<{
  participants: Participant[];
  isMuted?: boolean;
  isVideoOff?: boolean;
  /** Shows the button that pops the call out into a window that stays on top. */
  canPopOut?: boolean;
  /** Forces the controls into view (a tap on a touch screen). */
  controlsShown?: boolean;
  /** A tap on a tile shows that person big, or everyone again, as on the call screen, instead of reporting `tap`. */
  tapSelects?: boolean;
  /** Phones get smaller controls, to fit. */
  compact?: boolean;
  /** Keeps the layout of the size it had, while the view is grown to hold a menu. */
  holdLayout?: boolean;
  /** The view is growing or shrinking for its menus; a menu that just opened waits for it to finish. */
  resizing?: boolean;
  /** Where the menus may go, when the view can grow beyond its own edges to hold them. */
  menuBoundary?: HTMLElement | null;
  /** Keeps the controls in place on the screen while the view grows around them. */
  controlsStyle?: Record<string, string> | null;
  meetingId: string;
  inviteMode: 'enabled' | 'signedOut' | 'hidden';
  canPresent?: boolean;
  isPresenting?: boolean;
  statuses?: Record<string, UserStatus>;
  avatarUrls?: Record<string, string>;
  /** Set while the call's connection is poor. */
  poorConnection?: PoorConnection | null;
  warningForm?: 'compact' | 'dot';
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
  /** Where the open menus reach on the page, with room around them, or null with none open. */
  (e: 'menu-bounds', bounds: MenuBounds | null): void;
}>();
const { t } = useI18n();

const participants = toRef(props, 'participants');
const { activeSpeakerId, speakingIds } = useActiveSpeaker(participants);
const layout = useActiveCallLayout();
// The scope classes of the call screen's dark and light palettes (see index.css), which follow the app's appearance.
const { resolvedAppAppearance } = useAppearance();
const scopes = computed(() =>
  resolvedAppAppearance.value === 'dark'
    ? { view: 'call-screen-dark', menus: 'meeting-immersive', controls: 'meeting-controls-dark' }
    : { view: 'call-screen-light', menus: 'meeting-immersive-light', controls: 'meeting-controls-light' },
);

// The ⋮ menu marks the layout on screen, which follows this view's own size until the person picks one.
const root = ref<HTMLElement | null>(null);
const { width, height } = useElementSize(root);
// Growing for a menu makes the view taller, which would switch the layout and restart every video, so the layout
// stays the one of the view's size from before.
const measuredFormFactor = computed(() => callFormFactor(width.value, height.value));
const formFactor = ref(measuredFormFactor.value);
watchEffect(() => {
  if (!props.holdLayout) formFactor.value = measuredFormFactor.value;
});
const shownViewMode = computed(() => {
  const { kind } = selectCallLayout({
    participants: props.participants,
    formFactor: formFactor.value,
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

// Small tiles that take presses rise above the controls while those show, rather than hide under them.
const smallTilesLift = computed(() =>
  showsControls.value ? '[--contained-chrome:3rem]' : '[@media(hover:hover)]:group-hover:[--contained-chrome:3rem]',
);

// The menus portal into a layer inside this view. They are placed within `menuBoundary` (the room the mini call
// can grow into) or else this view's edges, so each menu is placed where it ends up from the start, and the view
// only has to grow to cover them. A submenu that opens over its menu adds nothing.
const menuLayer = ref<HTMLElement | null>(null);
provide(menuContainerKey, { target: menuLayer, boundary: computed(() => props.menuBoundary ?? root.value) });
const menuBounds = ref<MenuBounds | null>(null);
// A press in a menu keeps the size until it ends: a slider being dragged (the input volume) shows its value above
// the thumb, and growing for that would move the menu from under the pointer and stop the drag.
let pressingInMenu = false;
function measureMenus() {
  if (pressingInMenu) return;
  const menus = Array.from(menuLayer.value?.querySelectorAll<HTMLElement>('[role="menu"][data-state="open"]') ?? []);
  let bounds: MenuBounds | null = null;
  for (const menu of menus) {
    if (!seenMenus.has(menu)) {
      seenMenus.add(menu);
      menu.toggleAttribute('data-mini-call-menu-pending', true);
    }
    // The wrapper carries the menu's place; the menu itself scales while it opens.
    const wrapper = menu.parentElement;
    if (!wrapper || !isPlaced(wrapper)) continue;
    const rect = wrapper.getBoundingClientRect();
    bounds = {
      left: Math.min(bounds?.left ?? Infinity, Math.floor(rect.left) - MENU_CONTAINER_PADDING),
      top: Math.min(bounds?.top ?? Infinity, Math.floor(rect.top) - MENU_CONTAINER_PADDING),
      right: Math.max(bounds?.right ?? -Infinity, Math.ceil(rect.right) + MENU_CONTAINER_PADDING),
      bottom: Math.max(bounds?.bottom ?? -Infinity, Math.ceil(rect.bottom) + MENU_CONTAINER_PADDING),
    };
  }
  const previous = menuBounds.value;
  if (
    bounds?.left !== previous?.left ||
    bounds?.top !== previous?.top ||
    bounds?.right !== previous?.right ||
    bounds?.bottom !== previous?.bottom
  ) {
    menuBounds.value = bounds;
  }
  void nextTick(revealMenus);
}
/** Reka keeps a menu's wrapper off screen until it has worked out where the menu goes. */
const isPlaced = (wrapper: HTMLElement) => !wrapper.style.getPropertyValue('transform').includes('-200%');
// A menu that just opened stays hidden while the view grows for it, and fades in once the view has its new size,
// so it never shows squeezed into the smaller view first.
const seenMenus = new WeakSet<HTMLElement>();
function revealMenus() {
  if (props.resizing) return;
  for (const menu of menuLayer.value?.querySelectorAll<HTMLElement>('[data-mini-call-menu-pending]') ?? []) {
    if (menu.parentElement && isPlaced(menu.parentElement)) menu.removeAttribute('data-mini-call-menu-pending');
  }
}
watch(
  () => props.resizing,
  (resizing) => !resizing && revealMenus(),
);
useMutationObserver(menuLayer, measureMenus, {
  childList: true,
  subtree: true,
  attributes: true,
  // Reka places a menu by styling its wrapper, after the menu is added.
  attributeFilter: ['data-state', 'style'],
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
watch(menuBounds, (bounds) => emit('menu-bounds', bounds));

function onLeave() {
  playHaptic('medium');
  emit('leave');
}
</script>

<template>
  <div ref="root" class="group relative size-full bg-harbor-stage" :class="scopes.view" data-mini-call-view>
    <!-- Menus opened from the controls: in the call screen's appearance, and a size smaller. -->
    <div ref="menuLayer" class="mini-call-menus absolute left-0 top-0" :class="scopes.menus" />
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
      :contained-form-factor="formFactor"
      :tap-selects="tapSelects"
      :class="tapSelects && smallTilesLift"
      data-mini-call-tile
      @tap="emit('tap')"
      @toggle-pin="layout.togglePin"
      @show-grid="layout.setViewMode('grid')"
      @toggle-fullscreen="emit('expand')"
    />
    <div
      v-if="poorConnection"
      class="pointer-events-none absolute left-0 top-0 z-10 flex max-w-[60%]"
      :class="warningForm === 'compact' ? 'p-1.5' : 'p-3'"
    >
      <ConnectionQualityWarning
        :form="warningForm ?? 'dot'"
        :reason="poorConnection.reason"
        :packet-loss-percent="poorConnection.packetLossPercent"
      />
    </div>
    <div
      class="absolute right-0 top-0 z-10 flex items-center gap-1 p-1.5 transition-opacity duration-200 [--meeting-control-icon:1rem] [--meeting-control-size:2rem]"
      :class="[revealClass, scopes.controls]"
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
      class="marketing-font absolute inset-x-0 bottom-0 z-10 flex items-center justify-center gap-1 p-1.5 text-harbor-ink transition-opacity duration-200 [--meeting-control-icon:1rem]"
      :class="[
        revealClass,
        scopes.controls,
        compact ? '[--meeting-control-size:1.75rem]' : 'gap-1.5 [--meeting-control-size:2rem]',
      ]"
      :style="controlsStyle ?? undefined"
      data-mini-call-controls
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
          :view-mode="shownViewMode"
          :meeting-id="meetingId"
          :invite-mode="inviteMode"
          :can-present="canPresent"
          :is-presenting="isPresenting"
          @open-change="onMenuOpenChange"
          @set-view-mode="layout.setViewMode"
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
