import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';

import { usePendingMessages } from '@/composables/usePendingMessages';
import type { ConversationMessage } from '@/services/social-api';

const sender = { id: 'user-1', name: 'Ada' };

function draft(files: File[]) {
  return { conversationId: 'conversation-1', content: 'With files', formatted: false, files, replyTo: null };
}

describe('usePendingMessages', () => {
  let created: string[];
  let revoked: string[];

  beforeEach(() => {
    created = [];
    revoked = [];
    Object.assign(URL, {
      createObjectURL: vi.fn(() => {
        const url = `blob:local-${created.length + 1}`;
        created.push(url);
        return url;
      }),
      revokeObjectURL: vi.fn((url: string) => revoked.push(url)),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup() {
    const messages = ref<ConversationMessage[]>([]);
    const attachmentUrls = ref<Record<string, string>>({});
    const scope = effectScope();
    const pending = scope.run(() => usePendingMessages({ messages, attachmentUrls }))!;
    return { messages, attachmentUrls, pending, scope };
  }

  it("releases the local files' URLs when the thread shows another conversation", () => {
    const { attachmentUrls, pending } = setup();
    pending.create(draft([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]), sender);
    expect(Object.values(attachmentUrls.value)).toEqual(['blob:local-1', 'blob:local-2']);

    pending.clear();

    expect(revoked.sort()).toEqual(['blob:local-1', 'blob:local-2']);
    expect(attachmentUrls.value).toEqual({});
  });

  it("releases the local files' URLs when the chat goes away", () => {
    const { attachmentUrls, pending, scope } = setup();
    pending.create(draft([new File(['a'], 'a.txt')]), sender);

    scope.stop();

    expect(revoked).toEqual(['blob:local-1']);
    expect(attachmentUrls.value).toEqual({});
  });

  it('keeps URLs it did not create', () => {
    const { attachmentUrls, pending } = setup();
    attachmentUrls.value = { '/stored/attachment': 'blob:downloaded' };
    pending.create(draft([new File(['a'], 'a.txt')]), sender);

    pending.clear();

    expect(revoked).toEqual(['blob:local-1']);
    expect(attachmentUrls.value).toEqual({ '/stored/attachment': 'blob:downloaded' });
  });
});
