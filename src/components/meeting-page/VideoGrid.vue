<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onUnmounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { useCallFormFactor } from '@/composables/useCallFormFactor';
import { useCornerDrag } from '@/composables/useCornerDrag';
import { useElementSize } from '@/composables/useOwnWindowObservers';
import {
  type CallFormFactor,
  DEFAULT_TILE_ASPECT,
  type MeetingViewMode,
  PHONE_GRID_PAGE_SIZE,
  TILE_LONG_PRESS_MS,
  callFormFactor,
  fitGridColumns,
  fitTilesInRows,
  gridCells,
  mainVideoFills,
  pagedGridCells,
  selectCallLayout,
} from '@/lib/meeting-layout';
import { swallowNextClick } from '@/lib/swallow-next-click';
import type { UserStatus } from '@/services/social-api';
import type { Participant } from '@/xstate/machines/webrtc/types';

import CallAudio from './CallAudio.vue';
import ParticipantTile from './ParticipantTile.vue';

const props = withDefaults(
  defineProps<{
    activeSpeakerId: string | null;
    /** Everyone talking right now; each of them gets the speaking border. */
    speakingIds?: ReadonlySet<string>;
    participants: Participant[];
    pinnedParticipantId: string | null;
    /** The person's layout choice; null follows the automatic layout for the call's size and form factor. */
    viewMode: MeetingViewMode | null;
    /** Statuses of registered participants, by participant ID. Guests have none. */
    participantStatuses?: Record<string, UserStatus>;
    /** Avatar image URLs of registered participants, keyed by participant ID. */
    participantAvatars?: Record<string, string>;
    /** Full screen: the media fills the whole screen on a near-black background, with nothing around it. */
    fullscreen?: boolean;
    /** Full screen controls are showing, so the strip moves up to stay above them. */
    controlsShown?: boolean;
    /** The call controls are hidden, so the name tags shrink to the mic-off icon. */
    controlsHidden?: boolean;
    /** Leaves your own camera tile out of the layout; your screen share stays. */
    hideOwnCamera?: boolean;
    /**
     * The compact grid of the mini call and the call popout: it fills its parent instead of the screen, lays out
     * for its own size, shows small dark tiles without their own menus, and turns a single tap into `tap`.
     */
    contained?: boolean;
    /** The form factor a contained grid lays out for, in place of its own size's. */
    containedFormFactor?: CallFormFactor;
    /** Plays everyone's audio. The mini call leaves it to the active call's host, which plays it once. */
    withAudio?: boolean;
    /** A tap on a tile of a contained grid acts on that person, as on the call screen, instead of reporting `tap`. */
    tapSelects?: boolean;
  }>(),
  { withAudio: true },
);

const emit = defineEmits<{
  togglePin: [participantId: string];
  toggleFullscreen: [];
  /** Your own tile's menu turns your microphone on or off. */
  toggleMicrophone: [];
  /** A tile's menu mutes that person's microphone for everyone. */
  muteForEveryone: [participantId: string];
  /** A vertical swipe on the video area, such as to show or hide the controls in full screen. */
  swipe: [direction: 'up' | 'down'];
  /** A tap on the big tile of a phone in portrait, which shows everyone in the grid. */
  showGrid: [];
  /** A single tap anywhere on a contained grid. */
  tap: [];
}>();
const { t } = useI18n();

const TILE_GAP = 12;
const PHONE_TILE_GAP = 8;
const CONTAINED_TILE_GAP = 4;
/** A contained strip takes this share of the stage's height. */
const CONTAINED_STRIP_SHARE = 0.28;
/** Height of the strip that floats over the main video with everyone else; it shrinks to fit, then scrolls. */
const STRIP_TILE_HEIGHT = 96;
const WIDE_STRIP_TILE_HEIGHT = 128;
const MIN_STRIP_TILE_HEIGHT = 64;
const STRIP_GAP = 8;
/** Two taps this close together are a double tap, which toggles full screen instead of pinning. */
const DOUBLE_TAP_MS = 280;
/** A finger that moves further than this is scrolling or dragging, not long-pressing. */
const LONG_PRESS_SLOP_PX = 10;
/** A finger that travels at least this far, mostly up or down, is a swipe. */
const SWIPE_MIN_PX = 40;
/** The phone 1:1 self view: a portrait picture about a quarter of the screen wide, inset from the edges. */
const SELF_VIEW_WIDTH_SHARE = 0.28;
const SELF_VIEW_MIN_WIDTH = 88;
const SELF_VIEW_MAX_WIDTH = 144;
const SELF_VIEW_ASPECT = 3 / 4;
const SELF_VIEW_INSET = 12;
/** How long after its last size change the grid counts as being resized. */
const RESIZE_SETTLE_MS = 150;

