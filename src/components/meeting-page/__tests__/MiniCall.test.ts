import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { createI18n } from 'vue-i18n';

import MiniCall from '@/components/meeting-page/MiniCall.vue';
import MiniCallView from '@/components/meeting-page/MiniCallView.vue';
import { useActiveCallLayout } from '@/composables/useCallLayoutState';
import en from '@/locales/en.json';
import type { Participant } from '@/xstate/machines/webrtc/types';

const activeSpeakerId = ref<string | null>(null);
const speakingIds = ref<ReadonlySet<string>>(new Set());
vi.mock('@/composables/useActiveSpeaker', () => ({
  useActiveSpeaker: () => ({ activeSpeakerId, speakingIds, resumeAudioAnalysis: vi.fn().mockResolvedValue(undefined) }),
}));
vi.mock('@/services/haptics', () => ({ playHaptic: vi.fn() }));

function person(id: string, overrides: Partial<Participant> = {}): Participant {
  return {
    id,
    name: id,
    isLocal: false,
    audioEnabled: true,
    videoEnabled: false,
    stream: null,
    ...overrides,
  } as Participant;
}

// The call screen's own pieces have their own tests; here they only need to be found and to report.
const VideoGridStub = {
  props: {
    participants: Array,
    viewMode: String,
    pinnedParticipantId: String,
    contained: Boolean,
    withAudio: Boolean,
    controlsHidden: Boolean,
  },
  emits: ['tap', 'toggle-fullscreen'],
  template:
    '<div data-grid :data-view-mode="String(viewMode)" :data-contained="String(contained)" :data-with-audio="String(withAudio)" :data-count="participants.length" @click="$emit(\'tap\')" @dblclick="$emit(\'toggle-fullscreen\')" />',
};
const MediaControlStub = {
  props: ['kind', 'off', 'variant'],
  emits: ['toggle', 'open-change'],
  template: '<button :data-media="kind" :data-off="String(off)" :data-variant="variant" @click="$emit(\'toggle\')" />',
};
const ActionMenuStub = {
  props: ['viewMode', 'inviteMode'],
  emits: ['set-view-mode', 'open-change', 'invite'],
  template:
    '<div data-actions :data-view-mode="viewMode"><button data-layout-speaker @click="$emit(\'set-view-mode\', \'speaker\')" /><button data-open-menu @click="$emit(\'open-change\', true)" /><button data-invite @click="$emit(\'invite\')" /></div>',
};

function mountMiniCall(
  participants: Participant[],
  props: Record<string, unknown> = {},
  attach = false,
  component: typeof MiniCall = MiniCall,
) {
  return mount(component, {
    ...(attach ? { attachTo: document.body } : {}),
    props: { participants, meetingId: 'room-1', inviteMode: 'enabled', ...props },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })],
      stubs: { VideoGrid: VideoGridStub, MeetingMediaControl: MediaControlStub, MeetingActionMenu: ActionMenuStub },
    },
  });
}

const pointer = (type: string, pointerType: string) =>
  new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType, button: 0 });

