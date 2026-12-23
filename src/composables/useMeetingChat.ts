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
 * The meeting chat of the meeting the user is in: the room's kept conversation, which the server creates when a
 * signed-in person in the room first opens it and reuses every time the room is live. It is `null` outside the room,
 * while the room has none yet, or when the server refuses it.
 */
export function useMeetingChat(options: MeetingChatOptions) {
  const { roomId, accessToken, inRoom } = options;
  const conversationId = ref<string | null>(null);
  let request = 0;

  async function open() {
    const current = ++request;
    const room = roomId.value;
    const token = accessToken.value;
    if (!inRoom.value || !room || !token) return;
    try {
      const chat = await socialApi.openMeetingChat(token, room);
      if (current !== request) return;
      conversationId.value = chat.id;
      reportGuestDelivered();
    } catch (error) {
      console.error('[MeetingChat] Failed to open the meeting chat:', error);
    }
  }

  watch(
    [inRoom, roomId, accessToken],
    ([isInRoom, room], previous) => {
      // A refreshed token keeps the open chat; leaving or another room does not.
      if (!isInRoom || room !== previous?.[1]) conversationId.value = null;
      void open();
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

  // Only a signed-in person in the room creates its meeting chat, so a guest who arrived first has none until
  // then; signaling announces it once it exists.
  useEventListener(window, 'openmeet:social-conversations-updated', () => {
    if (conversationId.value) reportGuestDelivered();
    else if (isGuestChatCredential(accessToken.value ?? '')) void open();
  });

  return { conversationId };
}
