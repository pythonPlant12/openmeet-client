import { useResizeObserver } from '@vueuse/core';
import { type Ref, computed, onScopeDispose, ref, watch } from 'vue';

const STORAGE_KEY = 'openmeet.dashboard.sidebar-width';
/** The rail of pictures and icons. */
export const SIDEBAR_COLLAPSED_WIDTH = 88;
export const SIDEBAR_MIN_WIDTH = 288;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 416;
/** Dragged narrower than this, the sidebar snaps to the rail; dragged wider again, it opens. */
export const SIDEBAR_COLLAPSE_BELOW = 200;
/** The open chat always keeps at least this much room. */
const MIN_CHAT_WIDTH = 420;
const KEY_STEP = 16;

interface StoredSize {
  width: number;
  collapsed: boolean;
}

function clampWidth(width: number, maxWidth = SIDEBAR_MAX_WIDTH) {
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN_WIDTH), Math.max(SIDEBAR_MIN_WIDTH, maxWidth)));
}

function readStoredSize(): StoredSize {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const [width, collapsed] = (stored ?? '').split(':');
    const parsed = Number(width);
    if (Number.isFinite(parsed) && parsed > 0)
      return { width: clampWidth(parsed), collapsed: collapsed === 'collapsed' };
  } catch {
    // Without storage the sidebar opens at its default width.
  }
  return { width: SIDEBAR_DEFAULT_WIDTH, collapsed: false };
}

/**
 * The desktop sidebar's width, set by dragging the handle on its edge. Dragged almost fully left it collapses to a
 * rail that shows only pictures and icons; the open width is kept for when it opens again. The size is a per-device
 * preference, so it lives in local storage.
 */
export function useSidebarResize(container: Ref<HTMLElement | null | undefined>) {
  const stored = readStoredSize();
  const width = ref(stored.width);
  const collapsed = ref(stored.collapsed);
  const isResizing = ref(false);
  const containerWidth = ref(0);
  useResizeObserver(container, ([entry]) => (containerWidth.value = entry?.contentRect.width ?? 0));
  // A narrow window gives the chat its room first; the chosen width comes back when the window widens.
  const maxWidth = computed(() =>
    containerWidth.value ? Math.min(SIDEBAR_MAX_WIDTH, containerWidth.value - MIN_CHAT_WIDTH) : SIDEBAR_MAX_WIDTH,
  );
  /** The width the grid gives the sidebar. */
  const shownWidth = computed(() =>
    collapsed.value ? SIDEBAR_COLLAPSED_WIDTH : clampWidth(width.value, maxWidth.value),
  );

  watch([width, collapsed], () => {
    try {
      localStorage.setItem(STORAGE_KEY, `${width.value}:${collapsed.value ? 'collapsed' : 'open'}`);
    } catch {
      // The size then lasts for this visit only.
    }
  });

  function resizeTo(x: number) {
    if (x < SIDEBAR_COLLAPSE_BELOW) {
      collapsed.value = true;
      return;
    }
    collapsed.value = false;
    width.value = clampWidth(x, maxWidth.value);
  }

  let pointerId: number | null = null;
  let containerLeft = 0;
  let restoreBodyStyle: (() => void) | null = null;

  function stopResizing() {
    pointerId = null;
    isResizing.value = false;
    restoreBodyStyle?.();
    restoreBodyStyle = null;
  }

  function handlePointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture?.(event.pointerId);
    pointerId = event.pointerId;
    containerLeft = container.value?.getBoundingClientRect().left ?? 0;
    isResizing.value = true;
    // The resize cursor stays while the pointer leaves the thin handle, and dragging selects no text.
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    restoreBodyStyle = () => Object.assign(document.body.style, { cursor, userSelect });
  }

  function handlePointerMove(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    resizeTo(event.clientX - containerLeft);
  }

  function handlePointerUp(event: PointerEvent) {
    if (event.pointerId === pointerId) stopResizing();
  }

  function toggleCollapsed() {
    collapsed.value = !collapsed.value;
  }

  // Arrow keys move the edge, and past the narrowest width collapse it; Enter collapses or opens; Home and End
  // jump to the rail and the widest.
  function handleKeydown(event: KeyboardEvent) {
    const shown = shownWidth.value;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => {
        if (!collapsed.value) resizeTo(shown - KEY_STEP < SIDEBAR_MIN_WIDTH ? 0 : shown - KEY_STEP);
      },
      ArrowRight: () => (collapsed.value ? (collapsed.value = false) : resizeTo(shown + KEY_STEP)),
      Home: () => resizeTo(0),
      End: () => resizeTo(SIDEBAR_MAX_WIDTH),
      Enter: toggleCollapsed,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  onScopeDispose(stopResizing);

  return {
    width,
    collapsed,
    isResizing,
    shownWidth,
    maxWidth,
    toggleCollapsed,
    handlers: {
      pointerdown: handlePointerDown,
      pointermove: handlePointerMove,
      pointerup: handlePointerUp,
      pointercancel: handlePointerUp,
      lostpointercapture: handlePointerUp,
      keydown: handleKeydown,
      dblclick: toggleCollapsed,
    },
  };
}
