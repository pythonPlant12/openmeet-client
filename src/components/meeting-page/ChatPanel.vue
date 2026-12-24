<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { BellRing, MessageCircleMore } from 'lucide-vue-next';
import { computed, nextTick, ref, toRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import ChatThread from '@/components/dashboard-page/chat/ChatThread.vue';
import { RoundButton } from '@/components/ui/round-button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useConversationChat } from '@/composables/useConversationChat';
import { swallowNextClick } from '@/lib/swallow-next-click';
import {
  type SystemNotificationPermission,
  getSystemNotificationPermission,
  requestSystemNotificationPermission,
} from '@/services/notifications';

interface Props {
  open: boolean;
  /** The conversation the panel shows: the one a call started from, or a meeting's meeting chat. It is `null` while
   * the meeting chat opens. */
  conversationId?: string | null;
  /** The user's access token, or a guest's meeting chat credential (`guestChatCredential`). */
  accessToken?: string | null;
  /** The reader's own ID in the conversation: their account, or a guest's in-room ID. */
  localUserId?: string | null;
  /** A guest in a meeting may read, send, and upload, but not react or use commands, which need an account. */
  guest?: boolean;
}

interface Emits {
  (e: 'update:open', value: boolean): void;
  /** The conversation's unread messages while the panel is closed. */
  (e: 'unread-count', count: number): void;
}

const props = withDefaults(defineProps<Props>(), {
  conversationId: null,
  accessToken: null,
  localUserId: null,
  guest: false,
});
const emit = defineEmits<Emits>();
const { locale, t } = useI18n();

const thread = ref<InstanceType<typeof ChatThread> | null>(null);
const chat = useConversationChat({
  conversationId: toRef(props, 'conversationId'),
  accessToken: toRef(props, 'accessToken'),
  localUserId: toRef(props, 'localUserId'),
  visible: toRef(props, 'open'),
  scroller: thread,
});
watch(chat.unreadCount, (count) => emit('unread-count', count), { immediate: true });
const {
  messages: conversationMessages,
  content: conversationContent,
  replyTo: conversationReplyTo,
  attachments: conversationAttachments,
  isLoading: isLoadingConversation,
  isLoadingOlder: isLoadingOlderConversation,
  isSending: isSendingConversation,
  unreadStartSequence,
  unreadEdits,
  attachmentUrls,
  gifResults,
  isSearchingGifs,
  gifSearchError,
  gifPreviewUrls,
} = chat;
const chatTitle = computed(() =>
  chat.isGroup.value && chat.conversation.value?.title ? chat.conversation.value.title : t('meeting.chat.title'),
);
const chatSubtitle = computed(() =>
  t(chat.isMeetingChat.value ? 'meeting.chat.meetingSubtitle' : 'meeting.chat.conversationSubtitle'),
);
const notificationPermission = ref<SystemNotificationPermission>(getSystemNotificationPermission());
const isDesktop = useMediaQuery('(min-width: 640px)');
const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const sheetSide = computed<'bottom' | 'right'>(() => (isDesktop.value ? 'right' : 'bottom'));
// On phones the chat opens at half height, so the video stays visible above it, and expands to full height.
const isExpanded = ref(false);
const sheetSize = computed(() => (isDesktop.value ? 'side' : isExpanded.value ? 'full' : 'half'));
const sheetSizeClass = computed(
  () =>
    ({
      side: 'h-[75vh]',
      half: 'h-[50dvh]',
      full: 'h-[calc(100dvh-env(safe-area-inset-top)-0.5rem)]',
    })[sheetSize.value],
);
/** A swipe on the handle this long expands (up) or shrinks (down) the sheet. */
const HANDLE_SWIPE_PX = 30;
let handleSwipeStartY: number | null = null;

function onHandlePointerDown(event: PointerEvent) {
  handleSwipeStartY = event.clientY;
}

function onHandlePointerUp(event: PointerEvent) {
  if (handleSwipeStartY === null) return;
  const lift = handleSwipeStartY - event.clientY;
  handleSwipeStartY = null;
  if (Math.abs(lift) < HANDLE_SWIPE_PX) return;
  // The swipe ends in a click on the handle, which would toggle the size straight back.
  swallowNextClick();
  if (lift > 0) isExpanded.value = true;
  else if (isExpanded.value) isExpanded.value = false;
  else emit('update:open', false);
}

const enableNotifications = async () => {
  notificationPermission.value = await requestSystemNotificationPermission();
};

const formatTime = (value: string): string =>
  new Date(value).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' });

// A press outside the chat closes it. Focus moving away does not, and neither do presses on the chat
// button (it toggles the chat itself) or on menus, toasts, and dialogs that float above the meeting.
const KEEP_OPEN_TARGETS = '[data-chat-trigger], [role="menu"], [role="dialog"], [data-sonner-toaster]';
const handleInteractOutside = (event: Event) => {
  const original = (event as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent;
  const target = original?.target instanceof Element ? original.target : null;
  if (original?.type === 'focusin' || target?.closest(KEEP_OPEN_TARGETS)) {
    event.preventDefault();
    return;
  }
  original?.preventDefault();
  event.preventDefault();
  emit('update:open', false);
};
const restoreChatTriggerFocus = (event: Event) => {
  event.preventDefault();
  window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-chat-trigger]')?.focus());
};

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      isExpanded.value = false;
      return;
    }
    await nextTick();
    thread.value?.scrollToBottom('auto');
  },
  { immediate: true },
);
</script>