const root = ref<HTMLElement | null>(null);
const { width: rootWidth, height: rootHeight } = useElementSize(root);
// Tiles animate into a new layout, but follow the grid's own size straight away: resizing the call (the mini
// call's edges, the window) would otherwise leave them trailing behind it, with black space around them.
const isResizing = ref(false);
let resizeSettleTimer: number | undefined;
watch([rootWidth, rootHeight], () => {
  isResizing.value = true;
  window.clearTimeout(resizeSettleTimer);
  resizeSettleTimer = window.setTimeout(() => (isResizing.value = false), RESIZE_SETTLE_MS);
});
const windowFormFactor = useCallFormFactor();
const wideWindow = useMediaQuery('(min-width: 768px)');
// A contained grid lays out for its own box, so a small mini call gets the phone layouts.
const formFactor = computed(() =>
  props.contained
    ? (props.containedFormFactor ?? callFormFactor(rootWidth.value, rootHeight.value))
    : windowFormFactor.value,
);
const isWide = computed(() => !props.contained && wideWindow.value);
const tileSize = (size: 'grid' | 'full') => (props.contained ? 'mobile' : size);
const tilesDark = computed(() => !!props.fullscreen || !!props.contained);
// Phone call screens centre the name tags and open each person's menu from their name tag.
const isPhone = computed(() => formFactor.value !== 'desktop');
// Phones shrink name tags to the mic-off icon while the controls hide; desktop keeps names readable at all times.
const collapsesNameTags = computed(() => !!props.controlsHidden && isPhone.value);
// A lone grid tile in full screen on a phone in portrait sits 0.5rem in from the screen's rounded corners, so its
// own corners follow them (the app sets --device-corner-radius; elsewhere it keeps the usual 1.4rem).
const loneTileRadius = computed(() =>
  props.fullscreen && formFactor.value === 'phone-portrait' && gridParticipants.value.length === 1
    ? 'max(1.4rem, calc(var(--device-corner-radius, 0px) - 0.5rem))'
    : undefined,
);
// In full screen the controls (and a phone's "Add people" card) float over the tiles, so name tags near the
// bottom rise to just above them (by 0.5rem) while they show. The page sets --call-bottom-chrome to their top edge.
const nameTagReserve = computed(() =>
  props.fullscreen && props.controlsShown ? 'calc(var(--call-bottom-chrome) + 0.5rem)' : undefined,
);
const shownParticipants = computed(() =>
  props.hideOwnCamera
    ? props.participants.filter((participant) => !participant.isLocal || participant.screenShareOf)
    : props.participants,
);
const hasParticipants = computed(() => shownParticipants.value.length > 0);
const layout = computed(() =>
  selectCallLayout({
    participants: shownParticipants.value,
    formFactor: formFactor.value,
    viewMode: props.viewMode,
    pinnedParticipantId: props.pinnedParticipantId,
    activeSpeakerId: props.activeSpeakerId,
  }),
);
const byId = computed(() => new Map(props.participants.map((participant) => [participant.id, participant])));
const participantsOf = (ids: readonly string[]) =>
  ids.map((id) => byId.value.get(id)).filter((participant): participant is Participant => !!participant);

const speakerParticipant = computed(() =>
  layout.value.kind === 'speaker' ? (byId.value.get(layout.value.mainId) ?? null) : null,
);
const secondaryParticipants = computed(() =>
  layout.value.kind === 'speaker' ? participantsOf(layout.value.stripIds) : [],
);
const gridParticipants = computed(() => (layout.value.kind === 'grid' ? participantsOf(layout.value.ids) : []));
const selfViewMain = computed(() =>
  layout.value.kind === 'self-view' ? (byId.value.get(layout.value.mainId) ?? null) : null,
);
const selfViewSelf = computed(() =>
  layout.value.kind === 'self-view' ? (byId.value.get(layout.value.selfId) ?? null) : null,
);
const isSpeaking = (participant: Participant) =>
  props.participants.length > 1 && !!props.speakingIds?.has(participant.id);
const isTileFullscreen = (participant: Participant) =>
  !!props.fullscreen && props.pinnedParticipantId === participant.id;

// Each video reports its own shape, so the speaker layout keeps portrait phone cameras and screens uncropped.
const aspects = reactive(new Map<string, number>());
function setAspect(participantId: string, aspect: number) {
  if (Math.abs((aspects.get(participantId) ?? 0) - aspect) > 0.01) aspects.set(participantId, aspect);
}
const aspectOf = (participant: Participant) =>
  participant.stream && participant.videoEnabled
    ? (aspects.get(participant.id) ?? DEFAULT_TILE_ASPECT)
    : DEFAULT_TILE_ASPECT;

