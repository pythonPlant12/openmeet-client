<script setup lang="ts">
import {
  ChevronDown,
  ChevronRight,
  MessageSquare,
  PictureInPicture2,
  SwitchCamera,
  UserRoundPlus,
} from 'lucide-vue-next';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

import CallInviteMenuItems from './CallInviteMenuItems.vue';

// The phone call screen's top bar: the room name, which opens the controls panel, then audio output, invite, the
// camera flip while the camera is on and a back camera exists, the call popout where the platform has one, and
// chat. It sits below the notch. For signed-in people the collapse button on the left shrinks the call to the
// mini call (ADR 0001).
const props = defineProps<{
  roomName: string;
  /** Signed-in people can collapse the call; guests have no workspace to return to. */
  canCollapse?: boolean;
  /** The camera flip shows only while your camera is on and the device has a back camera. */
  canFlipCamera?: boolean;
  /** Shows the button that floats the call over other apps (see useCallPopout). */
  canPopOut?: boolean;
  isPoppedOut?: boolean;
  meetingId: string;
  inviteMode: 'enabled' | 'signedOut' | 'hidden';
  isChatOpen: boolean;
  unreadCount: number;
}>();
const emit = defineEmits<{
  (e: 'toggle-chat'): void;
  (e: 'invite'): void;
  (e: 'open-panel'): void;
  (e: 'collapse'): void;
  (e: 'flip-camera'): void;
  (e: 'toggle-pop-out'): void;
}>();
const { t } = useI18n();

const chatAriaLabel = computed(() => {
  if (props.isChatOpen) return t('meeting.controls.closeChat');
  if (props.unreadCount) return t('meeting.controls.openChatWithUnread', { count: props.unreadCount });
  return t('meeting.controls.openChat');
});
</script>

<template>
  <div
    class="marketing-font pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-50 flex items-center gap-2 px-4 text-harbor-ink"
    data-call-phone-top-bar
  >
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <button
        v-if="canCollapse"
        type="button"
        class="call-button call-chip pointer-events-auto size-11 shrink-0"
        :aria-label="t('meeting.controls.collapse')"
        data-collapse-trigger
        @click="emit('collapse')"
      >
        <ChevronDown />
      </button>
      <button
        type="button"
        class="call-chip pointer-events-auto flex h-11 min-w-0 max-w-full items-center gap-1 pl-4 pr-2.5 text-sm font-semibold"
        :aria-label="t('meeting.controls.moreControls')"
        data-room-name
        @click="emit('open-panel')"
      >
        <span class="min-w-0 truncate">{{ roomName }}</span>
        <ChevronRight class="size-4 shrink-0 text-harbor-icon" aria-hidden="true" />
      </button>
    </div>
    <div class="pointer-events-auto flex items-center gap-2">
      <slot name="audio-output" />
      <button
        v-if="inviteMode !== 'hidden'"
        type="button"
        class="call-button call-chip size-11"
        :aria-label="t('meeting.controls.invitePeople')"
        data-invite-trigger
        @click="emit('invite')"
      >
        <UserRoundPlus />
      </button>
      <DropdownMenu v-else>
        <DropdownMenuTrigger as-child>
          <button type="button" class="call-button call-chip size-11" :aria-label="t('meeting.controls.openShare')">
            <UserRoundPlus />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" :side-offset="10" class="meeting-menu marketing-font w-60">
          <CallInviteMenuItems :meeting-id="meetingId" :invite-mode="inviteMode" @invite="emit('invite')" />
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        v-if="canFlipCamera"
        type="button"
        class="call-button call-chip size-11"
        :aria-label="t('meeting.controls.flipCamera')"
        data-flip-camera
        @click="emit('flip-camera')"
      >
        <SwitchCamera />
      </button>
      <button
        v-if="canPopOut"
        type="button"
        class="call-button call-chip size-11"
        :aria-label="isPoppedOut ? t('meeting.controls.closePopOut') : t('meeting.controls.popOut')"
        :aria-pressed="isPoppedOut"
        data-pop-out-trigger
        @click="emit('toggle-pop-out')"
      >
        <PictureInPicture2 />
      </button>
      <button
        type="button"
        class="call-button call-chip relative size-11"
        :aria-label="chatAriaLabel"
        :aria-pressed="isChatOpen"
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
