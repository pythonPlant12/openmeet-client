import { isTauri } from '@tauri-apps/api/core';

// Google Identity Services (GIS) renders the "Sign in with Google" button and returns an ID token, which the
// server verifies (openmeet-server/src/auth/google.rs). OpenMeet asks Google for identity only.

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();

export type GoogleButtonTheme = 'outline' | 'filled_black';
export type GoogleButtonText = 'signin_with' | 'signup_with' | 'continue_with';

interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    ux_mode: 'popup';
    auto_select: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

let loading: Promise<GoogleAccountsId> | null = null;
let initialized = false;
// GIS takes one callback per page load, so the mounted button swaps in its own handler.
let onCredential: ((credential: string) => void) | null = null;

/** Off without a client ID, and in the native app, whose webview cannot open Google's popup. */
export function isGoogleSignInAvailable(): boolean {
  return GOOGLE_CLIENT_ID.length > 0 && !isTauri();
}

function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  const loaded = window.google?.accounts?.id;
  if (loaded) return Promise.resolve(loaded);
  loading ??= new Promise<GoogleAccountsId>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const id = window.google?.accounts?.id;
      if (id) resolve(id);
      else reject(new Error('Google Identity Services did not initialize'));
    };
    script.onerror = () => {
      // Let a later page try again, for example after the network comes back.
      loading = null;
      script.remove();
      reject(new Error('Google Identity Services could not be loaded'));
    };
    document.head.append(script);
  });
  return loading;
}

/** Renders Google's button into `parent`; `callback` receives the ID token after the user picks an account. */
export async function renderGoogleButton(
  parent: HTMLElement,
  options: { text: GoogleButtonText; width: number; theme: GoogleButtonTheme },
  callback: (credential: string) => void,
): Promise<void> {
  const id = await loadGoogleIdentity();
  onCredential = callback;
  if (!initialized) {
    id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: (response) => onCredential?.(response.credential),
      ux_mode: 'popup',
      auto_select: false,
    });
    initialized = true;
  }
  id.renderButton(parent, {
    type: 'standard',
    theme: options.theme,
    size: 'large',
    shape: 'pill',
    logo_alignment: 'center',
    text: options.text,
    width: options.width,
  });
}

/** Drops the handler of a button that left the page, so a late credential is not sent twice. */
export function releaseGoogleButton(callback: (credential: string) => void): void {
  if (onCredential === callback) onCredential = null;
}