// Grid: equal cells fill the area and the videos cover them, so no space is wasted. Tiles are absolutely placed
// in one keyed list, so a new arrangement moves them instead of remounting their videos.
const gridArea = ref<HTMLElement | null>(null);
const { width: gridWidth, height: gridHeight } = useElementSize(gridArea);
const gridGap = computed(() => {
  if (props.contained) return CONTAINED_TILE_GAP;
  return formFactor.value === 'phone-portrait' ? PHONE_TILE_GAP : TILE_GAP;
});
const gridColumns = computed(() => {
  if (layout.value.kind !== 'grid') return 1;
  return (
    layout.value.columns ??
    fitGridColumns(gridParticipants.value.length, gridWidth.value, gridHeight.value, gridGap.value)
  );
});
// Phone grid pages: four tiles at most fill each page, and the area scrolls sideways one page at a time.
const isGridPaged = computed(() => layout.value.kind === 'grid' && !!layout.value.paged);
const gridPageCount = computed(() =>
  isGridPaged.value ? Math.max(1, Math.ceil(gridParticipants.value.length / PHONE_GRID_PAGE_SIZE)) : 1,
);
const gridPage = ref(0);
const gridPageLeft = (page: number) => page * (gridWidth.value + gridGap.value);
const gridContentStyle = computed(() =>
  gridPageCount.value > 1 ? { width: `${gridPageLeft(gridPageCount.value - 1) + gridWidth.value}px` } : {},
);
// When people leave and a page disappears, the grid shows the last page that is left.
watch(gridPageCount, (count) => {
  if (gridPage.value > count - 1) showGridPage(count - 1);
});
// Only the shown page plays video; everyone's audio plays from CallAudio (see `offscreen` on the tile).
const isOffPage = (index: number) => isGridPaged.value && Math.floor(index / PHONE_GRID_PAGE_SIZE) !== gridPage.value;
function showGridPage(page: number) {
  const target = Math.min(gridPageCount.value - 1, Math.max(0, page));
  gridArea.value?.scrollTo?.({ left: gridPageLeft(target), behavior: 'smooth' });
  gridPage.value = target;
}
function handleGridScroll() {
  const area = gridArea.value;
  const pageWidth = gridWidth.value + gridGap.value;
  if (area && pageWidth > 0) gridPage.value = Math.round(area.scrollLeft / pageWidth);
}
const gridBoxes = computed(() => {
  const cells = isGridPaged.value
    ? pagedGridCells(gridParticipants.value.length, gridWidth.value, gridHeight.value, gridGap.value)
    : gridCells(
        gridParticipants.value.length,
        gridColumns.value,
        gridWidth.value,
        gridHeight.value,
        gridGap.value,
        layout.value.kind === 'grid' && layout.value.columns !== null,
      );
  return new Map(gridParticipants.value.map((participant, index) => [participant.id, cells[index]]));
});
const gridStyle = (participant: Participant) => {
  const box = gridBoxes.value.get(participant.id);
  return box
    ? { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }
    : { visibility: 'hidden' as const };
};

