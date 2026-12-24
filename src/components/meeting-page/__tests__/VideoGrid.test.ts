import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createI18n } from 'vue-i18n';

import ParticipantTile from '@/components/meeting-page/ParticipantTile.vue';
import VideoGrid from '@/components/meeting-page/VideoGrid.vue';
import { TILE_LONG_PRESS_MS } from '@/lib/meeting-layout';
import type { Participant } from '@/xstate/machines/webrtc/types';

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      meeting: {
        actions: { fullscreen: 'Full screen', exitFullscreen: 'Exit full screen' },
        participant: { pin: 'Pin {name}', unpin: 'Unpin {name}', options: 'Options for {name}' },
      },
    },
  },
  missingWarn: false,
  fallbackWarn: false,
});

const person = (id: string, extra: Partial<Participant> = {}): Participant => ({
  id,
  name: id,
  isLocal: false,
  stream: null,
  audioEnabled: true,
  videoEnabled: false,
  ...extra,
});
const me = person('me', { isLocal: true });
const people = (count: number) => [
  me,
  ...['ada', 'bob', 'cy', 'dee', 'eve'].slice(0, count - 1).map((id) => person(id)),
];

enableAutoUnmount(afterEach);

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => {
  for (const name of ['ResizeObserver', 'IntersectionObserver']) {
    vi.stubGlobal(
      name,
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  }
  HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setWindowSize(1024, 768);
});

const phone = () => setWindowSize(390, 844);
const desktop = () => setWindowSize(1440, 900);

function mountGrid(props: Partial<InstanceType<typeof VideoGrid>['$props']> = {}) {
  return mount(VideoGrid, {
    attachTo: document.body,
    props: {
      activeSpeakerId: null,
      participants: people(2),
      pinnedParticipantId: null,
      viewMode: null,
      ...props,
    },
    global: { plugins: [i18n] },
  });
}

const canvas = (wrapper: ReturnType<typeof mountGrid>) => wrapper.get('[data-testid="meeting-video-canvas"]');
const tileIds = (wrapper: ReturnType<typeof mountGrid>, selector: string) =>
  wrapper.findAll(`${selector} [data-testid="participant-tile"]`).map((tile) => tile.attributes('data-participant-id'));

function pointer(type: string, init: { clientX?: number; clientY?: number; pointerType?: string } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'touch' });
  return event;
}

