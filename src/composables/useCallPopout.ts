import { computed, ref, shallowRef } from 'vue';

import {
  callPopoutKind,
  closePopoutWindow,
  followPageAppearance,
  onNativePopoutClosed,
  openPopoutWindow,
  preparePopoutDocument,
} from '@/services/call-popout';

/** How often an open popout window is checked for being closed or getting a new document. */
const FOLLOW_MS = 250;

// Module state: one popout for the whole app, opened from the mini call or the call screen and shown by the
// active call's host (ActiveCallHost).
const kind = callPopoutKind();
const popoutWindow = shallowRef<Window | null>(null);
/** Where the call renders inside the popout window. */
const popoutBody = shallowRef<HTMLElement | null>(null);
const videoActive = ref(false);
let video: HTMLVideoElement | null = null;
let followTimer: number | undefined;
let stopNativeListener: (() => void) | null = null;
let stopAppearance: (() => void) | null = null;

function forgetWindow() {
  window.clearInterval(followTimer);
  stopNativeListener?.();
  stopNativeListener = null;
  stopAppearance?.();
  stopAppearance = null;
  popoutWindow.value = null;
  popoutBody.value = null;
}

// The desktop app's webview can load its own blank page into the popout after `window.open` returns, which
// replaces the document the call was rendered into. Following the body moves the call into the new document.
function followWindow(popout: Window) {
  popoutBody.value = popout.document.body;
  stopAppearance = followPageAppearance(popout);
  followTimer = window.setInterval(() => {
    if (popout.closed) {
      forgetWindow();
      return;
    }
    const body = popout.document.body;
    if (!body || body === popoutBody.value) return;
    preparePopoutDocument(popout.document);
    popoutBody.value = body;
  }, FOLLOW_MS);
  if (kind === 'document') popout.addEventListener('pagehide', forgetWindow, { once: true });
  if (kind === 'window') {
    void onNativePopoutClosed(forgetWindow).then((stop) => {
      if (popoutWindow.value === popout) stopNativeListener = stop;
      else stop();
    });
  }
}

async function open() {
  if (!kind || popoutWindow.value || videoActive.value) return;
  try {
    if (kind === 'video') {
      if (!video) return;
      await video.requestPictureInPicture();
      videoActive.value = true;
      return;
    }
    const popout = await openPopoutWindow(kind);
    popoutWindow.value = popout;
    followWindow(popout);
  } catch (error) {
    console.error('[CallPopout] Failed to pop the call out:', error);
  }
}

function close() {
  if (videoActive.value) {
    videoActive.value = false;
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
  }
  const popout = popoutWindow.value;
  if (!popout || kind === 'video' || !kind) return;
  forgetWindow();
  closePopoutWindow(popout, kind);
}

function onLeavePictureInPicture() {
  videoActive.value = false;
}

/** The video that system Picture-in-Picture shows (the `video` kind). It must be ready before the press. */
function registerVideo(element: HTMLVideoElement | null) {
  video?.removeEventListener('leavepictureinpicture', onLeavePictureInPicture);
  video = element;
  video?.addEventListener('leavepictureinpicture', onLeavePictureInPicture);
}

/** The call popout: the active call in a small window that stays on top (see services/call-popout.ts). */
export function useCallPopout() {
  return {
    kind,
    canPopOut: kind !== null,
    isOpen: computed(() => popoutWindow.value !== null || videoActive.value),
    isVideoActive: computed(() => videoActive.value),
    body: computed(() => popoutBody.value),
    open,
    close,
    registerVideo,
  };
}