// Speaker view: the main video takes the whole stage. On a phone it fills it when it has the stage's orientation;
// on desktop, and in full screen, it always shows whole at its own shape. Everyone else sits in a strip over
// the stage's bottom edge.
const stage = ref<HTMLElement | null>(null);
const { width: stageWidth, height: stageHeight } = useElementSize(stage);
const mainFills = computed(() => {
  const participant = speakerParticipant.value;
  if (!participant || participant.screenShareOf) return false;
  return mainVideoFills(
    aspectOf(participant),
    stageWidth.value,
    stageHeight.value,
    !!props.fullscreen || !isPhone.value,
  );
});
const mainStyle = computed(() => {
  const participant = speakerParticipant.value;
  if (!participant || mainFills.value) return { width: '100%', height: '100%' };
  const aspect = aspectOf(participant);
  const [row] = fitTilesInRows([aspect], stageWidth.value, stageHeight.value, 0);
  return row ? { width: `${Math.floor(row.height * aspect)}px`, height: `${row.height}px` } : {};
});
// Phones keep the strip tiles at full size and let the strip scroll sideways; larger screens shrink them to fit.
const stripHeight = computed(() => {
  if (props.contained) return Math.max(32, Math.round(stageHeight.value * CONTAINED_STRIP_SHARE));
  const preferred = isWide.value ? WIDE_STRIP_TILE_HEIGHT : STRIP_TILE_HEIGHT;
  if (isPhone.value) return preferred;
  const aspectSum = secondaryParticipants.value.reduce((sum, participant) => sum + aspectOf(participant), 0);
  const available = stageWidth.value - 24 - STRIP_GAP * (secondaryParticipants.value.length - 1);
  if (!aspectSum || available <= 0) return preferred;
  return Math.max(MIN_STRIP_TILE_HEIGHT, Math.min(preferred, Math.floor(available / aspectSum)));
});
// Desktop: the strip floats over the bottom of the stage, as in full screen, and a toggle collapses it. Out of
// full screen the stage runs from the top down to the toggle's row above the controls, whether the strip shows
// or not, with the speaker whole at its top; showing the strip lays it over the speaker rather than shrinking
// it. In full screen the toggle shows with the controls. Phones keep the floating strip with no toggle. A
// collapsed strip hides everyone else, your own view included.
const STRIP_TOGGLE_SPACE = 32;
const hasStrip = computed(() => secondaryParticipants.value.length > 0);
const stripCollapsible = computed(() => hasStrip.value && !isPhone.value && !props.contained);
const isStripCollapsed = ref(false);
const showsStrip = computed(() => hasStrip.value && !(stripCollapsible.value && isStripCollapsed.value));
const showsStripToggle = computed(() => stripCollapsible.value && (!props.fullscreen || !!props.controlsShown));
const windowedDesktopStage = computed(() => stripCollapsible.value && !props.fullscreen);
const stageStyle = computed(() =>
  windowedDesktopStage.value ? { height: `calc(100% - ${STRIP_TOGGLE_SPACE}px)` } : { height: '100%' },
);
// The toggle sits 0.5rem above the strip (which sits 0.5rem above the controls in full screen while they show,
// and 1.5rem up from the bottom otherwise), or where the strip was while it is collapsed.
const stripToggleStyle = computed(() => {
  const stripBottom = props.fullscreen ? 'calc(var(--call-bottom-chrome) + 0.5rem)' : '1.5rem';
  if (isStripCollapsed.value) return { bottom: props.fullscreen ? stripBottom : '0.25rem' };
  return { bottom: `calc(${stripBottom} + ${stripHeight.value}px + 0.5rem)` };
});

const stripStyle = (participant: Participant) => ({
  width: `${Math.floor(stripHeight.value * aspectOf(participant))}px`,
});

// Phone 1:1: the other person fills the area and your own view is a small picture in a corner. Dragging it
// moves it with the finger; letting go snaps it to the nearest corner. A drag is not a tap: the click that
// follows must not pin.
const selfViewArea = ref<HTMLElement | null>(null);
const selfViewElement = ref<HTMLElement | null>(null);
const { width: selfAreaWidth, height: selfAreaHeight } = useElementSize(selfViewArea);
const selfViewDrag = useCornerDrag({ element: selfViewElement, area: selfViewArea, onDragEnd: swallowNextClick });
const selfViewCorner = selfViewDrag.corner;
const selfViewWidth = computed(() =>
  Math.round(
    Math.min(
      SELF_VIEW_MAX_WIDTH,
      Math.max(props.contained ? 0 : SELF_VIEW_MIN_WIDTH, selfAreaWidth.value * SELF_VIEW_WIDTH_SHARE),
    ),
  ),
);
const selfViewHeight = computed(() => Math.round(selfViewWidth.value / SELF_VIEW_ASPECT));
// In full screen the corner picture covers the whole screen's corners, so it keeps clear of the notch and the
// home indicator, and, while the controls show, sits below the top bar and above the controls (and a phone's
// "Add people" card), sliding with them.
const selfViewEdges = computed(() => {
  if (!props.fullscreen) {
    return { top: `${SELF_VIEW_INSET}px`, bottom: `calc(var(--contained-chrome, 0px) + ${SELF_VIEW_INSET}px)` };
  }
  if (props.controlsShown) return { top: 'var(--call-area-top)', bottom: 'calc(var(--call-bottom-chrome) + 0.5rem)' };
  return {
    top: `calc(env(safe-area-inset-top) + ${SELF_VIEW_INSET}px)`,
    bottom: `calc(env(safe-area-inset-bottom) + ${SELF_VIEW_INSET}px)`,
  };
});
const selfViewStyle = computed(() => {
  const [vertical, horizontal] = selfViewCorner.value.split('-');
  const left = horizontal === 'left' ? SELF_VIEW_INSET : selfAreaWidth.value - selfViewWidth.value - SELF_VIEW_INSET;
  const top =
    vertical === 'top'
      ? selfViewEdges.value.top
      : `calc(${selfAreaHeight.value - selfViewHeight.value}px - ${selfViewEdges.value.bottom})`;
  return {
    left: `${left}px`,
    top,
    width: `${selfViewWidth.value}px`,
    height: `${selfViewHeight.value}px`,
    ...selfViewDrag.style.value,
  };
});

