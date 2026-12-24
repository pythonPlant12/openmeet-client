import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { createI18n } from 'vue-i18n';

import ParticipantTile from '@/components/meeting-page/ParticipantTile.vue';
import { useParticipantAudio } from '@/composables/useParticipantAudio';
import { setLocalCameraFacing } from '@/lib/camera-facing';
import type { UserStatus } from '@/services/social-api';

const participant = {
  id: 'p-1',
  name: 'Ada Lovelace',
  isLocal: false,
  stream: null,
  audioEnabled: true,
  videoEnabled: true,
};

function mountTile(
  status: UserStatus | null,
  size: 'grid' | 'sidebar' | 'full' = 'grid',
  extra: {
    speaking?: boolean;
    participant?: typeof participant;
    avatarUrl?: string;
    collapsed?: boolean;
  } = {},
) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { meeting: { participant: { offline: 'Offline', status: 'Status: {status}' } } } },
    missingWarn: false,
  });
  return mount(ParticipantTile, {
    props: {
      participant: extra.participant ?? participant,
      status,
      size,
      speaking: extra.speaking,
      avatarUrl: extra.avatarUrl,
      collapsed: extra.collapsed,
    },
    global: { plugins: [i18n] },
  });
}

describe('ParticipantTile name tag', () => {
  it('shows only the name, without a mini avatar or status dot', () => {
    const tag = mountTile('away', 'grid', { avatarUrl: 'blob:ada' }).get('[data-participant-name-tag]');
    expect(tag.find('[data-participant-mini-avatar]').exists()).toBe(false);
    expect(tag.find('[data-participant-status]').exists()).toBe(false);
    expect(tag.text()).toContain('Ada Lovelace');
  });

  it('still announces the status to screen readers', () => {
    expect(mountTile('offline').get('[data-participant-name-tag] .sr-only').text()).toBe('Status: Offline');
  });

  it('shows a mic-off icon in the name tag while the person is muted', () => {
    const muted = mountTile(null, 'grid', { participant: { ...participant, audioEnabled: false } });
    expect(muted.find('[data-participant-name-tag] [data-participant-muted]').exists()).toBe(true);
    expect(mountTile(null).find('[data-participant-muted]').exists()).toBe(false);
  });

  it('shows no mute or camera-off badges on the tile', () => {
    const tile = mountTile(null, 'grid', { participant: { ...participant, audioEnabled: false, videoEnabled: false } });
    expect(tile.find('[data-participant-badges]').exists()).toBe(false);
  });

  it('sits bottom-left', () => {
    expect(mountTile(null).get('[data-participant-name-tag]').attributes('data-align')).toBe('start');
  });

  it('shrinks to the mic-off icon while the call controls are hidden', () => {
    const muted = mountTile(null, 'grid', { participant: { ...participant, audioEnabled: false }, collapsed: true });
    const tag = muted.get('[data-participant-name-tag]');
    expect(tag.find('[data-participant-muted]').exists()).toBe(true);
    expect(tag.text()).not.toContain('Ada Lovelace');
  });

  it('hides an unmuted name tag while the call controls are hidden', () => {
    const tag = mountTile(null, 'grid', { collapsed: true }).find('[data-participant-name-tag]');
    expect(tag.exists() && tag.isVisible()).toBe(false);
  });
});

describe('ParticipantTile media states', () => {
  it('highlights the active speaker', () => {
    expect(mountTile(null, 'grid', { speaking: true }).attributes('data-speaking')).toBe('true');
    expect(mountTile(null).attributes('data-speaking')).toBe('false');
  });

  it('shows a loader until a remote camera has a stream', () => {
    expect(mountTile(null).find('[data-participant-loading]').exists()).toBe(true);
  });

  it('shows no loader for your own tile or a camera that is off', () => {
    expect(
      mountTile(null, 'grid', { participant: { ...participant, isLocal: true } })
        .find('[data-participant-loading]')
        .exists(),
    ).toBe(false);
    expect(
      mountTile(null, 'grid', { participant: { ...participant, videoEnabled: false } })
        .find('[data-participant-loading]')
        .exists(),
    ).toBe(false);
  });
});

