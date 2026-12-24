import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
}

/** A `prefers-color-scheme: dark` query the test can flip, like a device switching at sunset. */
function systemScheme(initiallyDark: boolean) {
  let dark = initiallyDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return query.includes('dark') ? dark : false;
    },
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
  }));
  return (nextDark: boolean) => {
    dark = nextDark;
    listeners.forEach((listener) => listener({ matches: nextDark } as MediaQueryListEvent));
  };
}

/** A fresh page load: the module re-reads storage and the system setting. */
async function loadPage() {
  vi.resetModules();
  const module = await import('@/composables/useAppearance');
  const stop = module.installAppearance();
  return { ...module, stop };
}

const isDark = () => document.documentElement.classList.contains('dark');

describe('app appearance', () => {
  let stopPage: (() => void) | undefined;

  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    document.documentElement.className = '';
  });

  afterEach(() => {
    stopPage?.();
    stopPage = undefined;
    vi.unstubAllGlobals();
  });

  it('follows the device setting by default, also when it changes while the app is open', async () => {
    const switchSystem = systemScheme(true);
    const page = await loadPage();
    stopPage = page.stop;

    expect(page.useAppearance().appAppearance.value).toBe('system');
    expect(isDark()).toBe(true);

    switchSystem(false);
    await vi.waitFor(() => expect(isDark()).toBe(false));
    switchSystem(true);
    await vi.waitFor(() => expect(isDark()).toBe(true));
  });

  it('keeps a Light or Dark choice over the device setting, and across a reload', async () => {
    const switchSystem = systemScheme(false);
    let page = await loadPage();
    page.useAppearance().setAppAppearance('dark');
    await vi.waitFor(() => expect(isDark()).toBe(true));
    switchSystem(false);
    expect(isDark()).toBe(true);
    page.stop();

    document.documentElement.className = '';
    page = await loadPage();
    stopPage = page.stop;
    expect(page.useAppearance().appAppearance.value).toBe('dark');
    expect(isDark()).toBe(true);

    page.useAppearance().setAppAppearance('light');
    switchSystem(true);
    await vi.waitFor(() => expect(isDark()).toBe(false));
  });

  it('falls back to System when storage is blocked or holds something unknown', async () => {
    systemScheme(true);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    let page = await loadPage();
    expect(page.useAppearance().appAppearance.value).toBe('system');
    expect(isDark()).toBe(true);
    // The choice still applies to this visit.
    page.useAppearance().setAppAppearance('light');
    await vi.waitFor(() => expect(isDark()).toBe(false));
    page.stop();

    const storage = memoryStorage();
    storage.setItem('openmeet:appearance', '{"app":"sepia"}');
    vi.stubGlobal('localStorage', storage);
    page = await loadPage();
    stopPage = page.stop;
    expect(page.useAppearance().appAppearance.value).toBe('system');
  });
});

describe('one appearance everywhere', () => {
  let stopPage: (() => void) | undefined;

  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    document.documentElement.className = '';
  });

  afterEach(() => {
    stopPage?.();
    stopPage = undefined;
    vi.unstubAllGlobals();
  });

  it('catches up when the page returns after missing a change', async () => {
    systemScheme(false);
    const page = await loadPage();
    stopPage = page.stop;
    const { resolvedAppAppearance } = page.useAppearance();
    // Another tab changed the choice while this page slept, so no event reached it.
    localStorage.setItem('openmeet:appearance', '{"app":"dark"}');
    expect(resolvedAppAppearance.value).toBe('light');
    window.dispatchEvent(new Event('pageshow'));
    expect(resolvedAppAppearance.value).toBe('dark');
    expect(isDark()).toBe(true);
  });

  it('ignores the call screen appearance older versions stored', async () => {
    systemScheme(false);
    localStorage.setItem('openmeet:appearance', '{"app":"light","callScreen":"dark"}');
    const page = await loadPage();
    stopPage = page.stop;
    expect(page.useAppearance().resolvedAppAppearance.value).toBe('light');
  });
});
