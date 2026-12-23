import { useEventListener } from '@vueuse/core';
import { type Ref, ref, watch } from 'vue';

import { isGuestChatCredential, socialApi } from '@/services/social-api';

export interface MeetingChatOptions {
  /** The SFU room of the meeting. */
  roomId: Ref<string | null | undefined>;
  accessToken: Ref<string | null | undefined>;
  /** Whether the signed-in user is in the meeting now. The server lets only people in the room use its chat. */
  inRoom: Ref<boolean>;
}

/**
 * The meeting chat of the meeting the user is in: the room's kept conversation, which the server creates on first
 * use and reuses every time the room is live. It is `null` outside the room or when the server refuses it.
 */
export function useMeetingChat(options: MeetingChatOptions) {
  const { roomId, accessToken, inRoom } = options;
  const conversationId = ref<string | null>(null);
  let request = 0;

  watch(
    [inRoom, roomId, accessToken],
    async ([isInRoom, room, token], previous) => {
      const current = ++request;
      // A refreshed token keeps the open chat; leaving or another room does not.
      if (!isInRoom || room !== previous?.[1]) conversationId.value = null;
      if (!isInRoom || !room || !token) return;
      try {
        const chat = await socialApi.openMeetingChat(token, room);
        if (current !== request) return;
        conversationId.value = chat.id;
        reportGuestDelivered();
      } catch (error) {
        console.error('[MeetingChat] Failed to open the meeting chat:', error);
      }
    },
    { immediate: true },
  );

  // Signed-in people report delivery for all their conversations from App. A guest has no social events connection:
  // signaling announces each meeting chat change, and the guest reports that every message so far reached them, so
  // the senders' message status turns delivered.
  function reportGuestDelivered() {
    const token = accessToken.value;
    if (!conversationId.value || !token || !isGuestChatCredential(token)) return;
    socialApi.markConversationsDelivered(token).catch((error) => {
      console.error('[MeetingChat] Failed to report delivered messages:', error);
    });
  }

  useEventListener(window, 'openmeet:social-conversations-updated', reportGuestDelivered);

  return { conversationId };
}
