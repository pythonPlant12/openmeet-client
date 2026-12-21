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

describe('call screen appearance', () => {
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

  it('is Dark by default, whatever the app shows', async () => {
    systemScheme(false);
    const page = await loadPage();
    stopPage = page.stop;

    const { callScreenAppearance, callScreenTone } = page.useAppearance();
    expect(callScreenAppearance.value).toBe('dark');
    expect(callScreenTone.value).toBe('dark');
    expect(isDark()).toBe(false);
  });

  it('keeps Light or Match app across a reload, beside the app appearance and without changing it', async () => {
    systemScheme(false);
    let page = await loadPage();
    page.useAppearance().setAppAppearance('dark');
    page.useAppearance().setCallScreenAppearance('light');
    expect(page.useAppearance().callScreenTone.value).toBe('light');
    expect(isDark()).toBe(true);
    page.stop();

    document.documentElement.className = '';
    page = await loadPage();
    expect(page.useAppearance().appAppearance.value).toBe('dark');
    expect(page.useAppearance().callScreenAppearance.value).toBe('light');

    // Match app sets no palette of its own, so the call screen shows the app's appearance.
    page.useAppearance().setCallScreenAppearance('app');
    expect(page.useAppearance().callScreenTone.value).toBeNull();
    page.stop();

    page = await loadPage();
    stopPage = page.stop;
    expect(page.useAppearance().callScreenAppearance.value).toBe('app');
    expect(page.useAppearance().appAppearance.value).toBe('dark');
  });

  it('falls back to Dark when storage holds something unknown', async () => {
    systemScheme(false);
    const storage = memoryStorage();
    storage.setItem('openmeet:appearance', '{"app":"light","callScreen":"sepia"}');
    vi.stubGlobal('localStorage', storage);
    const page = await loadPage();
    stopPage = page.stop;
    expect(page.useAppearance().callScreenAppearance.value).toBe('dark');
    expect(page.useAppearance().appAppearance.value).toBe('light');
  });
});
