import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

import { useSwipeBack } from '@/composables/useSwipeBack';

function mountPage(options: { excluded?: string } = {}) {
  const onBack = vi.fn();
  const onRowMove = vi.fn();
  const wrapper = mount(
    defineComponent(() => {
      const swipeBack = useSwipeBack({ onBack, ...options });
      return () =>
        h('div', swipeBack, [
          h('span', { onPointermove: onRowMove }, 'content'),
          h('div', { 'data-claims-swipe-right': '' }, 'row'),
          h('input'),
          h('button', 'action'),
        ]);
    }),
    { attachTo: document.body },
  );
  return { wrapper, onBack, onRowMove };
}

function drag(element: Element, dx: number, { dy = 0, pointerType = 'touch', end = 'pointerup' } = {}) {
  const at = (type: string, x: number, y: number) =>
    element.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType }));
  at('pointerdown', 0, 100);
  at('pointermove', dx / 2, 100 + dy / 2);
  at('pointermove', dx, 100 + dy);
  at(end, dx, 100 + dy);
}

describe('useSwipeBack', () => {
  it('goes back after a right swipe of at least 96px, and keeps the rows under it still', () => {
    const { wrapper, onBack, onRowMove } = mountPage();
    drag(wrapper.get('span').element, 95);
    expect(onBack).not.toHaveBeenCalled();

    onRowMove.mockClear();
    drag(wrapper.get('span').element, 120);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onRowMove).toHaveBeenCalledTimes(0);
  });

  it('still goes back when the browser cancels the pointer after a long enough swipe', () => {
    const { wrapper, onBack } = mountPage();
    drag(wrapper.get('span').element, 120, { end: 'pointercancel' });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a mostly vertical drag', 'span', { dy: 300 }, 120],
    ['a leftward drag', 'span', {}, -200],
    ['a mouse drag', 'span', { pointerType: 'mouse' }, 200],
    ['a drag on a row that swipes right itself', '[data-claims-swipe-right]', {}, 200],
    ['a drag on an input', 'input', {}, 200],
  ] as const)('ignores %s', (_, selector, options, dx) => {
    const { wrapper, onBack } = mountPage();
    drag(wrapper.get(selector).element, dx, options);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('keeps the excluded targets it is given', () => {
    const { wrapper, onBack } = mountPage({ excluded: 'button' });
    drag(wrapper.get('button').element, 200);
    drag(wrapper.get('[data-claims-swipe-right]').element, 200);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
