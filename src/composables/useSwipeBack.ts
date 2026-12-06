import { SWIPE_IGNORED_TARGETS } from './useHorizontalSwipe';

/**
 * What keeps its own gesture on a page: fields and media, sliders, and rows that use a rightward swipe themselves,
 * such as a swipe row with leading actions (see SwipeableRow).
 */
const PAGE_EXCLUDED = `${SWIPE_IGNORED_TARGETS}, [role="slider"], [data-claims-swipe-right]`;

const AXIS_LOCK_DISTANCE = 8;
/** A drag right this far goes back. */
const BACK_DISTANCE = 96;

/**
 * Mobile back gesture: a right swipe on the page goes back. The page stays still during the swipe, so going back
 * plays exactly the back button's transition. Drags that start on `excluded` keep their own gesture, and a mouse is
 * left to select text. The page and its scroll areas need `touch-pan-y`, or the browser takes the horizontal pan and
 * cancels the pointer before the swipe can go back.
 */
export function useSwipeBack(options: { onBack: () => void; excluded?: string; disabled?: () => boolean }) {
  let swipe: { pointerId: number; startX: number; startY: number; axis: 'x' | 'y' | null } | null = null;
  let distance = 0;

  function end(event: PointerEvent) {
    if (!swipe || event.pointerId !== swipe.pointerId) return;
    const goesBack = swipe.axis === 'x' && distance >= BACK_DISTANCE;
    swipe = null;
    distance = 0;
    if (goesBack) options.onBack();
  }

  // Capture listeners, bound with `v-bind` on the page: they run before rows under the finger, so a back swipe
  // never also drags one of them.
  return {
    onPointerdownCapture(event: PointerEvent) {
      if (options.disabled?.() || event.pointerType === 'mouse') return;
      if ((event.target as Element | null)?.closest(options.excluded ?? PAGE_EXCLUDED)) return;
      swipe = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, axis: null };
      distance = 0;
    },
    onPointermoveCapture(event: PointerEvent) {
      if (!swipe || event.pointerId !== swipe.pointerId) return;
      const dx = event.clientX - swipe.startX;
      const dy = event.clientY - swipe.startY;
      if (!swipe.axis) {
        if (Math.abs(dx) < AXIS_LOCK_DISTANCE && Math.abs(dy) < AXIS_LOCK_DISTANCE) return;
        swipe.axis = dx > Math.abs(dy) ? 'x' : 'y';
      }
      if (swipe.axis !== 'x') return;
      event.stopPropagation();
      distance = Math.max(0, dx);
    },
    onPointerupCapture: end,
    onPointercancelCapture: end,
  };
}