describe('VideoGrid layout', () => {
  it('shows a phone 1:1 call as the other person with your own view in a corner', () => {
    phone();
    const wrapper = mountGrid();
    expect(canvas(wrapper).attributes('data-layout')).toBe('self-view');
    expect(tileIds(wrapper, '[data-testid="self-view"]')).toEqual(['me']);
    expect(
      wrapper.findAll('[data-testid="participant-tile"]').map((tile) => tile.attributes('data-participant-id')),
    ).toEqual(['ada', 'me']);
  });

  it('shows 3 or 4 people on a phone in a 2-column grid', () => {
    phone();
    const wrapper = mountGrid({ participants: people(4) });
    expect(canvas(wrapper).attributes('data-layout')).toBe('grid');
    expect(wrapper.get('[data-testid="participant-grid"]').attributes('data-columns')).toBe('2');
    expect(tileIds(wrapper, '[data-testid="participant-grid"]')).toEqual(['me', 'ada', 'bob', 'cy']);
  });

  it('splits a phone grid of more than 4 people into pages of 4 with page dots', () => {
    phone();
    const wrapper = mountGrid({ participants: people(6), viewMode: 'grid' });
    expect(wrapper.get('[data-testid="participant-grid"]').attributes('data-pages')).toBe('2');
    expect(wrapper.findAll('[data-testid="grid-pages"] span')).toHaveLength(2);
  });

  it('plays video only on the shown page and keeps audio on the others', () => {
    phone();
    const wrapper = mountGrid({ participants: people(6), viewMode: 'grid' });
    const tiles = wrapper.findAllComponents({ name: 'ParticipantTile' });
    expect(tiles.map((tile) => tile.props('offscreen'))).toEqual([false, false, false, false, true, true]);
  });

  it('pages the grid on desktop too, with arrows to move between pages', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(6) });
    expect(wrapper.get('[data-testid="participant-grid"]').attributes('data-pages')).toBe('2');
    expect(wrapper.find('[data-grid-page-previous]').exists()).toBe(false);
    await wrapper.get('[data-grid-page-next]').trigger('click');
    const tiles = wrapper.findAllComponents({ name: 'ParticipantTile' });
    expect(tiles.map((tile) => tile.props('offscreen'))).toEqual([true, true, true, true, false, false]);
    expect(wrapper.find('[data-grid-page-next]').exists()).toBe(false);
    expect(wrapper.emitted('togglePin')).toBeUndefined();
  });

  it('shows no page dots for 4 people or fewer on a phone', () => {
    phone();
    const wrapper = mountGrid({ participants: people(4) });
    expect(wrapper.get('[data-testid="participant-grid"]').attributes('data-pages')).toBe('1');
    expect(wrapper.find('[data-testid="grid-pages"]').exists()).toBe(false);
  });

  it('puts the only other tile of a phone speaker layout in a corner', () => {
    phone();
    const wrapper = mountGrid({ participants: people(2), viewMode: 'speaker', pinnedParticipantId: 'me' });
    expect(canvas(wrapper).attributes('data-layout')).toBe('self-view');
    expect(tileIds(wrapper, '[data-testid="self-view"]')).toEqual(['ada']);
  });

  it('shows 5 or more people on a phone in the speaker layout with a strip', () => {
    phone();
    const wrapper = mountGrid({ participants: people(5), activeSpeakerId: 'cy' });
    expect(canvas(wrapper).attributes('data-view-mode')).toBe('speaker');
    expect(tileIds(wrapper, '[data-testid="speaker-stage"]')).toEqual(['cy']);
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'ada', 'bob', 'dee']);
  });

  it('borders everyone speaking at once in the grid', () => {
    desktop();
    const wrapper = mountGrid({
      participants: people(3),
      activeSpeakerId: 'ada',
      speakingIds: new Set(['ada', 'bob']),
    });
    const speaking = wrapper
      .findAll('[data-testid="participant-tile"]')
      .filter((tile) => tile.attributes('data-speaking') === 'true')
      .map((tile) => tile.attributes('data-participant-id'));
    expect(speaking).toEqual(['ada', 'bob']);
  });

  it('shows a grid that fits the window on desktop', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(2) });
    expect(canvas(wrapper).attributes('data-layout')).toBe('grid');
    expect(tileIds(wrapper, '[data-testid="participant-grid"]')).toEqual(['me', 'ada']);
  });

  it('puts the pinned person on stage', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), pinnedParticipantId: 'bob', viewMode: 'speaker' });
    expect(tileIds(wrapper, '[data-testid="speaker-stage"]')).toEqual(['bob']);
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'ada']);
  });

  it('lets a screen share take the stage with the people in a strip', () => {
    phone();
    const screen = person('ada-screen', { screenShareOf: 'ada' });
    const wrapper = mountGrid({ participants: [...people(2), screen] });
    expect(tileIds(wrapper, '[data-testid="speaker-stage"]')).toEqual(['ada-screen']);
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'ada']);
  });
});

describe('VideoGrid strip on desktop', () => {
  it('keeps the stage one height under the strip, collapses the strip, and shows no corner picture', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), pinnedParticipantId: 'ada', viewMode: 'speaker' });
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'bob']);
    const stage = wrapper.get('[data-testid="speaker-stage"]');
    expect(stage.attributes('style')).toContain('calc(100% - 32px)');
    expect(stage.classes()).toContain('items-start');

    await wrapper.get('[data-strip-toggle]').trigger('click');
    expect(wrapper.find('[data-testid="participant-strip"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="self-picture"]').exists()).toBe(false);
    expect(tileIds(wrapper, '[data-testid="meeting-video-canvas"]')).toEqual(['ada']);
    expect(stage.attributes('style')).toContain('calc(100% - 32px)');
    expect(wrapper.emitted('togglePin')).toBeUndefined();

    await wrapper.get('[data-strip-toggle]').trigger('click');
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'bob']);
  });

  it('collapses the floating strip in full screen while the controls show', async () => {
    desktop();
    const wrapper = mountGrid({
      participants: people(3),
      viewMode: 'speaker',
      fullscreen: true,
      controlsShown: true,
    });
    expect(tileIds(wrapper, '[data-testid="participant-strip"]')).toEqual(['me', 'bob']);
    const stage = wrapper.get('[data-testid="speaker-stage"]');
    expect(stage.attributes('style')).toContain('height: 100%');
    expect(stage.classes()).toContain('items-center');

    await wrapper.get('[data-strip-toggle]').trigger('click');
    expect(wrapper.find('[data-testid="participant-strip"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="self-picture"]').exists()).toBe(false);

    await wrapper.setProps({ controlsShown: false });
    expect(wrapper.find('[data-strip-toggle]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="participant-strip"]').exists()).toBe(false);
  });

  it('keeps the floating strip on a phone, with no toggle', () => {
    phone();
    expect(
      mountGrid({ participants: people(5) })
        .find('[data-strip-toggle]')
        .exists(),
    ).toBe(false);
    expect(
      mountGrid({ participants: people(5), fullscreen: true })
        .find('[data-strip-toggle]')
        .exists(),
    ).toBe(false);
  });
});

