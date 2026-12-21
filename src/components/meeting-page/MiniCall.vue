<script lang="ts">
import { ref } from 'vue';

import type { TileSize } from '@/composables/useTileResize';
import type { Corner } from '@/lib/meeting-layout';

// Module state, so the corner and size survive collapsing and expanding for the rest of the session.
const rememberedCorner = ref<Corner>('bottom-right');
const rememberedSize = ref<TileSize | null>(null);
</script>

<script setup lang="ts">
import { useElementSize, useMediaQuery } from '@vueuse/core';
import { computed, onBeforeUnmount, watch } from 'vue';

import MiniCallView from '@/components/meeting-page/MiniCallView.vue';
import { useCornerDrag } from '@/composables/useCornerDrag';
import { type ResizeHandle, useTileResize } from '@/composables/useTileResize';
import type { PoorConnection } from '@/lib/connection-warning';
import type { MenuBounds } from '@/lib/menu-container';
import { swallowNextClick } from '@/lib/swallow-next-click';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

/** Controls shown by a tap hide again after this long. */
const CONTROLS_SHOWN_MS = 4_000;
/** The smallest size a resize leaves, which still fits the controls (smaller on phones). */
const MIN_WIDTH_PX = 232;
const COMPACT_MIN_WIDTH_PX = 212;
const MIN_HEIGHT_PX = 120;
/** How long the mini call takes to grow for a menu and to shrink back. */
const GROW_MS = 200;

// The mini call: the collapsed active call as a small call screen over the workspace (ADR 0001, see
// MiniCallView). It drags to any corner and resizes from any edge or corner, staying in its corner. With a
// mouse the controls show on hover; with a finger a tap shows or hides them. A double tap or double click
// returns to the call screen. While a menu from its controls is open, it grows just enough to hold the menu,
// then shrinks back when the menu closes. The call's audio plays from the active call's host, not from here.
defineProps<{
  participants: Participant[];
  isMuted?: boolean;
  isVideoOff?: boolean;
  canPopOut?: boolean;
  meetingId: string;
  inviteMode: 'enabled' | 'signedOut' | 'hidden';
  canPresent?: boolean;
  isPresenting?: boolean;
  statuses?: Record<string, UserStatus>;
  avatarUrls?: Record<string, string>;
  /** Set while the call's connection is poor; the mini call shows a warning dot. */
  poorConnection?: PoorConnection | null;
}>();
const emit = defineEmits<{
  (e: 'expand'): void;
  (e: 'mute'): void;
  (e: 'toggle-video'): void;
  (e: 'leave'): void;
  (e: 'pop-out'): void;
  (e: 'open-call-screen'): void;
  (e: 'start-screen-share'): void;
  (e: 'stop-screen-share'): void;
}>();

// Phones get the compact controls, which fit the smaller mini call.
const isCompact = useMediaQuery('(max-width: 639px)');

// Position: a corner of the area, which is the screen inset by the safe areas and the phone's bottom bar.
const area = ref<HTMLElement | null>(null);
const root = ref<HTMLElement | null>(null);
const { width: areaWidth, height: areaHeight } = useElementSize(area);
const { width: tileWidth, height: tileHeight } = useElementSize(root);
// A drag ends with a click on the video, which must not count as a tap.
const drag = useCornerDrag({ element: root, area, initialCorner: rememberedCorner.value, onDragEnd: swallowNextClick });
watch(drag.corner, (corner) => (rememberedCorner.value = corner));
const resize = useTileResize({
  element: root,
  area,
  initialSize: rememberedSize.value,
  minWidth: () => (isCompact.value ? COMPACT_MIN_WIDTH_PX : MIN_WIDTH_PX),
  minHeight: MIN_HEIGHT_PX,
});
watch(resize.size, (size) => (rememberedSize.value = size));

