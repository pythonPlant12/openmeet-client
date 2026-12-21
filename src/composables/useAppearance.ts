import { computed, readonly, ref, watchEffect } from 'vue';

// Appearance (light or dark) belongs to this device only, so it lives in local storage and is never synced to the
// account. It is separate from the branding theme (useTheme), which sets the brand's light colours.
//
// Every appearance preference shares one stored object, one field each: `app` holds the app's appearance. A
// further preference, such as the call screen's, adds its own field and readers beside `app`. index.html reads the
// same key before the first paint, so its inline script must follow any change to the key or to the `app` field.

export const APPEARANCE_STORAGE_KEY = 'openmeet:appearance';

export type AppAppearance = 'system' | 'light' | 'dark';
export type ResolvedAppearance = 'light' | 'dark';

export const APP_APPEARANCES: readonly AppAppearance[] = ['system', 'light', 'dark'];

const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

function readStored(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeStored(changes: Record<string, unknown>) {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ ...readStored(), ...changes }));
  } catch {
    // A private window may block storage; the choice still applies until the page reloads.
  }
}

function readAppAppearance(): AppAppearance {
  const value = readStored().app;
  return APP_APPEARANCES.includes(value as AppAppearance) ? (value as AppAppearance) : 'system';
}

function systemDarkQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(SYSTEM_DARK_QUERY) : null;
}

const appAppearance = ref<AppAppearance>(readAppAppearance());
const systemIsDark = ref(systemDarkQuery()?.matches ?? false);

/** The appearance the app shows now: the stored choice, or the device's setting while on System. */
const resolvedAppAppearance = computed<ResolvedAppearance>(() =>
  appAppearance.value === 'system' ? (systemIsDark.value ? 'dark' : 'light') : appAppearance.value,
);

function setAppAppearance(value: AppAppearance) {
  appAppearance.value = value;
  writeStored({ app: value });
}

/**
 * Applies the app's appearance to the document as Tailwind's `dark` class, and keeps it current while the device
 * setting changes or another tab changes the choice. Returns a function that stops.
 */
export function installAppearance(): () => void {
  appAppearance.value = readAppAppearance();
  const query = systemDarkQuery();
  systemIsDark.value = query?.matches ?? false;

  const onSystemChange = (event: MediaQueryListEvent) => (systemIsDark.value = event.matches);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === APPEARANCE_STORAGE_KEY) appAppearance.value = readAppAppearance();
  };
  query?.addEventListener('change', onSystemChange);
  window.addEventListener('storage', onStorage);

  const stopApplying = watchEffect(
    () => document.documentElement.classList.toggle('dark', resolvedAppAppearance.value === 'dark'),
    { flush: 'sync' },
  );

  return () => {
    stopApplying();
    query?.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function useAppearance() {
  return {
    appAppearance: readonly(appAppearance),
    resolvedAppAppearance,
    setAppAppearance,
  };
}
