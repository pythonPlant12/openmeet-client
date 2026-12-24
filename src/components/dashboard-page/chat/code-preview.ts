import type { InjectionKey } from 'vue';

/** Provided by the window-sized view of a message, where blocks of code are not cut to a preview. */
export const SHOWS_ALL_CODE: InjectionKey<boolean> = Symbol('showsAllCode');
