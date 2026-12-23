import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';

import GoogleSignInButton from '@/components/auth/GoogleSignInButton.vue';
import { useAppearance } from '@/composables/useAppearance';

const google = vi.hoisted(() => ({
  isGoogleSignInAvailable: vi.fn(() => true),
  renderGoogleButton: vi.fn(() => Promise.resolve()),
  releaseGoogleButton: vi.fn(),
}));
vi.mock('@/services/google-identity', () => google);

const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false });

function lastRenderedTheme() {
  const calls = google.renderGoogleButton.mock.calls as unknown as [HTMLElement, { theme: string }][];
  return calls[calls.length - 1]?.[1].theme;
}

describe('Google sign-in button', () => {
  beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }));

  afterEach(() => {
    useAppearance().setAppAppearance('system');
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders Google's button in the app's appearance, and again when the appearance changes", async () => {
    const { setAppAppearance } = useAppearance();
    setAppAppearance('dark');
    const wrapper = mount(GoogleSignInButton, { global: { plugins: [i18n] } });
    await flushPromises();
    expect(lastRenderedTheme()).toBe('filled_black');

    setAppAppearance('light');
    await flushPromises();
    expect(lastRenderedTheme()).toBe('outline');

    wrapper.unmount();
  });
});
