<script setup lang="ts">
import { ChevronDown, MessageSquare, PictureInPicture2 } from 'lucide-vue-next';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

// The desktop call screen's top row: the collapse button (signed-in only, ADR 0001) and the room name on the
// left, and the call popout (where the platform has one) and the chat on the right.
const props = defineProps<{
  roomName: string;
  canCollapse?: boolean;
  /** Shows the button that opens the call in a window that stays on top (see useCallPopout). */
  canPopOut?: boolean;
  isPoppedOut?: boolean;
  isChatOpen: boolean;
  unreadCount: number;
}>();
const emit = defineEmits<{ (e: 'toggle-chat'): void; (e: 'collapse'): void; (e: 'toggle-pop-out'): void }>();
const { t } = useI18n();

const chatAriaLabel = computed(() => {
  if (props.isChatOpen) return t('meeting.controls.closeChat');
  if (props.unreadCount) return t('meeting.controls.openChatWithUnread', { count: props.unreadCount });
  return t('meeting.controls.openChat');
});
</script>

<template>
  <div
    class="marketing-font pointer-events-none fixed inset-x-0 top-5 z-50 flex items-center justify-between gap-4 px-6 text-harbor-ink"
    data-call-desktop-top-bar
  >
    <div class="flex min-w-0 max-w-[50%] items-center gap-3">
      <button
        v-if="canCollapse"
        type="button"
        class="call-button call-chip pointer-events-auto shrink-0"
        :aria-label="t('meeting.controls.collapse')"
        data-collapse-trigger
        @click="emit('collapse')"
      >
        <ChevronDown />
      </button>
      <span
        class="call-chip pointer-events-auto flex h-[var(--meeting-control-size)] min-w-0 items-center truncate px-4 text-sm font-semibold"
        data-room-name
        >{{ roomName }}</span
      >
    </div>
    <div class="flex items-center gap-2">
      <button
        v-if="canPopOut"
        type="button"
        class="call-button call-chip pointer-events-auto"
        :aria-label="isPoppedOut ? t('meeting.controls.closePopOut') : t('meeting.controls.popOut')"
        :title="isPoppedOut ? t('meeting.controls.closePopOut') : t('meeting.controls.popOut')"
        :aria-pressed="isPoppedOut"
        :data-active="isPoppedOut"
        data-pop-out-trigger
        @click="emit('toggle-pop-out')"
      >
        <PictureInPicture2 />
      </button>
      <button
        type="button"
        class="call-button call-chip pointer-events-auto relative"
        :aria-label="chatAriaLabel"
        :aria-pressed="isChatOpen"
        :data-active="isChatOpen"
        data-chat-trigger
        @click="emit('toggle-chat')"
      >
        <MessageSquare />
        <span
          v-if="unreadCount > 0 && !isChatOpen"
          class="absolute -right-0.5 -top-0.5 flex size-5 items-center justify-center rounded-full bg-harbor-accent text-[0.6875rem] font-bold text-harbor-app"
        >
          {{ unreadCount > 9 ? '9+' : unreadCount }}
        </span>
      </button>
    </div>
  </div>
</template>
