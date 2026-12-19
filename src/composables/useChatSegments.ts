import { useEventListener } from '@vueuse/core';
import { type Ref, computed, ref, watch } from 'vue';

import { toast } from '@/components/ui/toast';
import { type ChatSegment, SocialApiError, socialApi } from '@/services/social-api';

const ACTIVE_SEGMENT_STORAGE_KEY = 'openmeet.dashboard.chat-segment';

function readActiveSegmentId() {
  try {
    return localStorage.getItem(ACTIVE_SEGMENT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof SocialApiError && error.status < 500 ? error.message : fallback;
}

/**
 * The user's segments of the chat list and the one the list shows. `null` shows every chat. Changes show at once
 * and roll back if the server rejects them; other devices refresh through the `segments` live update.
 */
export function useChatSegments(accessToken: Ref<string | null | undefined>) {
  const segments = ref<ChatSegment[]>([]);
  const activeSegmentId = ref<string | null>(readActiveSegmentId());
  const hasLoaded = ref(false);
  let loadRequest = 0;

  const activeSegment = computed(() => segments.value.find(({ id }) => id === activeSegmentId.value) ?? null);
  /** The conversations the list keeps, or `null` for all of them. */
  const activeConversationIds = computed(() =>
    activeSegment.value ? new Set(activeSegment.value.conversationIds) : null,
  );

  watch(activeSegmentId, (id) => {
    try {
      if (id) localStorage.setItem(ACTIVE_SEGMENT_STORAGE_KEY, id);
      else localStorage.removeItem(ACTIVE_SEGMENT_STORAGE_KEY);
    } catch {
      // Without storage the list opens on every chat next time.
    }
  });

  async function load() {
    const token = accessToken.value;
    if (!token) return;
    const request = ++loadRequest;
    try {
      const loaded = await socialApi.listSegments(token);
      if (request !== loadRequest) return;
      segments.value = loaded;
      hasLoaded.value = true;
      // A segment deleted on another device falls back to every chat.
      if (activeSegmentId.value && !loaded.some(({ id }) => id === activeSegmentId.value)) {
        activeSegmentId.value = null;
      }
    } catch (error) {
      console.error('[useChatSegments] Failed to load segments:', error);
    }
  }

  // Applies a change at once and puts the previous list back if the server rejects it.
  async function optimistic(apply: () => void, send: (token: string) => Promise<unknown>, failure: string) {
    const token = accessToken.value;
    if (!token) return false;
    const previous = segments.value;
    loadRequest++;
    apply();
    try {
      await send(token);
      return true;
    } catch (error) {
      console.error('[useChatSegments] Failed to update segments:', error);
      segments.value = previous;
      toast({ title: errorMessage(error, failure), variant: 'destructive' });
      return false;
    }
  }

  /** Creates a segment, holding `conversationId` when given, and shows it. Resolves to whether it was created. */
  async function create(title: string, conversationId?: string) {
    const token = accessToken.value;
    if (!token) return false;
    try {
      const segment = await socialApi.createSegment(token, title, conversationId ? [conversationId] : []);
      loadRequest++;
      segments.value = [...segments.value, segment];
      if (!conversationId) activeSegmentId.value = segment.id;
      return true;
    } catch (error) {
      console.error('[useChatSegments] Failed to create segment:', error);
      toast({ title: errorMessage(error, 'Could not create the segment.'), variant: 'destructive' });
      return false;
    }
  }

  function rename(segmentId: string, title: string) {
    return optimistic(
      () => (segments.value = segments.value.map((item) => (item.id === segmentId ? { ...item, title } : item))),
      (token) => socialApi.renameSegment(token, segmentId, title),
      'Could not rename the segment.',
    );
  }

  function remove(segmentId: string) {
    return optimistic(
      () => {
        segments.value = segments.value.filter(({ id }) => id !== segmentId);
        if (activeSegmentId.value === segmentId) activeSegmentId.value = null;
      },
      (token) => socialApi.deleteSegment(token, segmentId),
      'Could not delete the segment.',
    );
  }

  function includes(segment: ChatSegment, conversationId: string) {
    return segment.conversationIds.includes(conversationId);
  }

  /** Adds the conversation to the segment, or takes it out when it is already in. */
  function toggleConversation(segmentId: string, conversationId: string) {
    const segment = segments.value.find(({ id }) => id === segmentId);
    if (!segment) return Promise.resolve(false);
    const included = !includes(segment, conversationId);
    return optimistic(
      () =>
        (segments.value = segments.value.map((item) =>
          item.id === segmentId
            ? {
                ...item,
                conversationIds: included
                  ? [...item.conversationIds, conversationId]
                  : item.conversationIds.filter((id) => id !== conversationId),
              }
            : item,
        )),
      (token) => socialApi.setSegmentConversation(token, segmentId, conversationId, included),
      included ? 'Could not add the chat to the segment.' : 'Could not remove the chat from the segment.',
    );
  }

  useEventListener(window, 'openmeet:social-segments-updated', () => void load());

  return {
    segments,
    activeSegmentId,
    activeSegment,
    activeConversationIds,
    hasLoaded,
    load,
    create,
    rename,
    remove,
    includes,
    toggleConversation,
  };
}