// A resized mini call keeps its size, shrunk to fit when the window gets smaller than it.
const size = computed(() => {
  const chosen = resize.size.value;
  if (!chosen) return null;
  return {
    width: areaWidth.value ? Math.min(chosen.width, areaWidth.value) : chosen.width,
    height: areaHeight.value ? Math.min(chosen.height, areaHeight.value) : chosen.height,
  };
});
// Growing for a menu starts from the size the mini call had when the menu opened, and grows away from its
// corner like a resize, within the area, as far as the menus reach: they are placed within the whole area, where
// they end up, and the mini call grows to cover them.
const menuSpace = ref<{ width: number; height: number } | null>(null);
const sizeBeforeMenu = ref<{ width: number; height: number } | null>(null);
// Shrinking back holds the size from before the menu until it is reached, so the size and the position animate
// together. Without it the size would fall back to the stylesheet's while the position still followed the grown
// size, and the mini call would jump.
const restoreSize = ref<{ width: number; height: number } | null>(null);
// Only growing and shrinking animate the position: a drag's snap animates the transform alone (useCornerDrag).
const growing = ref(false);
let growTimer: number | undefined;
function onMenuBounds(bounds: MenuBounds | null) {
  const space = bounds && area.value ? spaceFor(bounds, area.value.getBoundingClientRect()) : null;
  if (space?.width === menuSpace.value?.width && space?.height === menuSpace.value?.height) return;
  if (space && !menuSpace.value) {
    sizeBeforeMenu.value = restoreSize.value ?? size.value ?? { width: tileWidth.value, height: tileHeight.value };
  }
  if (!space && menuSpace.value) restoreSize.value = sizeBeforeMenu.value;
  menuSpace.value = space;
  growing.value = true;
  window.clearTimeout(growTimer);
  growTimer = window.setTimeout(() => {
    growing.value = false;
    if (!menuSpace.value) restoreSize.value = null;
  }, GROW_MS);
}
/** The size that reaches from the mini call's corner of the area to the menus' far edges. */
function spaceFor(bounds: MenuBounds, areaRect: DOMRect) {
  const [vertical, horizontal] = drag.corner.value.split('-');
  return {
    width: horizontal === 'left' ? bounds.right - areaRect.left : areaRect.right - bounds.left,
    height: vertical === 'top' ? bounds.bottom - areaRect.top : areaRect.bottom - bounds.top,
  };
}
const grownSize = computed(() => {
  const space = menuSpace.value;
  const base = sizeBeforeMenu.value;
  if (!space || !base) return null;
  return {
    width: Math.min(Math.max(base.width, space.width), areaWidth.value || space.width),
    height: Math.min(Math.max(base.height, space.height), areaHeight.value || space.height),
  };
});
const shownSize = computed(() => grownSize.value ?? size.value ?? restoreSize.value);
// The call keeps the layout of its own size while it is grown for a menu, and until it is back.
const holdsLayout = computed(() => !!menuSpace.value || !!restoreSize.value);
// The controls keep their place on the screen while the mini call grows around them, so the menus opened from
// them stay where they are, under the pointer. The mini call grows away from its corner, so the controls move in
// from that side by as much as it grew.
const controlsStyle = computed(() => {
  const base = sizeBeforeMenu.value;
  const shown = shownSize.value;
  if (!holdsLayout.value || !base || !shown) return null;
  const [vertical, horizontal] = drag.corner.value.split('-');
  const grownBy = { x: Math.max(0, shown.width - base.width), y: Math.max(0, shown.height - base.height) };
  return {
    left: `${horizontal === 'right' ? grownBy.x : 0}px`,
    right: `${horizontal === 'left' ? grownBy.x : 0}px`,
    bottom: `${vertical === 'top' ? grownBy.y : 0}px`,
    ...(growing.value
      ? {
          transition: `opacity 200ms, left ${GROW_MS}ms ease, right ${GROW_MS}ms ease, bottom ${GROW_MS}ms ease`,
        }
      : {}),
  };
});
const rootStyle = computed(() => {
  const [vertical, horizontal] = drag.corner.value.split('-');
  const width = shownSize.value?.width ?? tileWidth.value;
  const height = shownSize.value?.height ?? tileHeight.value;
  // Growing and shrinking animate the size and the position together, so the corner stays put.
  const transition = growing.value
    ? `width ${GROW_MS}ms ease, height ${GROW_MS}ms ease, left ${GROW_MS}ms ease, top ${GROW_MS}ms ease`
    : undefined;
  return {
    left: `${horizontal === 'left' ? 0 : Math.max(0, areaWidth.value - width)}px`,
    top: `${vertical === 'top' ? 0 : Math.max(0, areaHeight.value - height)}px`,
    ...(shownSize.value ? { width: `${shownSize.value.width}px`, height: `${shownSize.value.height}px` } : {}),
    ...(transition ? { transition } : {}),
    ...drag.style.value,
  };
});

// Every edge and corner resizes. The handles are thin strips along the border, a little wider for a finger, so
// they leave the controls by the edges free.
const HANDLES: { handle: ResizeHandle; class: string }[] = [
  { handle: 'n', class: 'inset-x-4 top-0 h-1.5 cursor-ns-resize [@media(pointer:coarse)]:h-2.5' },
  { handle: 's', class: 'inset-x-4 bottom-0 h-1.5 cursor-ns-resize [@media(pointer:coarse)]:h-2.5' },
  { handle: 'w', class: 'inset-y-4 left-0 w-1.5 cursor-ew-resize [@media(pointer:coarse)]:w-2.5' },
  { handle: 'e', class: 'inset-y-4 right-0 w-1.5 cursor-ew-resize [@media(pointer:coarse)]:w-2.5' },
  { handle: 'nw', class: 'left-0 top-0 size-3 cursor-nwse-resize [@media(pointer:coarse)]:size-5' },
  { handle: 'se', class: 'bottom-0 right-0 size-3 cursor-nwse-resize [@media(pointer:coarse)]:size-5' },
  { handle: 'ne', class: 'right-0 top-0 size-3 cursor-nesw-resize [@media(pointer:coarse)]:size-5' },
  { handle: 'sw', class: 'bottom-0 left-0 size-3 cursor-nesw-resize [@media(pointer:coarse)]:size-5' },
];