// One tap on a tile acts on that person (see `tapTile`); a double tap anywhere toggles full screen. The single tap waits
// a moment so a double tap does not also pin. Keyboard presses (no pointer detail) act at once. A touch held
// still for `TILE_LONG_PRESS_MS` is a long-press instead, which opens a tile's menu (ParticipantTile), so its click does
// nothing.
let lastTapAt = 0;
let pendingTap: number | undefined;
let longPressTimer: number | undefined;
let longPressStart: { x: number; y: number } | null = null;
let longPressFired = false;
function cancelLongPress() {
  window.clearTimeout(longPressTimer);
  longPressTimer = undefined;
  longPressStart = null;
}
function handleCanvasPointerDown(event: PointerEvent) {
  cancelLongPress();
  longPressFired = false;
  if (event.pointerType === 'mouse') return;
  longPressStart = { x: event.clientX, y: event.clientY };
  longPressTimer = window.setTimeout(() => {
    longPressTimer = undefined;
    longPressStart = null;
    longPressFired = true;
  }, TILE_LONG_PRESS_MS);
}
function handleCanvasPointerMove(event: PointerEvent) {
  if (!longPressStart) return;
  if (Math.hypot(event.clientX - longPressStart.x, event.clientY - longPressStart.y) > LONG_PRESS_SLOP_PX) {
    cancelLongPress();
  }
}
// Touch events rather than pointer events, since the browser cancels a pointer as soon as a pan starts. On phones
// the video area only lets the browser pan sideways (`touch-pan-x`), so a vertical swipe never turns into a page
// scroll or pull-to-refresh that cancels the touch. The swipe counts as soon as the finger has travelled far
// enough, so a phone browser that cancels the touch before it ends still gets it.
let swipeStart: { x: number; y: number } | null = null;
function handleCanvasTouchStart(event: TouchEvent) {
  const touch = event.touches[0];
  swipeStart = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
}
function handleCanvasTouchMove(event: TouchEvent) {
  const touch = event.touches[0];
  if (!swipeStart || !touch || event.touches.length !== 1) return;
  const dx = touch.clientX - swipeStart.x;
  const dy = touch.clientY - swipeStart.y;
  if (Math.abs(dy) < SWIPE_MIN_PX || Math.abs(dy) <= Math.abs(dx) * 1.5) return;
  swipeStart = null;
  cancelLongPress();
  emit('swipe', dy < 0 ? 'up' : 'down');
}
function handleCanvasTouchEnd() {
  swipeStart = null;
}
// A phone in portrait moves between the big tile and everyone: a small tile (the corner picture or one in the
// strip) takes the big tile, and the big tile hands over to the grid of pages of 4. Elsewhere a tap pins or
// unpins the person.
function tapTile(participantId: string) {
  const current = layout.value;
  const isMainTile = (current.kind === 'speaker' || current.kind === 'self-view') && current.mainId === participantId;
  if (formFactor.value === 'phone-portrait' && isMainTile) emit('showGrid');
  else emit('togglePin', participantId);
}
const reportsTaps = computed(() => !!props.contained && !props.tapSelects);
function clearPendingTap() {
  (root.value?.ownerDocument.defaultView ?? window).clearTimeout(pendingTap);
  pendingTap = undefined;
}
function handleCanvasClick(event: MouseEvent) {
  const participantId = (event.target as Element | null)?.closest<HTMLElement>('[data-testid="participant-tile"]')
    ?.dataset.participantId;
  if (event.detail === 0) {
    if (reportsTaps.value) emit('tap');
    else if (participantId) tapTile(participantId);
    return;
  }
  if (longPressFired) {
    longPressFired = false;
    return;
  }
  const now = Date.now();
  if (now - lastTapAt < DOUBLE_TAP_MS) {
    clearPendingTap();
    lastTapAt = 0;
    emit('toggleFullscreen');
    return;
  }
  lastTapAt = now;
  clearPendingTap();
  // The popout shows in a window of its own, and the browser slows down the timers of the hidden page behind it.
  const view = root.value?.ownerDocument.defaultView ?? window;
  if (reportsTaps.value) {
    pendingTap = view.setTimeout(() => {
      pendingTap = undefined;
      emit('tap');
    }, DOUBLE_TAP_MS);
    return;
  }
  pendingTap = participantId
    ? view.setTimeout(() => {
        pendingTap = undefined;
        tapTile(participantId);
      }, DOUBLE_TAP_MS)
    : undefined;
}
onBeforeUnmount(clearPendingTap);
onUnmounted(() => {
  window.clearTimeout(resizeSettleTimer);
  cancelLongPress();
});

