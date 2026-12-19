import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';

import { toast } from '@/components/ui/toast';
import { useChatSegments } from '@/composables/useChatSegments';
import { SocialApiError, socialApi } from '@/services/social-api';

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));
vi.mock('@/services/social-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/social-api')>();
  return {
    ...actual,
    socialApi: {
      listSegments: vi.fn(),
      createSegment: vi.fn(),
      renameSegment: vi.fn(),
      deleteSegment: vi.fn(),
      setSegmentConversation: vi.fn(),
    },
  };
});

const api = vi.mocked(socialApi);
const work = { id: 'work', title: 'Work', conversationIds: ['chat-1'] };
const family = { id: 'family', title: 'Family', conversationIds: [] };

function setup() {
  const scope = effectScope();
  const segments = scope.run(() => useChatSegments(ref('token')))!;
  return { segments, stop: () => scope.stop() };
}

beforeEach(() => {
  // Node's own localStorage global hides jsdom's, so the test brings a small one.
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  api.listSegments.mockResolvedValue([work, family]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('useChatSegments', () => {
  it('lists the chosen segment’s conversations, or every chat when none is chosen', async () => {
    const { segments, stop } = setup();
    await segments.load();
    expect(segments.activeConversationIds.value).toBeNull();
    segments.activeSegmentId.value = 'work';
    expect([...segments.activeConversationIds.value!]).toEqual(['chat-1']);
    stop();
  });

  it('adds a chat at once and takes it out again', async () => {
    const { segments, stop } = setup();
    await segments.load();
    const adding = segments.toggleConversation('family', 'chat-1');
    expect(segments.segments.value[1]!.conversationIds).toEqual(['chat-1']);
    await adding;
    expect(api.setSegmentConversation).toHaveBeenCalledWith('token', 'family', 'chat-1', true);

    await segments.toggleConversation('family', 'chat-1');
    expect(segments.segments.value[1]!.conversationIds).toEqual([]);
    expect(api.setSegmentConversation).toHaveBeenLastCalledWith('token', 'family', 'chat-1', false);
    stop();
  });

  it('puts the segments back and explains why when the server rejects a change', async () => {
    api.renameSegment.mockRejectedValue(new SocialApiError('You already have a segment with this name', 409));
    const { segments, stop } = setup();
    await segments.load();
    expect(await segments.rename('family', 'Work')).toBe(false);
    expect(segments.segments.value[1]!.title).toBe('Family');
    expect(toast).toHaveBeenCalledWith({
      title: 'You already have a segment with this name',
      variant: 'destructive',
    });
    stop();
  });

  it('shows a new empty segment, but stays on the list when a chat menu creates one', async () => {
    api.createSegment.mockResolvedValueOnce({ id: 'trips', title: 'Trips', conversationIds: [] });
    api.createSegment.mockResolvedValueOnce({ id: 'books', title: 'Books', conversationIds: ['chat-1'] });
    const { segments, stop } = setup();
    await segments.load();
    await segments.create('Trips');
    expect(segments.activeSegmentId.value).toBe('trips');
    segments.activeSegmentId.value = null;
    await segments.create('Books', 'chat-1');
    expect(api.createSegment).toHaveBeenLastCalledWith('token', 'Books', ['chat-1']);
    expect(segments.activeSegmentId.value).toBeNull();
    expect(segments.segments.value.map(({ id }) => id)).toEqual(['work', 'family', 'trips', 'books']);
    stop();
  });

  it('falls back to every chat when the chosen segment is deleted, here or on another device', async () => {
    const { segments, stop } = setup();
    await segments.load();
    segments.activeSegmentId.value = 'work';
    await segments.remove('work');
    expect(segments.activeSegmentId.value).toBeNull();

    segments.activeSegmentId.value = 'family';
    api.listSegments.mockResolvedValue([work]);
    await segments.load();
    expect(segments.activeSegmentId.value).toBeNull();
    stop();
  });
});
