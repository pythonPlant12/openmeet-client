import type { InjectionKey, Ref } from 'vue';

/**
 * A box that keeps the menus opened inside it, instead of the page's body and viewport. The mini call provides
 * one, so its menus show in it, in the call's dark style, and stay within its edges.
 */
export interface MenuContainer {
  /** Where the menus portal to. */
  target: Readonly<Ref<HTMLElement | null>>;
  /** The box the menus flip and shift to stay inside. */
  boundary: Readonly<Ref<HTMLElement | null>>;
}

export const menuContainerKey: InjectionKey<MenuContainer> = Symbol('menuContainer');
/** How far menus stay inside a container's edges. */
export const MENU_CONTAINER_PADDING = 6;

/** Where a container's open menus reach, in the page's coordinates. */
export interface MenuBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