describe('VideoGrid own camera', () => {
  it('leaves your own tile out when you hide your own camera, but keeps your screen share', () => {
    desktop();
    const myScreen = person('me-screen', { isLocal: true, screenShareOf: 'me' });
    const wrapper = mountGrid({ participants: [...people(3), myScreen], hideOwnCamera: true, viewMode: 'grid' });
    expect(tileIds(wrapper, '[data-testid="participant-grid"]')).toEqual(['ada', 'bob', 'me-screen']);
  });
});

describe('VideoGrid tile interactions', () => {
  it('pins a tapped tile after the double-tap window', async () => {
    desktop();
    vi.useFakeTimers();
    const wrapper = mountGrid({ participants: people(3) });
    const tile = wrapper.get('[data-participant-id="ada"] [data-participant-surface]');
    // Vue ignores events older than its listeners, so the frozen fake clock moves on past the mount.
    vi.advanceTimersByTime(10);

    tile.element.dispatchEvent(pointer('pointerdown', { pointerType: 'mouse' }));
    tile.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(wrapper.emitted('togglePin')).toBeUndefined();
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('togglePin')).toEqual([['ada']]);
  });

  it('on a phone in portrait, puts a tapped small tile on the big tile and shows the grid for a tapped big tile', () => {
    phone();
    vi.useFakeTimers();
    const wrapper = mountGrid();
    vi.advanceTimersByTime(10);
    const tap = (id: string) => {
      wrapper
        .get(`[data-participant-id="${id}"] [data-participant-surface]`)
        .element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      vi.advanceTimersByTime(300);
    };

    // The corner picture is your own view; the big tile is Ada.
    tap('me');
    expect(wrapper.emitted('togglePin')).toEqual([['me']]);
    tap('ada');
    expect(wrapper.emitted('showGrid')).toHaveLength(1);
  });

  it('keeps everyone audible when the strip is hidden, with one audio element per other person', async () => {
    desktop();
    const stream = {
      getTracks: () => [],
      getAudioTracks: () => [],
      getVideoTracks: () => [],
    } as unknown as MediaStream;
    const participants = people(4).map((participant) => ({ ...participant, stream }));
    const wrapper = mountGrid({ participants, viewMode: 'speaker' });
    const audioIds = () =>
      wrapper.findAll('[data-call-audio] audio').map((audio) => audio.attributes('data-participant-id'));
    expect(audioIds()).toEqual(['ada', 'bob', 'cy']);

    await wrapper.get('[data-strip-toggle]').trigger('click');
    expect(wrapper.find('[data-testid="participant-strip"]').exists()).toBe(false);
    expect(audioIds()).toEqual(['ada', 'bob', 'cy']);
    // The tiles' own videos never play sound.
    expect(wrapper.findAll('video').every((video) => (video.element as HTMLVideoElement).muted)).toBe(true);
  });

  it('rounds a lone full screen tile on a phone like the screen around it', async () => {
    phone();
    const wrapper = mountGrid({ participants: [me], fullscreen: true });
    const surface = () => wrapper.get('[data-participant-surface]').attributes('style') ?? '';
    expect(surface()).toContain('var(--device-corner-radius');

    await wrapper.setProps({ fullscreen: false });
    expect(surface()).not.toContain('--device-corner-radius');
  });

  it('keeps the corner picture clear of the full screen controls while they show', async () => {
    phone();
    const wrapper = mountGrid({ fullscreen: true, controlsShown: false });
    const selfView = () => wrapper.get('[data-testid="self-view"]').attributes('style');
    expect(selfView()).toContain('env(safe-area-inset-bottom)');

    await wrapper.setProps({ controlsShown: true });
    expect(selfView()).toContain('var(--call-bottom-chrome)');
  });

  it('pins or unpins at once from the keyboard', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), pinnedParticipantId: 'ada', viewMode: 'speaker' });
    await wrapper.get('[data-participant-id="ada"] [data-participant-surface]').trigger('click');
    expect(wrapper.emitted('togglePin')).toEqual([['ada']]);
  });

  it('does not pin on the tap that ends a long-press on a tile, which opens its menu', () => {
    phone();
    vi.useFakeTimers();
    const wrapper = mountGrid({ participants: people(3) });
    const tile = wrapper.get('[data-participant-id="ada"] [data-participant-surface]');
    vi.advanceTimersByTime(10);

    tile.element.dispatchEvent(pointer('pointerdown'));
    vi.advanceTimersByTime(TILE_LONG_PRESS_MS);
    tile.element.dispatchEvent(pointer('pointerup'));
    tile.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('togglePin')).toBeUndefined();
  });

  it('forwards the tile menu actions with the person they are about', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3) });
    const tile = wrapper.findAllComponents(ParticipantTile).find((t) => t.props('participant').id === 'ada')!;
    tile.vm.$emit('muteForEveryone');
    tile.vm.$emit('toggleMicrophone');
    expect(wrapper.emitted('muteForEveryone')).toEqual([['ada']]);
    expect(wrapper.emitted('toggleMicrophone')).toHaveLength(1);
  });

  it('does nothing on a tap on the empty space around the tiles', () => {
    phone();
    vi.useFakeTimers();
    const wrapper = mountGrid({ participants: people(3) });
    vi.advanceTimersByTime(10);
    canvas(wrapper).element.dispatchEvent(pointer('pointerdown'));
    canvas(wrapper).element.dispatchEvent(pointer('pointerup'));
    canvas(wrapper).element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('togglePin')).toBeUndefined();
  });

  it('reports a vertical swipe on the video area as the finger moves, but not a sideways one', () => {
    phone();
    const wrapper = mountGrid({ participants: people(3) });
    const touch = (type: string, x: number, y: number) => {
      const event = new Event(type, { bubbles: true });
      const points = [{ clientX: x, clientY: y }];
      Object.defineProperty(event, type === 'touchend' ? 'changedTouches' : 'touches', { value: points });
      canvas(wrapper).element.dispatchEvent(event);
    };

    touch('touchstart', 100, 400);
    touch('touchmove', 104, 300);
    // A phone browser can cancel the touch instead of ending it; the swipe has already counted.
    canvas(wrapper).element.dispatchEvent(new Event('touchcancel', { bubbles: true }));
    touch('touchstart', 100, 300);
    touch('touchmove', 98, 380);
    touch('touchmove', 98, 420);
    touch('touchend', 98, 420);
    touch('touchstart', 100, 300);
    touch('touchmove', 220, 320);
    touch('touchend', 220, 320);

    expect(wrapper.emitted('swipe')).toEqual([['up'], ['down']]);
  });

  it('lets the browser pan the video area only sideways on a phone', () => {
    phone();
    expect(canvas(mountGrid({ participants: people(3) })).classes()).toContain('touch-pan-x');
  });

  it('collapses the name tags while the call controls are hidden', () => {
    phone();
    const wrapper = mountGrid({ participants: people(3), controlsHidden: true });
    const tags = wrapper.findAll('[data-participant-name-tag]');
    expect(tags.every((tag) => !tag.isVisible())).toBe(true);
  });

  it('keeps desktop name tags whole while the full screen controls are hidden', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), fullscreen: true, controlsHidden: true });
    const tags = wrapper.findAll('[data-participant-name-tag]');
    expect(tags.length).toBeGreaterThan(0);
    // jsdom has no layout, so tiles stay unplaced; the tags' own state is what matters.
    expect(tags.every((tag) => tag.attributes('data-collapsed') === undefined && tag.text().length > 0)).toBe(true);
  });

  it('raises the name tags above the full screen controls only while they show', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), fullscreen: true, controlsShown: true });
    const tag = () => wrapper.get('[data-participant-name-tag]');
    expect(tag().attributes('style')).toContain('calc(var(--call-bottom-chrome) + 0.5rem)');

    await wrapper.setProps({ controlsShown: false, controlsHidden: true });
    expect(tag().attributes('style') ?? '').not.toContain('--call-bottom-chrome');
  });

  it('keeps a double click on the video from selecting the tiles', () => {
    desktop();
    expect(canvas(mountGrid({ participants: people(3) })).classes()).toContain('select-none');
  });

  it('shows a tile in full screen from its ⋯ menu by pinning it and entering full screen', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3) });
    await wrapper.get('button[aria-label="Options for bob"]').trigger('click');
    await flushPromises();
    Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.includes('Full screen'))!
      .click();
    await flushPromises();

    expect(wrapper.emitted('togglePin')).toEqual([['bob']]);
    expect(wrapper.emitted('toggleFullscreen')).toHaveLength(1);
  });

  it('pins from the ⋯ menu without waiting for a double tap', async () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3) });
    await wrapper.get('button[aria-label="Options for ada"]').trigger('click');
    await flushPromises();
    document.body.querySelector<HTMLElement>('[role="menuitem"]')!.click();
    await flushPromises();
    expect(wrapper.emitted('togglePin')).toEqual([['ada']]);
  });

  it('snaps a dragged self view to the nearest corner without pinning', async () => {
    phone();
    vi.useFakeTimers();
    const wrapper = mountGrid();
    const selfView = wrapper.get('[data-testid="self-view"]');
    vi.advanceTimersByTime(10);
    expect(selfView.attributes('data-corner')).toBe('bottom-right');

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (
        this.dataset.testid === 'self-view'
          ? { left: 270, top: 550, width: 108, height: 144, right: 378, bottom: 694, x: 270, y: 550 }
          : { left: 0, top: 0, width: 390, height: 700, right: 390, bottom: 700, x: 0, y: 0 }
      ) as DOMRect;
    });
    selfView.element.dispatchEvent(pointer('pointerdown', { clientX: 320, clientY: 620 }));
    selfView.element.dispatchEvent(pointer('pointermove', { clientX: 40, clientY: 60 }));
    selfView.element.dispatchEvent(pointer('pointerup', { clientX: 40, clientY: 60 }));
    selfView.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await flushPromises();
    vi.advanceTimersByTime(300);

    expect(selfView.attributes('data-corner')).toBe('top-left');
    expect(wrapper.emitted('togglePin')).toBeUndefined();
  });
});