describe('ParticipantTile avatar', () => {
  const cameraOff = { ...participant, videoEnabled: false };

  it('shows the real avatar while the camera is off', () => {
    const tile = mountTile(null, 'full', { participant: cameraOff, avatarUrl: 'blob:ada' });
    expect(tile.get('[data-participant-avatar] img').attributes('src')).toBe('blob:ada');
  });

  it('falls back to initials without an avatar', () => {
    const tile = mountTile(null, 'full', { participant: cameraOff });
    expect(tile.get('[data-participant-avatar]').text()).toBe('AL');
  });

  it('carries no pin badge or pin overlay, even for the pinned person', () => {
    const tile = mount(ParticipantTile, {
      props: { participant, isExpanded: true },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', missingWarn: false })] },
    });
    expect(tile.find('[data-participant-pinned]').exists()).toBe(false);
    expect(tile.find('[data-participant-surface] svg').exists()).toBe(false);
  });
});

describe('ParticipantTile interactions', () => {
  enableAutoUnmount(afterEach);

  beforeEach(() => {
    // Animated menu icons watch the viewport, which jsdom has no observer for.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        meeting: {
          actions: { fullscreen: 'Full screen', exitFullscreen: 'Exit full screen' },
          participant: {
            pin: 'Pin {name}',
            unpin: 'Unpin {name}',
            options: 'Options for {name}',
            showName: 'Show name',
            hideName: 'Hide name',
            volume: 'Volume',
            muteForMe: 'Mute for me',
            unmuteForMe: 'Unmute for me',
            muteForEveryone: 'Mute for everyone',
          },
        },
      },
    },
    missingWarn: false,
  });

  function mountInteractive(props: Record<string, unknown> = {}) {
    return mount(ParticipantTile, {
      attachTo: document.body,
      props: { participant, ...props },
      global: { plugins: [i18n] },
    });
  }

  async function openOptions(tile: ReturnType<typeof mountInteractive>) {
    await tile.get('[data-participant-name-tag]').trigger('click');
    await flushPromises();
    return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  }

  it('shrinks while pressed', async () => {
    const tile = mountInteractive();
    const surface = tile.get('[data-participant-surface]');
    await surface.trigger('pointerdown');
    expect(tile.attributes('data-pressed')).toBe('true');
    await surface.trigger('pointerup');
    expect(tile.attributes('data-pressed')).toBeUndefined();
  });

  it('rings the person speaking in the Harbor accent', () => {
    const tile = mountInteractive({ speaking: true });
    expect(tile.get('[data-participant-surface]').classes()).toEqual(
      expect.arrayContaining(['border-harbor-accent', 'ring-harbor-accent/25']),
    );
  });

  it('offers pin and full screen from the tile options', async () => {
    const tile = mountInteractive();
    const items = await openOptions(tile);
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Pin Ada Lovelace',
      'Full screen',
      'Mute for me',
      'Mute for everyone',
    ]);

    items[0]!.click();
    await flushPromises();
    expect(tile.emitted('togglePin')).toHaveLength(1);

    (await openOptions(tile))[1]!.click();
    await flushPromises();
    expect(tile.emitted('toggleFullscreen')).toHaveLength(1);
  });

  it('offers unpin and leaving full screen for the pinned full screen tile', async () => {
    const tile = mountInteractive({ isExpanded: true, isFullscreen: true });
    const labels = (await openOptions(tile)).map((item) => item.textContent?.trim());
    expect(labels.slice(0, 2)).toEqual(['Unpin Ada Lovelace', 'Exit full screen']);
  });

  it('offers the name toggle on tiles that hide the name', async () => {
    const tile = mountInteractive({ showNameTag: false, nameToggle: true });
    const items = await openOptions(tile);
    expect(items.map((item) => item.textContent?.trim())).toContain('Show name');
    items.find((item) => item.textContent?.includes('Show name'))!.click();
    await flushPromises();
    expect(tile.emitted('toggleName')).toHaveLength(1);
  });

  it("opens the person's menu from the name tag, with no ⋯ or expand button on the tile", async () => {
    const tile = mountInteractive();
    expect(tile.find('[data-participant-options]').exists()).toBe(false);
    expect(tile.find('[data-participant-expand]').exists()).toBe(false);

    await tile.get('[data-participant-name-tag]').trigger('click');
    await flushPromises();
    const items = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.trim())).toContain('Pin Ada Lovelace');
    expect(tile.emitted('click')).toBeUndefined();
  });

  it('opens the same menu from a right-click on the tile', async () => {
    const tile = mountInteractive();
    await tile.get('[data-participant-surface]').trigger('contextmenu', { clientX: 10, clientY: 10 });
    await flushPromises();
    const items = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Pin Ada Lovelace',
      'Full screen',
      'Mute for me',
      'Mute for everyone',
    ]);
  });

  it('mutes another person for you only and keeps the menu open, with their volume beside it', async () => {
    const tile = mountInteractive({ participant: { ...participant, id: 'p-listen' } });
    await openOptions(tile);
    expect(document.body.querySelector('[data-input-volume]')?.getAttribute('aria-label')).toBe('Volume');

    document.body.querySelector<HTMLElement>('[data-participant-listening]')!.click();
    await flushPromises();
    expect(useParticipantAudio().audioOf('p-listen').muted).toBe(true);
    expect(document.body.querySelector('[data-participant-listening]')?.textContent?.trim()).toBe('Unmute for me');
  });

  it('paints the items that mute red, and not the one that unmutes', async () => {
    const isRed = (item: string) =>
      document.body.querySelector(`[data-participant-${item}]`)!.classList.contains('harbor-context-menu-danger');
    await openOptions(mountInteractive({ participant: { ...participant, id: 'p-red' } }));
    expect(isRed('mute-everyone')).toBe(true);
    expect(isRed('listening')).toBe(true);
    document.body.querySelector<HTMLElement>('[data-participant-listening]')!.click();
    await flushPromises();
    expect(isRed('listening')).toBe(false);
  });

  it('mutes another person for everyone', async () => {
    const tile = mountInteractive();
    await openOptions(tile);
    document.body.querySelector<HTMLElement>('[data-participant-mute-everyone]')!.click();
    await flushPromises();
    expect(tile.emitted('muteForEveryone')).toHaveLength(1);
  });

  it.each([
    ['whose microphone is off', { audioEnabled: false }],
    ['who is a screen share', { screenShareOf: 'p-2' }],
  ])('offers no mute for everyone for a person %s', async (_, change) => {
    const labels = (await openOptions(mountInteractive({ participant: { ...participant, ...change } }))).map((item) =>
      item.textContent?.trim(),
    );
    expect(labels).not.toContain('Mute for everyone');
  });

  it('shows a plain name tag that opens nothing when the tile has no actions', () => {
    const tile = mountInteractive({ showActions: false });
    expect(tile.get('[data-participant-name-tag]').element.tagName).toBe('DIV');
    expect(tile.find('button[aria-label="Options for Ada Lovelace"]').exists()).toBe(false);
  });
});

