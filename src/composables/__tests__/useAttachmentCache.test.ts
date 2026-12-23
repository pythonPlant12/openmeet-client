import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';

import { useAttachmentCache } from '@/composables/useAttachmentCache';

function fakeCaches() {
  const stored = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (key: string) => stored.get(key)?.clone()),
    put: vi.fn(async (key: string, response: Response) => void stored.set(key, response)),
  };
  return { open: vi.fn(async () => cache), cache };
}

describe('useAttachmentCache', () => {
  const originalCaches = window.caches;

  afterEach(() => {
    Object.defineProperty(window, 'caches', { value: originalCaches, configurable: true });
    vi.restoreAllMocks();
  });

  function setup(scope: string | null) {
    const caches = fakeCaches();
    Object.defineProperty(window, 'caches', { value: caches, configurable: true });
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:attachment'), revokeObjectURL: vi.fn() });
    const load = vi.fn(async () => new Blob(['file']));
    const scopeRunner = effectScope();
    const attachments = scopeRunner.run(() => useAttachmentCache(() => scope, load))!;
    return { caches, load, attachments };
  }

  it("keeps an account's attachments in the browser cache under that account", async () => {
    const { caches, attachments } = setup('user-1');

    await attachments.ensure(['/social/conversations/c/attachments/a']);

    expect(caches.open).toHaveBeenCalledWith('openmeet-chat-attachments-v1-user-1');
    expect(caches.cache.put).toHaveBeenCalled();
    expect(attachments.urls.value['/social/conversations/c/attachments/a']).toBe('blob:attachment');
  });

  it('keeps nothing in the browser cache without a scope, such as for a guest', async () => {
    const { caches, load, attachments } = setup(null);

    await attachments.ensure(['/social/conversations/c/attachments/a']);

    expect(caches.open).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(attachments.urls.value['/social/conversations/c/attachments/a']).toBe('blob:attachment');
  });
});
