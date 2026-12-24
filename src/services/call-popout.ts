import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// The call popout: the active call in a small window that stays on top of other windows and apps, so it stays in
// view while the person works elsewhere. Each platform gets the nearest thing it has:
// - `window`: the desktop app opens a window with `window.open` and the native app keeps it on top
//   (openmeet-native/src-tauri/src/call_popout.rs).
// - `document`: Chrome and Edge open a Document Picture-in-Picture window.
// - `video`: Safari, the iOS app and Android browsers show one video in the system Picture-in-Picture.
// For `window` and `document` the page renders the call into the new window itself, so the call's media never
// leaves the page.

export type CallPopoutKind = 'window' | 'document' | 'video';

/** The native app recognises the call popout's `window.open` by this URL. */
const NATIVE_POPOUT_URL = 'about:blank#openmeet-call-popout';
/** The native app emits this when the popout window closes. */
const NATIVE_POPOUT_CLOSED_EVENT = 'call-popout-closed';
const POPOUT_WIDTH = 400;
const POPOUT_HEIGHT = 250;

interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function isMobileDevice() {
  const { userAgent, maxTouchPoints } = navigator;
  // iPadOS reports a Mac user agent; touch support tells it apart from the macOS app.
  return /iPhone|iPad|iPod|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** How this platform pops the call out; null where it cannot, so no popout button shows. */
export function callPopoutKind(): CallPopoutKind | null {
  if (typeof window === 'undefined') return null;
  if (isTauri()) return isMobileDevice() ? (document.pictureInPictureEnabled ? 'video' : null) : 'window';
  if ('documentPictureInPicture' in window) return 'document';
  if (document.pictureInPictureEnabled) return 'video';
  return null;
}

/** Opens an empty popout window that carries the page's styles and theme. */
export async function openPopoutWindow(kind: 'window' | 'document'): Promise<Window> {
  const popout =
    kind === 'document'
      ? await (
          window as unknown as { documentPictureInPicture: DocumentPictureInPicture }
        ).documentPictureInPicture.requestWindow({ width: POPOUT_WIDTH, height: POPOUT_HEIGHT })
      : window.open(NATIVE_POPOUT_URL, '', `popup,width=${POPOUT_WIDTH},height=${POPOUT_HEIGHT}`);
  if (!popout) throw new Error('The popout window did not open');
  preparePopoutDocument(popout.document);
  return popout;
}

/** Gives a popout document the page's stylesheets, the theme on `<html>`, and a title. */
export function preparePopoutDocument(target: Document) {
  target.title = document.title;
  for (const { name, value } of Array.from(document.documentElement.attributes)) {
    target.documentElement.setAttribute(name, value);
  }
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.createElement('style');
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
      target.head.append(style);
    } catch {
      // A cross-origin stylesheet hides its rules; the popout loads it itself.
      if (!sheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      target.head.append(link);
    }
  }
}

/** Keeps the popout's appearance the page's own while it is open. Returns a function that stops. */
export function followPageAppearance(popout: Window): () => void {
  const observer = new MutationObserver(() => {
    if (!popout.closed) popout.document.documentElement.className = document.documentElement.className;
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

export function closePopoutWindow(popout: Window, kind: 'window' | 'document') {
  // The desktop app's webview ignores `window.close()` from the opener, so the native app closes it.
  if (kind === 'window') {
    invoke('close_call_popout').catch((error) => console.error('[CallPopout] Failed to close the popout:', error));
  } else {
    popout.close();
  }
}

/** Calls back when the desktop app's popout window closes. Resolves with the unsubscribe function. */
export function onNativePopoutClosed(callback: () => void): Promise<() => void> {
  return listen(NATIVE_POPOUT_CLOSED_EVENT, callback);
}

/** Brings the window that holds the call back to the front. */
export function focusCallWindow() {
  if (isTauri()) {
    invoke('focus_call_window').catch((error) => console.error('[CallPopout] Failed to focus the app:', error));
  } else {
    window.focus();
  }
}
