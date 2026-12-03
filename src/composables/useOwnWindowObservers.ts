import { tryOnScopeDispose } from '@vueuse/core';
import { type Ref, shallowRef, watch } from 'vue';

// VueUse's useElementSize and useElementVisibility, observing with the element's own window. The call popout
// renders the call into another window from this page, and WebKit (the macOS and iOS app) tells only that
// window's observers about the elements it lays out, so observers from this page would never see the popout
// resize. Elsewhere the element's own window is this page's, and these behave like VueUse's.

function ownWindow(element: Element) {
  return (element.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
}

export function useElementSize(target: Ref<HTMLElement | null>, options: { box?: 'content-box' | 'border-box' } = {}) {
  const width = shallowRef(0);
  const height = shallowRef(0);
  let observer: ResizeObserver | null = null;
  const stop = watch(
    target,
    (element) => {
      observer?.disconnect();
      observer = null;
      if (!element) return;
      const view = ownWindow(element);
      if (!('ResizeObserver' in view)) return;
      observer = new view.ResizeObserver(([entry]) => {
        if (!entry) return;
        const box = (options.box === 'border-box' ? entry.borderBoxSize : entry.contentBoxSize)?.[0];
        width.value = box ? box.inlineSize : entry.contentRect.width;
        height.value = box ? box.blockSize : entry.contentRect.height;
      });
      observer.observe(element);
    },
    { immediate: true, flush: 'post' },
  );
  tryOnScopeDispose(() => {
    stop();
    observer?.disconnect();
  });
  return { width, height };
}

export function useElementVisibility(target: Ref<HTMLElement | null>, options: { initialValue?: boolean } = {}) {
  const isVisible = shallowRef(options.initialValue ?? false);
  let observer: IntersectionObserver | null = null;
  const stop = watch(
    target,
    (element) => {
      observer?.disconnect();
      observer = null;
      if (!element) return;
      const view = ownWindow(element);
      if (!('IntersectionObserver' in view)) return;
      observer = new view.IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (entry) isVisible.value = entry.isIntersecting;
      });
      observer.observe(element);
    },
    { immediate: true, flush: 'post' },
  );
  tryOnScopeDispose(() => {
    stop();
    observer?.disconnect();
  });
  return isVisible;
}