describe('MiniCall', () => {
  beforeEach(() => {
    activeSpeakerId.value = null;
    speakingIds.value = new Set();
    useActiveCallLayout().reset();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the call screen's video grid at its own size, leaving the audio to the call's host", () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada'), person('bob')]);
    const grid = wrapper.get('[data-grid]');
    expect(grid.attributes('data-contained')).toBe('true');
    expect(grid.attributes('data-with-audio')).toBe('false');
    expect(grid.attributes('data-count')).toBe('3');
  });

  it('shares the call layout with the call screen, chosen from the same ⋮ menu', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada'), person('bob')]);
    await wrapper.get('[data-layout-speaker]').trigger('click');
    expect(wrapper.get('[data-grid]').attributes('data-view-mode')).toBe('speaker');
    expect(useActiveCallLayout().viewMode.value).toBe('speaker');
  });

  it('shows or hides the controls on a tap with a finger and returns to the call on a double tap', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
    const root = wrapper.get('[data-mini-call]');
    const grid = wrapper.get('[data-grid]');

    grid.element.dispatchEvent(pointer('pointerdown', 'touch'));
    await grid.trigger('click');
    expect(root.attributes('data-controls-shown')).toBe('true');
    expect(wrapper.emitted('expand')).toBeUndefined();

    grid.element.dispatchEvent(pointer('pointerdown', 'touch'));
    await grid.trigger('click');
    expect(root.attributes('data-controls-shown')).toBe('false');

    await grid.trigger('dblclick');
    expect(wrapper.emitted('expand')).toHaveLength(1);
  });

  it('leaves the controls to hover with a mouse', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
    const grid = wrapper.get('[data-grid]');
    grid.element.dispatchEvent(pointer('pointerdown', 'mouse'));
    await grid.trigger('click');
    expect(wrapper.get('[data-mini-call]').attributes('data-controls-shown')).toBe('false');
  });

  it('hides the controls again a while after a tap', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      const grid = wrapper.get('[data-grid]');
      grid.element.dispatchEvent(pointer('pointerdown', 'touch'));
      await grid.trigger('click');
      vi.advanceTimersByTime(4_500);
      await nextTick();
      expect(wrapper.get('[data-mini-call]').attributes('data-controls-shown')).toBe('false');
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries the call screen's microphone, camera, ⋮ menu and Leave, plus expand", async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')], {
      isMuted: true,
      isVideoOff: true,
    });

    expect(wrapper.get('[data-media="audio"]').attributes('data-off')).toBe('true');
    expect(wrapper.get('[data-media="audio"]').attributes('data-variant')).toBe('split');
    await wrapper.get('[data-media="audio"]').trigger('click');
    expect(wrapper.emitted('mute')).toHaveLength(1);

    await wrapper.get('[data-media="video"]').trigger('click');
    expect(wrapper.emitted('toggle-video')).toHaveLength(1);

    expect(wrapper.find('[data-actions]').exists()).toBe(true);
    await wrapper.get('[data-invite]').trigger('click');
    expect(wrapper.emitted('open-call-screen')).toHaveLength(1);

    await wrapper.get('[data-mini-call-leave]').trigger('click');
    expect(wrapper.emitted('leave')).toHaveLength(1);

    await wrapper.get('[data-mini-call-expand]').trigger('click');
    expect(wrapper.emitted('expand')).toHaveLength(1);
  });

  it('keeps the controls in view while one of their menus is open', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
    const controls = wrapper.get('[data-mini-call-controls]');
    expect(controls.classes()).toContain('opacity-0');
    await wrapper.get('[data-open-menu]').trigger('click');
    expect(controls.classes()).toContain('opacity-100');
  });

  it('pops out only where the platform can keep the call on top', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
    expect(wrapper.find('[data-mini-call-pop-out]').exists()).toBe(false);

    const popOut = mountMiniCall([person('me', { isLocal: true }), person('ada')], { canPopOut: true });
    await popOut.get('[data-mini-call-pop-out]').trigger('click');
    expect(popOut.emitted('pop-out')).toHaveLength(1);
    expect(popOut.emitted('expand')).toBeUndefined();
  });

  it('shows a warning dot while the connection is poor, also with the controls hidden', async () => {
    const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
    expect(wrapper.find('[data-connection-warning]').exists()).toBe(false);

    await wrapper.setProps({ poorConnection: { reason: 'Packet loss is 12%', packetLossPercent: 12 } });
    const dot = wrapper.get('[data-connection-warning]');
    expect(dot.attributes('data-connection-warning')).toBe('dot');
    expect(dot.attributes('aria-label')).toBe('Poor connection');
    expect(dot.attributes('title')).toBe('Poor connection: Packet loss is 12%');
    expect(wrapper.get('[data-mini-call]').attributes('data-controls-shown')).toBe('false');

    await wrapper.setProps({ poorConnection: null });
    expect(wrapper.find('[data-connection-warning]').exists()).toBe(false);
  });

  it('resizes from any edge or corner and keeps the size for the next mini call', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.miniCall === undefined) {
        return { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800, x: 0, y: 0 } as DOMRect;
      }
      return { left: 816, top: 584, width: 384, height: 216, right: 1200, bottom: 800, x: 816, y: 584 } as DOMRect;
    });
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      const root = wrapper.get('[data-mini-call]');
      // Every edge and corner resizes.
      expect(
        wrapper.findAll('[data-mini-call-resize]').map((handle) => handle.attributes('data-mini-call-resize')),
      ).toEqual(['n', 's', 'w', 'e', 'nw', 'se', 'ne', 'sw']);
      // In the bottom-right corner, pulling the top-left corner out grows the mini call up and to the left.
      const corner = wrapper.get('[data-mini-call-resize="nw"]');

      corner.element.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, button: 0, clientX: 816, clientY: 584 }),
      );
      corner.element.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 2, button: 0, clientX: 716, clientY: 524 }),
      );
      corner.element.dispatchEvent(
        new PointerEvent('pointerup', { bubbles: true, pointerId: 2, button: 0, clientX: 716, clientY: 524 }),
      );
      await nextTick();
      expect(root.attributes('style')).toContain('width: 484px');
      expect(root.attributes('style')).toContain('height: 276px');
      // A resize is not a drag: the corner stays.
      expect(root.attributes('data-corner')).toBe('bottom-right');

      // The left edge changes only the width, and never below the smallest size.
      const side = wrapper.get('[data-mini-call-resize="w"]');
      side.element.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 3, button: 0, clientX: 816, clientY: 700 }),
      );
      side.element.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 3, button: 0, clientX: 1180, clientY: 650 }),
      );
      side.element.dispatchEvent(
        new PointerEvent('pointerup', { bubbles: true, pointerId: 3, button: 0, clientX: 1180, clientY: 650 }),
      );
      await nextTick();
      expect(root.attributes('style')).toContain('width: 232px');
      expect(root.attributes('style')).toContain('height: 216px');
      wrapper.unmount();

      const again = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      expect(again.get('[data-mini-call]').attributes('style')).toContain('width: 232px');
      again.unmount();

      // The edge by the screen's corner resizes too: pulling the right edge in narrows the mini call.
      const third = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      const right = third.get('[data-mini-call-resize="e"]');
      right.element.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 4, button: 0, clientX: 1200, clientY: 700 }),
      );
      right.element.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 4, button: 0, clientX: 1100, clientY: 700 }),
      );
      right.element.dispatchEvent(
        new PointerEvent('pointerup', { bubbles: true, pointerId: 4, button: 0, clientX: 1100, clientY: 700 }),
      );
      await nextTick();
      expect(third.get('[data-mini-call]').attributes('style')).toContain('width: 284px');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('grows away from its corner to hold an open menu, and shrinks back when it closes', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800, x: 0, y: 0 } as DOMRect;
    });
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      const root = wrapper.get('[data-mini-call]');
      const view = wrapper.findComponent(MiniCallView);

      // Menus reaching 260 by 320 from the bottom right corner of the 1200 by 800 area.
      view.vm.$emit('menu-bounds', { left: 940, top: 480, right: 1194, bottom: 794 });
      await nextTick();
      expect(root.attributes('style')).toContain('width: 260px');
      expect(root.attributes('style')).toContain('height: 320px');
      // No resizing while a menu holds the mini call open.
      expect(wrapper.find('[data-mini-call-resize]').exists()).toBe(false);

      view.vm.$emit('menu-bounds', null);
      await nextTick();
      expect(root.attributes('style')).not.toContain('height: 320px');
      expect(wrapper.find('[data-mini-call-resize]').exists()).toBe(true);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('shrinks back to its own size, holding the call layout until it gets there', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1200,
      height: 800,
      right: 1200,
      bottom: 800,
      x: 0,
      y: 0,
    } as DOMRect);
    // The mini call measures 288 by 192 in a 1200 by 800 area.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private callback: ResizeObserverCallback) {}
        observe(target: HTMLElement) {
          const [width, height] = target.dataset.miniCall === undefined ? [1200, 800] : [288, 192];
          const box = [{ inlineSize: width, blockSize: height }];
          this.callback(
            [{ target, contentRect: { width, height }, contentBoxSize: box, borderBoxSize: box } as never],
            this as never,
          );
        }
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      // A fresh module: earlier tests leave a remembered size, and this starts from the stylesheet's.
      vi.resetModules();
      const { default: FreshMiniCall } = await import('@/components/meeting-page/MiniCall.vue');
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')], {}, false, FreshMiniCall);
      await nextTick();
      const root = wrapper.get('[data-mini-call]');
      const view = wrapper.findComponent({ name: 'MiniCallView' });
      expect(root.attributes('style')).not.toContain('height:');
      expect(view.props('holdLayout')).toBe(false);

      // Menus reaching 500 by 320 from the bottom right corner.
      view.vm.$emit('menu-bounds', { left: 700, top: 480, right: 1194, bottom: 794 });
      await nextTick();
      expect(root.attributes('style')).toContain('width: 500px');
      expect(root.attributes('style')).toContain('height: 320px');
      expect(view.props('holdLayout')).toBe(true);
      // The controls stay where they were on the screen: the mini call grew 212px to the left of them.
      expect(view.props('controlsStyle')).toMatchObject({ left: '212px', right: '0px', bottom: '0px' });

      // Back to the size from before the menu, with the position worked out from that same size.
      view.vm.$emit('menu-bounds', null);
      await nextTick();
      expect(root.attributes('style')).toContain('width: 288px');
      expect(root.attributes('style')).toContain('height: 192px');
      expect(root.attributes('style')).toContain('top: 608px');
      expect(view.props('holdLayout')).toBe(true);

      vi.advanceTimersByTime(200);
      await nextTick();
      expect(root.attributes('style')).not.toContain('height:');
      expect(view.props('holdLayout')).toBe(false);
      expect(view.props('controlsStyle')).toBeNull();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('drags to the nearest corner and keeps it for the next mini call', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const corners = {
      'top-left': { left: 16, top: 16 },
      'top-right': { left: 214, top: 16 },
      'bottom-left': { left: 16, top: 476 },
      'bottom-right': { left: 214, top: 476 },
    } as const;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.miniCall === undefined) {
        return { left: 0, top: 0, width: 390, height: 700, right: 390, bottom: 700, x: 0, y: 0 } as DOMRect;
      }
      const corner = corners[(this.dataset.corner as keyof typeof corners) ?? 'bottom-right'];
      return {
        left: corner.left,
        top: corner.top,
        width: 160,
        height: 208,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
      } as DOMRect;
    });
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')], {}, true);
      const root = wrapper.get('[data-mini-call]');
      expect(root.attributes('data-corner')).toBe('bottom-right');

      root.element.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          button: 0,
          clientX: 300,
          clientY: 600,
        }),
      );
      root.element.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 1, button: 0, clientX: 40, clientY: 60 }),
      );
      root.element.dispatchEvent(
        new PointerEvent('pointerup', { bubbles: true, pointerId: 1, button: 0, clientX: 40, clientY: 60 }),
      );
      wrapper.get('[data-grid]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await nextTick();
      await nextTick();
      expect(root.attributes('data-corner')).toBe('top-left');
      // The click that ends a drag is not a tap.
      expect(root.attributes('data-controls-shown')).toBe('false');
      wrapper.unmount();

      const again = mountMiniCall([person('me', { isLocal: true }), person('ada')]);
      expect(again.get('[data-mini-call]').attributes('data-corner')).toBe('top-left');
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('leaves a press in one of its menus to the menu, such as sliding the input volume', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 390,
      height: 700,
      right: 390,
      bottom: 700,
      x: 0,
      y: 0,
    } as DOMRect);
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')], {}, true);
      const root = wrapper.get('[data-mini-call]');
      const corner = root.attributes('data-corner');
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      const slider = document.createElement('input');
      slider.type = 'range';
      menu.append(slider);
      wrapper.get('.mini-call-menus').element.append(menu);

      const press = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0 };
      const down = new PointerEvent('pointerdown', { ...press, clientX: 100, clientY: 100 });
      slider.dispatchEvent(down);
      slider.dispatchEvent(new PointerEvent('pointermove', { ...press, clientX: 300, clientY: 600 }));
      slider.dispatchEvent(new PointerEvent('pointerup', { ...press, clientX: 300, clientY: 600 }));
      await nextTick();

      expect(down.defaultPrevented).toBe(false);
      expect(root.attributes('data-dragging')).toBe('false');
      expect(root.attributes('data-corner')).toBe(corner);
      wrapper.unmount();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps a menu that just opened hidden while it grows to hold it, then shows it', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // The menu reaches 400px up and left of the area's bottom right corner.
      if (this.dataset.wrapper !== undefined) {
        return { left: 800, top: 400, width: 240, height: 300, right: 1040, bottom: 700, x: 800, y: 400 } as DOMRect;
      }
      return { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800, x: 0, y: 0 } as DOMRect;
    });
    try {
      const wrapper = mountMiniCall([person('me', { isLocal: true }), person('ada')], {}, true);
      await nextTick();
      const root = wrapper.get('[data-mini-call]');
      const menuWrapper = document.createElement('div');
      menuWrapper.dataset.wrapper = '';
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      menu.dataset.state = 'open';
      menuWrapper.append(menu);
      wrapper.get('.mini-call-menus').element.append(menuWrapper);
      await flushMutations();

      // It grows from its corner (remembered from earlier tests) to the menu's far edge.
      const reach = root.attributes('data-corner')!.endsWith('right') ? 1200 - 794 : 1046;
      expect(root.attributes('style')).toContain(`width: ${reach}px`);
      expect(menu.hasAttribute('data-mini-call-menu-pending')).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 250));
      await flushMutations();
      expect(menu.hasAttribute('data-mini-call-menu-pending')).toBe(false);
      wrapper.unmount();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

async function flushMutations() {
  await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
}
