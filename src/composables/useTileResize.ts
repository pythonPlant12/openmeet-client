import { type MaybeRefOrGetter, type Ref, ref, toValue } from 'vue';

export interface TileSize {
  width: number;
  height: number;
}

/** A resize handle: an edge (`n`, `e`, `s`, `w`) or a corner (`ne`, `nw`, `se`, `sw`) of the tile. */
export type ResizeHandle = 'n' | 'e' | 's' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface TileResizeOptions {
  /** The tile being resized. */
  element: Ref<HTMLElement | null>;
  /** The area the tile stays inside; it caps the size. */
  area: Ref<HTMLElement | null>;
  initialSize?: TileSize | null;
  minWidth: MaybeRefOrGetter<number>;
  minHeight: MaybeRefOrGetter<number>;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Resizes a corner tile (the mini call) from any edge or corner: pulling a handle outward makes the tile bigger,
 * pulling it inward smaller. The tile's position is the caller's (the mini call stays pinned to its corner), so
 * only the size changes here. Until the first resize the size is null and the tile keeps its stylesheet size.
 */
export function useTileResize(options: TileResizeOptions) {
  const size = ref<TileSize | null>(options.initialSize ?? null);
  const resizing = ref(false);
  let resize: {
    pointerId: number;
    /** How the pointer's movement turns into growth: -1 for the left and top edges, 1 for the right and bottom. */
    signX: number;
    signY: number;
    startX: number;
    startY: number;
    width: number;
    height: number;
    maxWidth: number;
    maxHeight: number;
  } | null = null;

  function start(event: PointerEvent, handle: ResizeHandle) {
    const element = options.element.value;
    const area = options.area.value;
    if (event.button !== 0 || !element || !area) return;
    // The tile's own drag starts on the same press; a handle keeps it to itself.
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    const view = element.getBoundingClientRect();
    const bounds = area.getBoundingClientRect();
    resize = {
      pointerId: event.pointerId,
      signX: handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0,
      signY: handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0,
      startX: event.clientX,
      startY: event.clientY,
      width: view.width,
      height: view.height,
      maxWidth: bounds.width,
      maxHeight: bounds.height,
    };
    resizing.value = true;
  }

  function move(event: PointerEvent) {
    if (!resize || event.pointerId !== resize.pointerId) return;
    const dx = (event.clientX - resize.startX) * resize.signX;
    const dy = (event.clientY - resize.startY) * resize.signY;
    size.value = {
      width: resize.signX ? clamp(resize.width + dx, toValue(options.minWidth), resize.maxWidth) : resize.width,
      height: resize.signY ? clamp(resize.height + dy, toValue(options.minHeight), resize.maxHeight) : resize.height,
    };
  }

  function end(event: PointerEvent) {
    if (!resize || event.pointerId !== resize.pointerId) return;
    resize = null;
    resizing.value = false;
  }

  return { size, resizing, start, move, end };
}