// "Full screen" on a tile shows that person alone: it pins them, then enters full screen. On the tile already
// shown in full screen it leaves full screen.
function showTileFullscreen(participant: Participant) {
  if (isTileFullscreen(participant)) {
    emit('toggleFullscreen');
    return;
  }
  if (props.pinnedParticipantId !== participant.id) emit('togglePin', participant.id);
  if (!props.fullscreen) emit('toggleFullscreen');
}

// Strip tiles on phones hide names to keep the small videos clear; the tile's menu reveals one.
const revealedNames = reactive(new Set<string>());
function toggleName(participantId: string) {
  if (revealedNames.has(participantId)) revealedNames.delete(participantId);
  else revealedNames.add(participantId);
}
</script>

<template>
  <div
    ref="root"
    class="relative h-full w-full flex-1 select-none [-webkit-touch-callout:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-harbor-accent"
    data-testid="meeting-video-canvas"
    :data-view-mode="layout.kind === 'speaker' ? 'speaker' : 'grid'"
    :data-layout="layout.kind"
    :data-fullscreen="fullscreen ? 'true' : undefined"
    :data-resizing="isResizing || undefined"
    tabindex="0"
    :aria-label="t('meeting.actions.videoCanvas')"
    :class="contained ? 'touch-none' : isPhone ? 'touch-pan-x' : 'touch-manipulation'"
    @pointerdown="handleCanvasPointerDown"
    @pointermove="handleCanvasPointerMove"
    @pointerup="cancelLongPress"
    @pointercancel="cancelLongPress"
    @touchstart.passive="handleCanvasTouchStart"
    @touchmove.passive="handleCanvasTouchMove"
    @touchend="handleCanvasTouchEnd"
    @touchcancel="handleCanvasTouchEnd"
    @click="handleCanvasClick"
  >
    <!-- Everyone's audio, whatever the layout shows or hides. -->
    <CallAudio v-if="withAudio" :participants="participants" />
    <!-- The video area fills the space between the call screen's top bar and its controls, which the page sets as
         --call-area-top and --call-area-bottom, so no tile hides under either. In full screen it takes the whole
         screen. -->
    <div
      v-if="hasParticipants"
      :class="
        contained
          ? 'absolute inset-0'
          : fullscreen
            ? 'fixed inset-0 z-[35] bg-harbor-stage'
            : 'fixed inset-x-0 bottom-[var(--call-area-bottom)] top-[var(--call-area-top)]'
      "
    >
      <Transition name="meeting-layout" mode="out-in">
        <div
          v-if="layout.kind === 'grid'"
          key="grid"
          class="absolute inset-0"
          :class="[contained ? 'p-0' : 'p-2 sm:p-4', gridPageCount > 1 ? 'pb-6 sm:pb-6' : '']"
        >
          <div
            ref="gridArea"
            class="size-full"
            :class="
              gridPageCount > 1
                ? 'snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
                : 'relative'
            "
            data-testid="participant-grid"
            :data-columns="gridColumns"
            :data-pages="gridPageCount"
            @scroll.passive="handleGridScroll"
          >
            <div class="relative size-full" :style="gridContentStyle">
              <span
                v-for="page in gridPageCount > 1 ? gridPageCount : 0"
                :key="`page-${page}`"
                class="pointer-events-none absolute inset-y-0 snap-start"
                :style="{ left: `${gridPageLeft(page - 1)}px`, width: `${gridWidth}px` }"
                aria-hidden="true"
              />
              <ParticipantTile
                v-for="(participant, index) in gridParticipants"
                :key="participant.id"
                class="meeting-grid-tile !absolute"
                :style="gridStyle(participant)"
                :participant="participant"
                :status="participantStatuses?.[participant.id]"
                :avatar-url="participantAvatars?.[participant.id]"
                :speaking="isSpeaking(participant)"
                :dark="tilesDark"
                :collapsed="collapsesNameTags"
                :controls-reserve="nameTagReserve"
                :corner-radius="loneTileRadius"
                :show-actions="!contained"
                fit="cover"
                :size="tileSize('grid')"
                :offscreen="isOffPage(index)"
                :is-expanded="pinnedParticipantId === participant.id"
                :is-fullscreen="isTileFullscreen(participant)"
                @aspect="setAspect(participant.id, $event)"
                @toggle-pin="emit('togglePin', participant.id)"
                @toggle-fullscreen="showTileFullscreen(participant)"
                @toggle-microphone="emit('toggleMicrophone')"
                @mute-for-everyone="emit('muteForEveryone', participant.id)"
              />
            </div>
          </div>
          <!-- With a mouse, arrows move between the pages; touch screens swipe. -->
          <template v-if="gridPageCount > 1 && !isPhone && !contained">
            <button
              v-if="gridPage > 0"
              type="button"
              class="call-button call-chip absolute left-4 top-1/2 z-10 size-10 -translate-y-1/2 sm:left-6"
              :aria-label="t('meeting.actions.previousPage')"
              data-grid-page-previous
              @click.stop="showGridPage(gridPage - 1)"
            >
              <ChevronLeft class="size-5" />
            </button>
            <button
              v-if="gridPage < gridPageCount - 1"
              type="button"
              class="call-button call-chip absolute right-4 top-1/2 z-10 size-10 -translate-y-1/2 sm:right-6"
              :aria-label="t('meeting.actions.nextPage')"
              data-grid-page-next
              @click.stop="showGridPage(gridPage + 1)"
            >
              <ChevronRight class="size-5" />
            </button>
          </template>
          <!-- Page dots: which of the grid's pages shows, for calls with more than four tiles. -->
          <div
            v-if="gridPageCount > 1"
            class="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5"
            data-testid="grid-pages"
            aria-hidden="true"
          >
            <span
              v-for="page in gridPageCount"
              :key="page"
              class="size-1.5 rounded-full transition-colors duration-200"
              :class="page - 1 === gridPage ? 'bg-harbor-ink' : 'bg-harbor-ink/30'"
              :data-active="page - 1 === gridPage ? 'true' : undefined"
            />
          </div>
        </div>

        <div
          v-else-if="layout.kind === 'self-view'"
          key="self-view"
          class="absolute inset-0"
          :class="fullscreen ? '' : contained ? 'p-0' : 'p-2'"
        >
          <div ref="selfViewArea" class="relative size-full">
            <ParticipantTile
              v-if="selfViewMain"
              :participant="selfViewMain"
              :status="participantStatuses?.[selfViewMain.id]"
              :avatar-url="participantAvatars?.[selfViewMain.id]"
              :speaking="isSpeaking(selfViewMain)"
              :dark="tilesDark"
              :collapsed="collapsesNameTags"
              :controls-reserve="nameTagReserve"
              :bleed="fullscreen"
              :show-actions="!contained"
              fit="cover"
              :size="tileSize('full')"
              :is-fullscreen="isTileFullscreen(selfViewMain)"
              @aspect="setAspect(selfViewMain.id, $event)"
              @toggle-pin="emit('togglePin', selfViewMain.id)"
              @toggle-fullscreen="showTileFullscreen(selfViewMain)"
              @toggle-microphone="emit('toggleMicrophone')"
              @mute-for-everyone="emit('muteForEveryone', selfViewMain.id)"
            />
            <div
              v-if="selfViewSelf"
              ref="selfViewElement"
              class="absolute z-10 touch-none select-none shadow-[0_10px_28px_rgba(0,0,0,0.35)]"
              :class="contained ? 'rounded-[0.75rem]' : 'rounded-[1.4rem]'"
              :style="selfViewStyle"
              data-testid="self-view"
              :data-corner="selfViewCorner"
              :title="t('meeting.participant.selfView')"
              @pointerdown="!contained && selfViewDrag.start($event)"
              @pointermove="!contained && selfViewDrag.move($event)"
              @pointerup="!contained && selfViewDrag.end($event)"
              @pointercancel="!contained && selfViewDrag.end($event)"
            >
              <ParticipantTile
                :participant="selfViewSelf"
                :status="participantStatuses?.[selfViewSelf.id]"
                :avatar-url="participantAvatars?.[selfViewSelf.id]"
                :speaking="isSpeaking(selfViewSelf)"
                :dark="tilesDark"
                :collapsed="collapsesNameTags"
                size="mobile"
                fit="cover"
                :show-name-tag="false"
                :show-actions="false"
                @aspect="setAspect(selfViewSelf.id, $event)"
              />
            </div>
          </div>
        </div>

        <div v-else key="speaker" class="absolute inset-0" :class="fullscreen ? '' : contained ? 'p-0' : 'p-2 sm:p-4'">
          <div
            ref="stage"
            class="relative flex w-full justify-center"
            :class="windowedDesktopStage ? 'items-start' : 'items-center'"
            :style="stageStyle"
            data-testid="speaker-stage"
          >
            <ParticipantTile
              v-if="speakerParticipant"
              :style="mainStyle"
              :participant="speakerParticipant"
              :status="participantStatuses?.[speakerParticipant.id]"
              :avatar-url="participantAvatars?.[speakerParticipant.id]"
              :speaking="isSpeaking(speakerParticipant)"
              :fit="mainFills ? 'cover' : 'contain'"
              :dark="tilesDark"
              :collapsed="collapsesNameTags"
              :controls-reserve="nameTagReserve"
              :bleed="fullscreen"
              :show-actions="!contained"
              :size="tileSize('full')"
              :is-expanded="pinnedParticipantId === speakerParticipant.id"
              :is-fullscreen="isTileFullscreen(speakerParticipant)"
              @aspect="setAspect(speakerParticipant.id, $event)"
              @toggle-pin="emit('togglePin', speakerParticipant.id)"
              @toggle-fullscreen="showTileFullscreen(speakerParticipant)"
              @toggle-microphone="emit('toggleMicrophone')"
              @mute-for-everyone="emit('muteForEveryone', speakerParticipant.id)"
            />
          </div>

          <button
            v-if="showsStripToggle"
            type="button"
            class="call-button call-chip absolute left-1/2 z-10 h-6 w-12 -translate-x-1/2 [&_svg]:!size-4"
            :style="stripToggleStyle"
            :aria-label="t(isStripCollapsed ? 'meeting.actions.showStrip' : 'meeting.actions.hideStrip')"
            :aria-expanded="!isStripCollapsed"
            data-strip-toggle
            @click.stop="isStripCollapsed = !isStripCollapsed"
          >
            <ChevronUp v-if="isStripCollapsed" />
            <ChevronDown v-else />
          </button>

          <!-- Everyone else: a strip over the bottom of the stage, above the controls while they show in full
               screen. It scrolls sideways, never up or down, when it does not fit, which would cut shadows off into
               square corners, so a thin line sets its tiles apart instead. -->
          <div
            v-if="showsStrip"
            class="pointer-events-none absolute inset-x-0 flex justify-center px-3 transition-[bottom] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            :class="
              contained
                ? 'bottom-[calc(var(--contained-chrome,0px)+0.25rem)] px-1'
                : fullscreen && controlsShown
                  ? 'bottom-[calc(var(--call-bottom-chrome)+0.5rem)]'
                  : 'bottom-[calc(env(safe-area-inset-bottom)+1rem)] sm:bottom-6'
            "
          >
            <div
              class="pointer-events-auto max-w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              data-testid="participant-strip"
            >
              <div class="flex w-max gap-2" :style="{ height: `${stripHeight}px` }">
                <div
                  v-for="participant in secondaryParticipants"
                  :key="participant.id"
                  class="relative h-full shrink-0 snap-start after:pointer-events-none after:absolute after:inset-0 after:rounded-[1.4rem] after:ring-1 after:ring-inset after:ring-harbor-ink/15 [&_[data-participant-surface]]:shadow-none"
                  :style="stripStyle(participant)"
                >
                  <ParticipantTile
                    :participant="participant"
                    :status="participantStatuses?.[participant.id]"
                    :avatar-url="participantAvatars?.[participant.id]"
                    :speaking="isSpeaking(participant)"
                    :dark="tilesDark"
                    :collapsed="collapsesNameTags"
                    size="mobile"
                    :show-actions="!contained"
                    :show-name-tag="!contained && (isWide || revealedNames.has(participant.id))"
                    :name-toggle="!isWide"
                    :is-expanded="pinnedParticipantId === participant.id"
                    :is-fullscreen="isTileFullscreen(participant)"
                    @aspect="setAspect(participant.id, $event)"
                    @toggle-pin="emit('togglePin', participant.id)"
                    @toggle-fullscreen="showTileFullscreen(participant)"
                    @toggle-microphone="emit('toggleMicrophone')"
                    @mute-for-everyone="emit('muteForEveryone', participant.id)"
                    @toggle-name="toggleName(participant.id)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.meeting-grid-tile {
  transition:
    left 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    top 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    width 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    height 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.3s,
    box-shadow 0.3s;
}

[data-resizing] .meeting-grid-tile {
  transition:
    border-color 0.3s,
    box-shadow 0.3s;
}

.meeting-layout-enter-active,
.meeting-layout-leave-active {
  transition: opacity 0.2s ease;
}

.meeting-layout-leave-active {
  pointer-events: none;
}

.meeting-layout-enter-from,
.meeting-layout-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .meeting-grid-tile,
  .meeting-layout-enter-active,
  .meeting-layout-leave-active {
    transition: none;
  }
}
</style>
