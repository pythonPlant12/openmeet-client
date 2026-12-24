<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { MessageCircleMore } from 'lucide-vue-next';
import { ref, toRef, watch } from 'vue';

import ChatThread from '@/components/dashboard-page/chat/ChatThread.vue';
import { Dialog, DialogDescription, DialogHeader, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';
import { LoadingRipple } from '@/components/ui/loading';
import { useConversationChat } from '@/composables/useConversationChat';
import { SocialApiError, socialApi } from '@/services/social-api';

const props = defineProps<{
  /** The SFU room of the meeting whose chat is shown. */
  roomId: string | null;
  accessToken: string;
  localUserId: string | null;
}>();
const open = defineModel<boolean>('open', { required: true });

// Meeting history shows a meeting's chat read-only. People write in it only from the room, while it is live.
const conversationId = ref<string | null>(null);
const isOpening = ref(false);
const error = ref('');
const thread = ref<InstanceType<typeof ChatThread> | null>(null);
const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
let request = 0;

const chat = useConversationChat({
  conversationId,
  accessToken: toRef(props, 'accessToken'),
  localUserId: toRef(props, 'localUserId'),
  visible: open,
  scroller: thread,
});
const { messages, unreadEdits, content, isLoading, isLoadingOlder, unreadStartSequence, attachmentUrls } = chat;

async function openChat(roomId: string) {
  const current = ++request;
  conversationId.value = null;
  error.value = '';
  isOpening.value = true;
  try {
    const conversation = await socialApi.openMeetingChat(props.accessToken, roomId);
    if (current === request) conversationId.value = conversation.id;
  } catch (openError) {
    if (current !== request) return;
    console.error('[MeetingChatDialog] Failed to open the meeting chat:', openError);
    const status = openError instanceof SocialApiError ? openError.status : 0;
    // 404: nobody signed in opened the chat during the meeting, so it has none.
    error.value =
      status === 403
        ? 'Only people who joined this meeting can read its chat.'
        : status === 404
          ? 'Nobody wrote in this meeting chat.'
          : 'Could not open this meeting chat.';
  } finally {
    if (current === request) isOpening.value = false;
  }
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

watch(
  [open, () => props.roomId],
  ([isOpen, roomId]) => {
    if (isOpen && roomId) void openChat(roomId);
    else request += 1;
  },
  { immediate: true },
);
</script>

<template>
  <Dialog v-model:open="open">
    <HarborDialogContent
      overlay-class="bg-harbor-shade/30 backdrop-blur-md"
      class="marketing-font top-[calc(50%+2.25rem)] flex h-[min(40rem,calc(100dvh-6rem))] w-[calc(100%-2rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-[1.75rem] border-harbor-line bg-harbor-surface p-0 text-harbor-ink"
      data-meeting-chat
    >
      <DialogHeader class="min-h-16 flex-row items-center gap-3 space-y-0 border-b border-harbor-line py-3 pl-4 pr-14">
        <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-harbor-avatar text-harbor-icon">
          <MessageCircleMore class="size-5" />
        </span>
        <div class="min-w-0 flex-1 text-left">
          <DialogTitle class="truncate text-base font-semibold">Meeting chat</DialogTitle>
          <DialogDescription class="truncate text-xs text-harbor-muted"
            >Kept with this meeting's link</DialogDescription
          >
        </div>
      </DialogHeader>
      <div v-if="isOpening" class="flex flex-1 items-center justify-center">
        <LoadingRipple class="size-7 text-harbor-icon" />
      </div>
      <p
        v-else-if="error"
        data-meeting-chat-error
        class="m-4 rounded-xl bg-harbor-danger-soft px-3 py-2.5 text-sm text-harbor-danger-strong"
      >
        {{ error }}
      </p>
      <ChatThread
        v-else-if="conversationId"
        ref="thread"
        v-model:content="content"
        read-only
        read-only-note="Read-only outside the meeting. Join the meeting to write here."
        :thread-key="conversationId"
        :messages="messages"
        :loading="isLoading"
        :loading-older="isLoadingOlder"
        show-sender
        :prefers-reduced-motion="prefersReducedMotion"
        :should-animate="chat.shouldAnimate"
        :is-local="chat.isLocal"
        :message-status="chat.messageStatus"
        :format-time="formatTime"
        :attachment-urls="attachmentUrls"
        :is-attachment-loading="chat.isAttachmentLoading"
        :has-attachment-error="chat.hasAttachmentError"
        :load-attachment="chat.loadAttachment"
        :unread-start-sequence="unreadStartSequence"
        :unread-edit-sequences="unreadEdits"
        @edit-seen="chat.markEditSeen"
        empty-text="No messages in this meeting chat."
        @scroll-top="chat.loadOlder"
        @load-unread="chat.loadUnread"
      />
    </HarborDialogContent>
  </Dialog>
</template>
