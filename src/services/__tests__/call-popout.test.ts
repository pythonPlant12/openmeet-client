import { afterEach, describe, expect, it, vi } from 'vitest';

import { callPopoutKind } from '@/services/call-popout';

const tauri = vi.hoisted(() => ({ isTauri: vi.fn(() => false), invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => tauri);
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';

function stubPlatform(userAgent: string, { pictureInPicture = false, documentPictureInPicture = false } = {}) {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: userAgent === MAC ? 0 : 5 });
  Object.defineProperty(document, 'pictureInPictureEnabled', { value: pictureInPicture, configurable: true });
  if (documentPictureInPicture) vi.stubGlobal('documentPictureInPicture', {});
}

describe('call popout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    tauri.isTauri.mockReturnValue(false);
    Reflect.deleteProperty(document, 'pictureInPictureEnabled');
  });

  it('opens an always-on-top window in the desktop app', () => {
    tauri.isTauri.mockReturnValue(true);
    stubPlatform(MAC);
    expect(callPopoutKind()).toBe('window');
  });

  it('uses system Picture-in-Picture in the phone apps where the webview has it, and nothing otherwise', () => {
    tauri.isTauri.mockReturnValue(true);
    stubPlatform(IPHONE, { pictureInPicture: true });
    expect(callPopoutKind()).toBe('video');

    stubPlatform(ANDROID);
    expect(callPopoutKind()).toBeNull();
  });

  it('prefers a Document Picture-in-Picture window in browsers that have one', () => {
    stubPlatform(MAC, { pictureInPicture: true, documentPictureInPicture: true });
    expect(callPopoutKind()).toBe('document');
  });

  it('falls back to video Picture-in-Picture, and offers nothing without it', () => {
    stubPlatform(IPHONE, { pictureInPicture: true });
    expect(callPopoutKind()).toBe('video');

    stubPlatform(MAC);
    expect(callPopoutKind()).toBeNull();
  });
});