// A tap with a finger shows or hides the controls; a mouse shows them on hover instead.
const controlsShown = ref(false);
let hideTimer: number | undefined;
let lastPointerType = '';
function onPointerDown(event: PointerEvent) {
  lastPointerType = event.pointerType;
  // The menus open inside the mini call; a press in one (the input volume slider) is the menu's, not a drag.
  if ((event.target as Element | null)?.closest?.('[role="menu"]')) return;
  drag.start(event);
}
function setControlsShown(shown: boolean) {
  controlsShown.value = shown;
  window.clearTimeout(hideTimer);
  if (shown) hideTimer = window.setTimeout(() => (controlsShown.value = false), CONTROLS_SHOWN_MS);
}
function onTap() {
  if (lastPointerType !== 'mouse') setControlsShown(!controlsShown.value);
}
// A control used with a finger keeps the controls in view a while longer.
function onControl(action: () => void) {
  if (controlsShown.value) setControlsShown(true);
  action();
}
onBeforeUnmount(() => {
  window.clearTimeout(hideTimer);
  window.clearTimeout(growTimer);
});
</script>

<template>
  <!-- On desktop it floats above the workspace's top bar and logo (z-1030), still under dialogs and their sheets. -->
  <div ref="area" class="mini-call-area pointer-events-none fixed z-[60] sm:z-[1035]">
    <div
      ref="root"
      data-mini-call
      :data-corner="drag.corner.value"
      :data-controls-shown="String(controlsShown)"
      :data-dragging="String(drag.dragging.value)"
      :data-resizing="String(resize.resizing.value)"
      class="group pointer-events-auto absolute h-[13rem] w-[13.25rem] touch-none select-none overflow-hidden rounded-[1.4rem] shadow-[0_10px_28px_rgba(0,0,0,0.35)] sm:h-48 sm:w-72 lg:h-[13.5rem] lg:w-96"
      :style="rootStyle"
      @pointerdown="onPointerDown"
      @pointermove="drag.move"
      @pointerup="drag.end"
      @pointercancel="drag.end"
    >
      <MiniCallView
        :participants="participants"
        :is-muted="isMuted"
        :is-video-off="isVideoOff"
        :can-pop-out="canPopOut"
        :controls-shown="controlsShown"
        :hold-layout="holdsLayout"
        :resizing="growing"
        :menu-boundary="area"
        :controls-style="controlsStyle"
        :compact="isCompact"
        :meeting-id="meetingId"
        :invite-mode="inviteMode"
        :can-present="canPresent"
        :is-presenting="isPresenting"
        :statuses="statuses"
        :avatar-urls="avatarUrls"
        :poor-connection="poorConnection"
        warning-form="dot"
        @tap="onTap"
        @expand="emit('expand')"
        @pop-out="onControl(() => emit('pop-out'))"
        @mute="onControl(() => emit('mute'))"
        @toggle-video="onControl(() => emit('toggle-video'))"
        @leave="emit('leave')"
        @open-call-screen="emit('open-call-screen')"
        @start-screen-share="emit('start-screen-share')"
        @stop-screen-share="emit('stop-screen-share')"
        @menu-bounds="onMenuBounds"
      />
      <template v-if="!drag.dragging.value && !menuSpace">
        <div
          v-for="handle in HANDLES"
          :key="handle.handle"
          class="absolute z-20"
          :class="handle.class"
          :data-mini-call-resize="handle.handle"
          aria-hidden="true"
          @pointerdown="resize.start($event, handle.handle)"
          @pointermove="resize.move"
          @pointerup="resize.end"
          @pointercancel="resize.end"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
/* The area the tile moves in: the screen minus the safe areas, a margin, and on phones the bottom bar. */
.mini-call-area {
  top: calc(env(safe-area-inset-top, 0px) + 0.75rem);
  right: 1rem;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 1.5rem);
  left: 1rem;
}
@media (max-width: 639px) {
  .mini-call-area {
    bottom: calc(var(--liquid-bar-bottom, env(safe-area-inset-bottom, 0px)) + var(--liquid-bar-height, 0px) + 0.75rem);
  }
}
</style>
