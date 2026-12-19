import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';

import {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  useSidebarResize,
} from '@/composables/useSidebarResize';

let stored: Map<string, string>;

beforeEach(() => {
  // Node's own localStorage global hides jsdom's, so the test brings a small one.
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({ left: 100, width: 1400 }) as DOMRect;
  const handle = document.createElement('div');
  const scope = effectScope();
  const sidebar = scope.run(() => useSidebarResize(ref(container)))!;
  const pointer = (type: keyof typeof sidebar.handlers, clientX = 0) =>
    sidebar.handlers[type]({ pointerId: 1, button: 0, clientX, currentTarget: handle, preventDefault() {} } as never);
  const key = (key: string) => sidebar.handlers.keydown(new KeyboardEvent('keydown', { key }) as never);
  return { sidebar, pointer, key, stop: () => scope.stop() };
}

describe('useSidebarResize', () => {
  it('follows the drag between the narrowest and widest width', () => {
    const { sidebar, pointer, stop } = setup();
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_DEFAULT_WIDTH);
    pointer('pointerdown', 516);
    expect(sidebar.isResizing.value).toBe(true);
    pointer('pointermove', 100 + 350);
    expect(sidebar.shownWidth.value).toBe(350);
    pointer('pointermove', 100 + 2000);
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_MAX_WIDTH);
    pointer('pointermove', 100 + 250);
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_MIN_WIDTH);
    pointer('pointerup');
    expect(sidebar.isResizing.value).toBe(false);
    stop();
  });

  it('snaps to the rail when dragged almost fully left, and opens again when dragged back', () => {
    const { sidebar, pointer, stop } = setup();
    pointer('pointerdown', 516);
    pointer('pointermove', 100 + 120);
    expect(sidebar.collapsed.value).toBe(true);
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_COLLAPSED_WIDTH);
    pointer('pointermove', 100 + 330);
    expect(sidebar.collapsed.value).toBe(false);
    expect(sidebar.shownWidth.value).toBe(330);
    stop();
  });

  it('moves by keyboard, collapsing past the narrowest width', () => {
    const { sidebar, key, stop } = setup();
    key('ArrowRight');
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_DEFAULT_WIDTH + 16);
    key('Home');
    expect(sidebar.collapsed.value).toBe(true);
    key('ArrowRight');
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_DEFAULT_WIDTH + 16);
    sidebar.width.value = SIDEBAR_MIN_WIDTH;
    key('ArrowLeft');
    expect(sidebar.collapsed.value).toBe(true);
    key('Enter');
    expect(sidebar.shownWidth.value).toBe(SIDEBAR_MIN_WIDTH);
    stop();
  });

  it('remembers the width and the rail on this device', async () => {
    const first = setup();
    first.sidebar.width.value = 360;
    first.sidebar.collapsed.value = true;
    await nextTick();
    first.stop();
    expect(stored.get('openmeet.dashboard.sidebar-width')).toBe('360:collapsed');

    const second = setup();
    expect(second.sidebar.collapsed.value).toBe(true);
    second.sidebar.toggleCollapsed();
    expect(second.sidebar.shownWidth.value).toBe(360);
    second.stop();
  });
});