describe('ParticipantTile video', () => {
  const stream = { getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream;

  it('keeps its video muted, since the call plays everyone from its own audio elements', async () => {
    const wrapper = mountTile(null, 'grid', { participant: { ...participant, stream } as typeof participant });
    await flushPromises();
    const video = wrapper.get<HTMLVideoElement>('[data-testid="participant-video"]').element;
    expect(video.muted).toBe(true);
    expect(video.srcObject).not.toBeNull();
  });

  it('lets go of the video while it is off screen and shows the avatar', async () => {
    const wrapper = mountTile(null, 'grid', { participant: { ...participant, stream } as typeof participant });
    await flushPromises();
    await wrapper.setProps({ offscreen: true });
    await flushPromises();
    expect(wrapper.get<HTMLVideoElement>('[data-testid="participant-video"]').element.srcObject).toBeNull();
    expect(wrapper.find('[data-participant-avatar]').exists()).toBe(true);
  });

  it("mirrors your own selfie camera but not a phone's back camera", async () => {
    const own = { ...participant, isLocal: true, stream } as typeof participant;
    setLocalCameraFacing('user');
    const wrapper = mountTile(null, 'grid', { participant: own });
    const video = () => wrapper.get('[data-testid="participant-video"]');
    expect(video().classes()).toContain('-scale-x-100');

    setLocalCameraFacing('environment');
    await flushPromises();
    expect(video().classes()).not.toContain('-scale-x-100');
    setLocalCameraFacing(null);
  });

  it("never mirrors another person's camera", () => {
    const remote = mountTile(null, 'grid', { participant: { ...participant, stream } as typeof participant });
    expect(remote.get('[data-testid="participant-video"]').classes()).not.toContain('-scale-x-100');
  });
});

describe('ParticipantTile receive quality', () => {
  const mounted: { unmount: () => void }[] = [];
  afterEach(() => {
    mounted.splice(0).forEach((wrapper) => wrapper.unmount());
  });

  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    HTMLElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  const stream = { getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream;
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        meeting: {
          receiveQuality: {
            title: 'Video quality',
            auto: 'Auto',
            high: 'High',
            medium: 'Medium',
            low: 'Low',
            off: 'Video off',
          },
        },
      },
    },
    missingWarn: false,
  });

  /** The call, as App.vue provides it: the machine keeps each choice and Auto's layer. */
  function fakeCall() {
    const snapshot = ref({
      context: {
        receiveQualities: new Map<string, string>(),
        autoReceiveLayers: new Map<string, string>(),
        connectionQuality: 'good' as 'good' | 'poor',
      },
    });
    type Event =
      | { type: 'SET_RECEIVE_QUALITY'; participantId: string; quality: string }
      | { type: 'AUTO_RECEIVE_LAYER'; participantId: string; layer: string };
    const send = vi.fn((event: Event) => {
      const context = { ...snapshot.value.context };
      if (event.type === 'SET_RECEIVE_QUALITY') {
        context.receiveQualities = new Map(context.receiveQualities).set(event.participantId, event.quality);
      } else {
        context.autoReceiveLayers = new Map(context.autoReceiveLayers).set(event.participantId, event.layer);
      }
      snapshot.value = { context };
    });
    const setConnection = (quality: 'good' | 'poor') => {
      snapshot.value = { context: { ...snapshot.value.context, connectionQuality: quality } };
    };
    return { snapshot, send, setConnection, actorRef: null };
  }

  function mountWithCall(tileParticipant: typeof participant & { screenShareOf?: string }, call = fakeCall()) {
    const tile = mount(ParticipantTile, {
      attachTo: document.body,
      props: { participant: { ...tileParticipant, stream } as typeof participant },
      global: { plugins: [i18n], provide: { webrtcActor: call } },
    });
    mounted.push(tile);
    return { tile, call };
  }

  /** The tile's video reports the size it receives. */
  async function receive(tile: ReturnType<typeof mountWithCall>['tile'], width: number, height: number) {
    const video = tile.get<HTMLVideoElement>('[data-testid="participant-video"]');
    Object.defineProperty(video.element, 'videoWidth', { configurable: true, value: width });
    Object.defineProperty(video.element, 'videoHeight', { configurable: true, value: height });
    await video.trigger('resize');
  }

  async function openTileMenu(tile: ReturnType<typeof mountWithCall>['tile']) {
    await tile.get('[data-participant-surface]').trigger('contextmenu', { clientX: 10, clientY: 10 });
    await flushPromises();
    // The qualities open from their own submenu.
    const trigger = document.body.querySelector<HTMLElement>('[data-receive-quality-menu]');
    trigger?.focus();
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushPromises();
    return Array.from(document.body.querySelectorAll<HTMLElement>('[data-receive-quality]'));
  }

  const text = (items: HTMLElement[]) => items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim());

  it("offers Auto (checked), High, Medium, Low, and Video off with real heights for another person's camera", async () => {
    const { tile } = mountWithCall({ ...participant, id: 'p-cam' });
    await receive(tile, 1280, 720);

    const items = await openTileMenu(tile);

    expect(document.body.textContent).toContain('Video quality');
    // Without a reported layer Auto receives the top layer, so showing its height is accurate.
    expect(text(items)).toEqual(['Auto · 720p', 'High · 720p', 'Medium · 360p', 'Low · 180p', 'Video off']);
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
  });

  it('tells the call the chosen layer and checks it', async () => {
    const { tile, call } = mountWithCall({ ...participant, id: 'p-low' });

    (await openTileMenu(tile)).find((item) => item.dataset.receiveQuality === 'low')!.click();
    await flushPromises();

    expect(call.send).toHaveBeenCalledWith({ type: 'SET_RECEIVE_QUALITY', participantId: 'p-low', quality: 'low' });
    const items = await openTileMenu(tile);
    expect(items.find((item) => item.getAttribute('aria-checked') === 'true')?.dataset.receiveQuality).toBe('low');
  });

  it('keeps the full height for the labels while a lower layer plays', async () => {
    const { tile } = mountWithCall({ ...participant, id: 'p-keep' });
    await receive(tile, 1920, 1080);
    (await openTileMenu(tile)).find((item) => item.dataset.receiveQuality === 'low')!.click();
    await flushPromises();
    await receive(tile, 480, 270);

    expect(text(await openTileMenu(tile))).toEqual([
      'Auto · 1080p',
      'High · 1080p',
      'Medium · 540p',
      'Low · 270p',
      'Video off',
    ]);
  });

  it('offers a screen share its two layers and Video off', async () => {
    const { tile } = mountWithCall({ ...participant, id: 'p-screen', screenShareOf: 'p-2' });
    await receive(tile, 1920, 1080);

    // Without a reported layer Auto receives the top layer, so showing its height is accurate.
    expect(text(await openTileMenu(tile))).toEqual(['Auto · 1080p', 'High · 1080p', 'Medium · 540p', 'Video off']);
  });

  it('shows the avatar instead of a frozen picture while the video is off', async () => {
    const call = fakeCall();
    call.send({ type: 'SET_RECEIVE_QUALITY', participantId: 'p-off', quality: 'off' });
    const { tile } = mountWithCall({ ...participant, id: 'p-off' }, call);
    await flushPromises();

    expect(tile.get('[data-testid="participant-video"]').classes()).toContain('hidden');
    expect(tile.find('[data-participant-avatar]').exists()).toBe(true);
  });

  describe('on Auto', () => {
    // Every observer of each element, so a resize reaches all of a tile's observers.
    let observed: { element: Element; callback: ResizeObserverCallback; observer: ResizeObserver }[] = [];
    /** Resizes the most recently mounted tile. */
    const resizeTile = (width: number, height: number) => {
      const tiles = document.body.querySelectorAll('[data-testid="participant-tile"]');
      const tile = tiles[tiles.length - 1];
      const entry = { contentRect: { width, height }, borderBoxSize: [{ inlineSize: width, blockSize: height }] };
      observed
        .filter((item) => item.element === tile)
        .forEach((item) => item.callback([entry] as never, item.observer));
    };
    beforeEach(() => {
      observed = [];
      vi.useFakeTimers();
      vi.stubGlobal('devicePixelRatio', 2);
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private callback: ResizeObserverCallback) {}
          observe(element: Element) {
            observed.push({ element, callback: this.callback, observer: this as never });
          }
          unobserve() {}
          disconnect() {
            observed = observed.filter((item) => item.observer !== (this as never));
          }
        },
      );
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The tile is laid out at this size (CSS pixels) and settles. */
    async function layOut(width: number, height: number) {
      // A new tile starts observing its size after it renders.
      await nextTick();
      resizeTile(width, height);
      await vi.advanceTimersByTimeAsync(1000);
    }

    const autoLayers = (call: ReturnType<typeof fakeCall>) =>
      call.send.mock.calls.flatMap(([event]) => (event.type === 'AUTO_RECEIVE_LAYER' ? [event.layer] : []));

    it("receives the layer the tile's size needs and picks again when the layout resizes it", async () => {
      const { call } = mountWithCall({ ...participant, id: 'p-auto' });

      // A strip tile: 160x90 CSS pixels are 320x180 device pixels on this screen, the 180p layer of a 720p camera.
      await layOut(160, 90);
      expect(autoLayers(call)).toEqual(['low']);

      // The same person fills the speaker stage.
      await layOut(960, 540);
      expect(autoLayers(call)).toEqual(['low', 'high']);
    });

    it('drops a layer while the connection is poor and recovers when it improves', async () => {
      const { call } = mountWithCall({ ...participant, id: 'p-poor' });
      await layOut(960, 540);

      call.setConnection('poor');
      await vi.advanceTimersByTimeAsync(1000);
      call.setConnection('good');
      await vi.advanceTimersByTimeAsync(1000);

      expect(autoLayers(call)).toEqual(['high', 'medium', 'high']);
    });

    it('waits for a resize to settle and tells the call only when the layer changes', async () => {
      const { call } = mountWithCall({ ...participant, id: 'p-settle' });
      await layOut(960, 540);

      // A layout animation passes through many sizes; only where it ends counts.
      for (const [width, height] of [
        [160, 90],
        [300, 170],
        [500, 280],
      ] as const) {
        resizeTile(width, height);
        await vi.advanceTimersByTimeAsync(100);
      }
      await layOut(940, 530);

      expect(autoLayers(call)).toEqual(['high']);
    });

    it('receives what the largest tile needs while a person shows in two', async () => {
      const call = fakeCall();
      mountWithCall({ ...participant, id: 'p-two' }, call);
      await layOut(960, 540);
      mountWithCall({ ...participant, id: 'p-two' }, call);
      await layOut(160, 90);
      expect(autoLayers(call)).toEqual(['high']);

      // The large tile goes, such as at the end of a layout change.
      mounted.shift()!.unmount();
      await vi.advanceTimersByTimeAsync(1000);
      expect(autoLayers(call)).toEqual(['high', 'low']);
    });
  });

  it('offers no receive quality on your own tile', async () => {
    const { tile } = mountWithCall({ ...participant, id: 'p-own', isLocal: true });
    expect(await openTileMenu(tile)).toEqual([]);
  });
});
