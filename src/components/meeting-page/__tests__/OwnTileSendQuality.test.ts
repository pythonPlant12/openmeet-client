import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';

import MeetingMediaControl from '@/components/meeting-page/MeetingMediaControl.vue';
import MeetingScreenShareControl from '@/components/meeting-page/MeetingScreenShareControl.vue';
import ParticipantTile from '@/components/meeting-page/ParticipantTile.vue';
import en from '@/locales/en.json';
import type { Participant } from '@/xstate/machines/webrtc/types';

// Your own tiles set what you send. The live media service is the boundary: it receives the camera's quality.
const webrtcService = vi.hoisted(() => ({
  setVideoQuality: vi.fn(async () => {}),
  getCameraHeight: vi.fn(() => 540),
  getInputVolume: vi.fn(() => 1),
  startInputMeter: vi.fn(async () => {}),
  getInputLevel: vi.fn(() => 0),
  getActiveDeviceId: vi.fn(() => null),
}));
vi.mock('@/xstate/machines/webrtc/actors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/xstate/machines/webrtc/actors')>()),
  getServices: () => ({ webrtcService }),
}));

const ownCamera: Participant = {
  id: 'me',
  name: 'Ada Lovelace',
  isLocal: true,
  stream: null,
  audioEnabled: true,
  videoEnabled: true,
};
const ownScreen: Participant = { ...ownCamera, id: 'me-screen', name: 'Ada Lovelace (screen)', screenShareOf: 'me' };
const otherCamera: Participant = { ...ownCamera, id: 'grace', name: 'Grace Hopper', isLocal: false };

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en }, missingWarn: false });
const webrtcActor = { snapshot: { value: { value: 'inCall', context: {} } }, send: vi.fn(), actorRef: {} };

enableAutoUnmount(afterEach);

beforeEach(() => {
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { enumerateDevices: async () => [] } });
  // Animated menu icons watch the viewport, which jsdom has no observer for.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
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

afterEach(() => vi.clearAllMocks());

function mountTile(participant: Participant) {
  return mount(ParticipantTile, {
    attachTo: document.body,
    props: { participant },
    global: { plugins: [i18n], provide: { webrtcActor } },
  });
}

async function rightClick(tile: ReturnType<typeof mountTile>) {
  await tile.get('[data-participant-surface]').trigger('contextmenu', { clientX: 10, clientY: 10 });
  await flushPromises();
  return document.body.querySelector<HTMLElement>('[role="menu"]')!;
}

async function openSubmenu(trigger: HTMLElement) {
  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flushPromises();
  const menus = document.body.querySelectorAll<HTMLElement>('[role="menu"]');
  return menus[menus.length - 1]!;
}

function mountOwnControl(component: typeof MeetingMediaControl | typeof MeetingScreenShareControl) {
  return mount(component as typeof MeetingMediaControl, {
    attachTo: document.body,
    props: { kind: 'video', off: false, available: true },
    global: { plugins: [i18n], provide: { webrtcActor } },
  });
}

/** The camera button's menu (or the screen share button's): its quality row and its choices. */
async function openControlQuality(component: typeof MeetingMediaControl | typeof MeetingScreenShareControl) {
  const control = mountOwnControl(component);
  const screen = component === MeetingScreenShareControl;
  await control.get(screen ? '[data-screen-share-button]' : '[data-media-menu-trigger]').trigger('click');
  await flushPromises();
  const trigger = document.body.querySelector<HTMLElement>(
    screen ? '[data-screen-quality-menu]' : '[data-media-quality-menu]',
  )!;
  return { control, trigger, options: await openSubmenu(trigger) };
}

async function openQuality(participant: Participant) {
  const tile = mountTile(participant);
  const trigger = (await rightClick(tile)).querySelector<HTMLElement>('[data-tile-send-quality]');
  expect(trigger, 'the tile menu has a send quality item').not.toBeNull();
  return { tile, trigger: trigger!, options: await openSubmenu(trigger!) };
}

const optionsOf = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>('[data-quality-option]'));
const checkedOption = (menu: HTMLElement) =>
  menu.querySelector<HTMLElement>('[data-quality-option][aria-checked="true"]')?.dataset.qualityOption;

describe('own tile send quality', () => {
  it("offers the camera's send qualities on your own camera tile, each with its height", async () => {
    const { options } = await openQuality(ownCamera);
    const items = optionsOf(options);
    expect(items.map((item) => item.dataset.qualityOption)).toEqual(['auto', '360p', '720p', '1080p']);
    expect(items.map((item) => item.querySelector('.font-semibold')?.textContent?.trim())).toEqual([
      'Auto · now 540p',
      '360p',
      '720p',
      '1080p',
    ]);
  });

  it('sends the camera quality chosen on your own tile, and the camera button shows it', async () => {
    const { tile, options } = await openQuality(ownCamera);
    optionsOf(options)
      .find((item) => item.dataset.qualityOption === '720p')!
      .click();
    await flushPromises();
    expect(webrtcService.setVideoQuality).toHaveBeenCalledWith('720p');

    tile.unmount();
    const { trigger } = await openControlQuality(MeetingMediaControl);
    expect(trigger.textContent).toContain('720p');
  });

  it("shows the camera button's quality choice on your own tile", async () => {
    const control = await openControlQuality(MeetingMediaControl);
    optionsOf(control.options)
      .find((item) => item.dataset.qualityOption === '1080p')!
      .click();
    await flushPromises();
    control.control.unmount();

    const { trigger, options } = await openQuality(ownCamera);
    expect(trigger.textContent).toContain('1080p');
    expect(checkedOption(options)).toBe('1080p');
  });

  it("offers the screen share's send qualities, with 4K, on your own screen share tile", async () => {
    const { tile, options } = await openQuality(ownScreen);
    const items = optionsOf(options);
    expect(items.map((item) => item.dataset.qualityOption)).toEqual(['auto', '360p', '720p', '1080p', '2160p']);
    expect(items[items.length - 1]?.querySelector('.font-semibold')?.textContent?.trim()).toBe('4K');

    items[items.length - 1]!.click();
    await flushPromises();
    tile.unmount();
    const { trigger } = await openControlQuality(MeetingScreenShareControl);
    expect(trigger.textContent).toContain('4K');
  });

  it("shows the screen share button's quality choice on your own screen share tile", async () => {
    const control = await openControlQuality(MeetingScreenShareControl);
    optionsOf(control.options)
      .find((item) => item.dataset.qualityOption === '360p')!
      .click();
    await flushPromises();
    control.control.unmount();

    const { trigger, options } = await openQuality(ownScreen);
    expect(trigger.textContent).toContain('360p');
    expect(checkedOption(options)).toBe('360p');
  });

  it("offers no send quality on another person's tile", async () => {
    const menu = await rightClick(mountTile(otherCamera));
    expect(menu.querySelector('[data-tile-send-quality]')).toBeNull();
  });
});
