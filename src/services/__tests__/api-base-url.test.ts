import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadApiBaseUrl() {
  vi.resetModules();
  return (await import('../api-base-url')).API_BASE_URL;
}

describe('API base URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to the local dev server when VITE_API_URL is unset', async () => {
    vi.stubEnv('VITE_API_URL', '');

    expect(await loadApiBaseUrl()).toBe('http://localhost:8081');
  });

  it('uses VITE_API_URL when it is set', async () => {
    vi.stubEnv('VITE_API_URL', 'https://sfu.example.test');

    expect(await loadApiBaseUrl()).toBe('https://sfu.example.test');
  });
});