<template>
  <Sheet :open="open" :modal="false" @update:open="emit('update:open', $event)">
    <!-- data-dismiss-guard: a press outside the open chat only closes it (installOverlayClickGuard). -->
    <SheetContent
      data-dismiss-guard
      :side="sheetSide"
      :show-overlay="false"
      :data-chat-size="sheetSize"
      :class="sheetSizeClass"
      class="harbor-chat-panel marketing-font top-auto flex w-full flex-col transition-[height] duration-300 gap-0 overflow-hidden rounded-[1.5rem] border-0 bg-harbor-surface p-0 text-harbor-ink shadow-harbor-float data-[state=closed]:fade-out-0 sm:bottom-20 sm:right-4 sm:mb-4 sm:max-w-md"
      @interact-outside="handleInteractOutside"
      @close-auto-focus="restoreChatTriggerFocus"
    >
      <button
        v-if="sheetSize !== 'side'"
        type="button"
        class="flex h-5 w-full shrink-0 touch-none items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-harbor-subtle"
        :aria-label="t(isExpanded ? 'meeting.chat.shrink' : 'meeting.chat.expand')"
        :aria-expanded="isExpanded"
        data-chat-expand
        @pointerdown="onHandlePointerDown"
        @pointerup="onHandlePointerUp"
        @click="isExpanded = !isExpanded"
      >
        <span aria-hidden="true" class="h-1 w-9 rounded-full bg-harbor-line" />
      </button>
      <SheetHeader class="min-h-16 flex-row items-center gap-3 space-y-0 border-b border-harbor-line py-3 pl-4 pr-14">
        <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-harbor-avatar text-harbor-icon">
          <MessageCircleMore class="size-5" />
        </span>
        <div class="min-w-0 flex-1 text-left">
          <SheetTitle class="truncate text-base font-semibold text-harbor-ink">{{ chatTitle }}</SheetTitle>
          <SheetDescription class="truncate text-xs text-harbor-muted">{{ chatSubtitle }}</SheetDescription>
        </div>
        <RoundButton
          v-if="notificationPermission === 'default'"
          size="sm"
          :aria-label="t('notifications.enableChat')"
          :title="t('notifications.enableChat')"
          @click="enableNotifications"
        >
          <BellRing />
        </RoundButton>
      </SheetHeader>

      <ChatThread
        ref="thread"
        v-model:content="conversationContent"
        v-model:reply-to="conversationReplyTo"
        v-model:attachments="conversationAttachments"
        :thread-key="conversationId"
        :messages="conversationMessages"
        :loading="isLoadingConversation || !conversationId"
        :loading-older="isLoadingOlderConversation"
        :sending="isSendingConversation"
        :show-sender="chat.isGroup.value || chat.isMeetingChat.value"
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
        :edit-message="guest ? undefined : chat.editMessage"
        :gif-results="gifResults"
        :gif-search-loading="isSearchingGifs"
        :gif-search-error="gifSearchError"
        :gif-preview-urls="gifPreviewUrls"
        :is-gif-preview-loading="chat.isGifPreviewLoading"
        :empty-text="t('meeting.chat.empty')"
        :placeholder="t('meeting.chat.placeholder')"
        :send-label="t('meeting.chat.sendShort')"
        :reactions-enabled="!guest"
        :commands-enabled="!guest"
        @scroll-top="chat.loadOlder"
        @load-unread="chat.loadUnread"
        @send="chat.send"
        @react="chat.toggleReaction"
        @search-gifs="chat.searchGifs"
        @load-gif-previews="chat.loadGifPreviews"
        @select-gif="chat.selectGif"
        @retry="chat.retry"
        @edit-seen="chat.markEditSeen"
      />
    </SheetContent>
  </Sheet>
</template>