describe('VideoGrid contained (the mini call)', () => {
  it('fills its parent instead of the screen and leaves the audio out when asked', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), contained: true, withAudio: false });
    // The video area is the canvas's only child: there is no audio to play.
    const area = canvas(wrapper).element.children;
    expect(area).toHaveLength(1);
    expect(area[0]!.className).toBe('absolute inset-0');
    expect(wrapper.find('audio').exists()).toBe(false);
  });

  it('turns a single tap into `tap` instead of pinning, and a double tap into full screen', () => {
    desktop();
    vi.useFakeTimers();
    const wrapper = mountGrid({ participants: people(3), contained: true });
    vi.advanceTimersByTime(10);
    const tile = wrapper.get('[data-participant-id="ada"]').element;

    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('tap')).toHaveLength(1);
    expect(wrapper.emitted('togglePin')).toBeUndefined();

    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(100);
    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('toggleFullscreen')).toHaveLength(1);
    expect(wrapper.emitted('tap')).toHaveLength(1);
  });

  it('acts on the tapped person when taps select, as in the popout', () => {
    desktop();
    vi.useFakeTimers();
    const wrapper = mountGrid({ participants: people(3), contained: true, tapSelects: true });
    vi.advanceTimersByTime(10);
    const tile = wrapper.get('[data-participant-id="ada"]').element;

    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('togglePin')).toEqual([['ada']]);
    expect(wrapper.emitted('tap')).toBeUndefined();

    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    vi.advanceTimersByTime(100);
    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('toggleFullscreen')).toHaveLength(1);
    expect(wrapper.emitted('togglePin')).toHaveLength(1);
  });

  it('shows small tiles without their own menus', () => {
    desktop();
    const wrapper = mountGrid({ participants: people(3), contained: true, viewMode: 'grid' });
    expect(wrapper.find('button[aria-label="Options for bob"]').exists()).toBe(false);
  });
  it('lets the tiles follow its size at once while it is resized, and animate again once it settles', async () => {
    desktop();
    vi.useFakeTimers();
    let resize: ((width: number, height: number) => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = (width, height) => {
            const box = [{ inlineSize: width, blockSize: height }];
            callback([{ contentRect: { width, height }, contentBoxSize: box } as never], this as never);
          };
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const wrapper = mountGrid({ participants: people(3), contained: true, viewMode: 'grid' });
    await nextTick();
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(canvas(wrapper).attributes('data-resizing')).toBeUndefined();

    resize!(300, 200);
    await nextTick();
    expect(canvas(wrapper).attributes('data-resizing')).toBe('true');

    vi.advanceTimersByTime(150);
    await nextTick();
    expect(canvas(wrapper).attributes('data-resizing')).toBeUndefined();
  });
});
