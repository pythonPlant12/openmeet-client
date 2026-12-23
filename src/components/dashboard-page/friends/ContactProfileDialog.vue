<script setup lang="ts">
import {
  CalendarDays,
  Check,
  Clock3,
  Copy,
  Ellipsis,
  Mail,
  MessageCircle,
  Phone,
  UserPlus,
  UserX,
  X,
} from 'lucide-vue-next';
import { computed, ref } from 'vue';

import InfoPage from '@/components/dashboard-page/details/InfoPage.vue';
import SharedMediaPanel from '@/components/dashboard-page/shared-media/SharedMediaPanel.vue';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LoadingRipple } from '@/components/ui/loading';
import { RoundButtonGroup } from '@/components/ui/round-button';
import { toast } from '@/components/ui/toast';
import { useFullAvatar } from '@/composables/useFullAvatar';
import { userStatusOption } from '@/config/user-status.config';
import type { ContactProfile, Friend, FriendRequest, Friendship } from '@/services/social-api';

const props = defineProps<{
  open: boolean;
  confirmationOpen: boolean;
  profile: ContactProfile | null;
  profileFriend: Friend | null;
  /** The viewer's live friendship with this person; the friend button follows it. */
  friendship?: Friendship;
  pendingRequest?: FriendRequest | null;
  /** True while a friend request is being sent or cancelled. */
  friendRequestBusy?: boolean;
  loading: boolean;
  error: string;
  removingId: string | null;
  opening: string | null;
  respondingId?: string | null;
  callActive: boolean;
  avatarUrls: Record<string, string>;
  avatarLoading: boolean;
  formatDate: (value: string | null) => string;
  /** True while there is a direct live call between the viewer and this person: the picture rings. */
  inLiveCall?: boolean;
  /** The direct chat with this person, whose shared media the profile lists. */
  sharedConversationId?: string | null;
  accessToken?: string;
  currentUserId?: string | null;
}>();
const isAvatarPreviewOpen = ref(false);
const fullAvatarUrl = useFullAvatar(
  () => props.profile?.avatarUrl,
  () => isAvatarPreviewOpen.value,
);
const copiedNickname = ref(false);
const friendButton = computed(() => {
  switch (props.friendship ?? props.profile?.friendship ?? 'none') {
    case 'none':
      return 'add';
    case 'requestSent':
      return 'requested';
    case 'requestReceived':
      return props.pendingRequest ? 'respond' : 'none';
    default:
      return 'none';
  }
});
const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'update:confirmationOpen', value: boolean): void;
  (event: 'call'): void;
  (event: 'chat'): void;
  (event: 'remove'): void;
  (event: 'add-friend'): void;
  (event: 'cancel-request'): void;
  (event: 'accept-request', request: FriendRequest): void;
  (event: 'decline-request', request: FriendRequest): void;
}>();
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}
function statusLabel(status: ContactProfile['status']) {
  return userStatusOption(status).label;
}
async function copyNickname(nickname: string) {
  try {
    await navigator.clipboard.writeText(nickname);
    copiedNickname.value = true;
    window.setTimeout(() => (copiedNickname.value = false), 2_000);
  } catch (error) {
    console.error('[ContactProfileDialog] Failed to copy nickname:', error);
    toast({ title: 'Could not copy nickname.', variant: 'destructive' });
  }
}
</script>
<template>
  <InfoPage
    :open="open"
    title="Profile info"
    :description="`${profile?.name ?? 'This person'}'s profile and status.`"
    :busy="!!profile && loading"
    @update:open="emit('update:open', $event)"
  >
    <!-- A friend's actions sit at the top right, in the same white pill as the chat header's call buttons.
         Removing a friend asks for confirmation first. -->
    <template v-if="profile && profileFriend" #actions>
      <RoundButtonGroup v-if="profileFriend" aria-label="Profile actions">
        <button
          type="button"
          class="size-10"
          data-start-call
          :disabled="opening !== null || callActive"
          aria-label="Start a call"
          title="Call"
          @click="emit('call')"
        >
          <Phone class="size-[1.125rem]" /></button
        ><button
          type="button"
          class="size-10"
          data-open-chat
          :disabled="opening !== null"
          aria-label="Send a message"
          title="Chat"
          @click="emit('chat')"
        >
          <MessageCircle class="size-5" />
        </button>
        <DropdownMenu :modal="false">
          <DropdownMenuTrigger as-child>
            <button type="button" class="size-10" aria-label="More profile actions" title="More" data-profile-more>
              <Ellipsis class="size-5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" :side-offset="8" class="min-w-52">
            <DropdownMenuItem
              variant="danger"
              data-remove-friend
              :disabled="removingId !== null"
              @select="emit('update:confirmationOpen', true)"
            >
              <UserX />Remove friend
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </RoundButtonGroup>
    </template>
    <!-- Render the fallback profile immediately and update it in place, so the page does not jump when the live
         details arrive. -->
    <div v-if="loading && !profile" class="flex min-h-64 items-center justify-center">
      <LoadingRipple class="size-7 text-harbor-accent" />
    </div>
    <!-- A profile link can name no one, for example after a nickname change. -->
    <p
      v-else-if="!profile && error"
      class="flex min-h-64 items-center justify-center text-center text-base font-semibold text-harbor-muted"
      data-profile-unavailable
      role="alert"
    >
      {{ error }}
    </p>
    <div v-else-if="profile" class="space-y-8">
      <p
        v-if="error"
        class="rounded-xl border border-harbor-danger/25 bg-harbor-danger-soft px-4 py-3 text-sm text-harbor-danger-strong"
        role="alert"
      >
        {{ error }}
      </p>
      <section class="flex flex-col items-center gap-5 pt-2 text-center">
        <span class="relative shrink-0">
          <button
            v-if="avatarUrls[profile.id]"
            type="button"
            data-profile-avatar
            class="harbor-ghost-action flex size-28 items-center justify-center overflow-hidden rounded-[28%] bg-harbor-avatar p-0"
            :class="[
              'border-2',
              inLiveCall
                ? 'harbor-live-call-ring'
                : userStatusOption(profile.isOnline ? profile.status : 'offline').borderClass,
            ]"
            :aria-label="`View ${profile.name}'s profile picture`"
            @click="isAvatarPreviewOpen = true"
          >
            <img
              :src="avatarUrls[profile.id]"
              :alt="`${profile.name}'s profile picture`"
              class="size-full object-cover"
            />
          </button>
          <span
            v-else-if="profile.avatarUrl && avatarLoading"
            data-profile-avatar
            class="flex size-28 items-center justify-center overflow-hidden rounded-[28%] bg-harbor-avatar"
            :class="[
              'border-2',
              inLiveCall
                ? 'harbor-live-call-ring'
                : userStatusOption(profile.isOnline ? profile.status : 'offline').borderClass,
            ]"
          >
            <LoadingRipple class="size-6 text-harbor-accent" />
          </span>
          <span
            v-else
            data-profile-avatar
            class="flex size-28 items-center justify-center overflow-hidden rounded-[28%] bg-harbor-avatar text-3xl font-semibold text-harbor-accent"
            :class="[
              'border-2',
              inLiveCall
                ? 'harbor-live-call-ring'
                : userStatusOption(profile.isOnline ? profile.status : 'offline').borderClass,
            ]"
            >{{ initials(profile.name) }}</span
          >
          <span
            v-if="profile.isOnline"
            data-online-indicator
            role="img"
            :aria-label="statusLabel(profile.status)"
            :title="statusLabel(profile.status)"
            class="absolute bottom-0.5 right-0.5 size-5 rounded-full border-[3px] border-harbor-surface"
            :class="userStatusOption(profile.status).dotClass"
          />
        </span>
        <div class="min-w-0 max-w-full">
          <h3 class="truncate text-3xl font-semibold leading-tight tracking-[-0.03em]">{{ profile.name }}</h3>
          <div
            class="mt-1 flex items-center justify-center gap-1 text-base text-harbor-muted"
            :class="{ invisible: !profile.nickname }"
            :inert="!profile.nickname || undefined"
          >
            <span class="truncate">@{{ profile.nickname || 'nickname' }}</span>
            <button
              type="button"
              class="harbor-ghost-action shrink-0 rounded-md p-1 text-harbor-icon"
              :aria-label="copiedNickname ? 'Nickname copied' : 'Copy nickname'"
              :title="copiedNickname ? 'Copied' : 'Copy nickname'"
              @click="copyNickname(profile.nickname)"
            >
              <Check v-if="copiedNickname" class="size-4" /><Copy v-else class="size-4" />
            </button>
          </div>
        </div>
        <p
          class="max-w-md text-sm leading-6"
          :class="profile.statusMessage ? 'text-harbor-icon' : 'text-harbor-subtle'"
        >
          {{
            profile.statusMessage
              ? `“${profile.statusMessage}”`
              : profile.relationship === 'none'
                ? 'Add each other as friends to see status and contact details.'
                : 'No status message.'
          }}
        </p>
        <!-- One friend button that follows the friendship. A friend's profile has none: Call and Chat are its
             actions. -->
        <div
          v-if="profile.relationship !== 'owner' && friendButton !== 'none'"
          class="flex flex-wrap items-center justify-center gap-3"
          data-friend-button
        >
          <Button
            v-if="friendButton === 'add'"
            type="button"
            variant="pill-accent"
            size="pill"
            data-add-friend
            :disabled="friendRequestBusy"
            @click="emit('add-friend')"
            ><UserPlus />Add friend</Button
          >
          <Button
            v-else-if="friendButton === 'requested'"
            type="button"
            variant="pill"
            size="pill"
            data-cancel-friend-request
            title="Cancel friend request"
            :disabled="friendRequestBusy"
            @click="emit('cancel-request')"
            ><Check />Requested</Button
          >
          <template v-else-if="friendButton === 'respond' && pendingRequest">
            <Button
              type="button"
              variant="pill"
              size="pill"
              data-decline-friend-request
              :disabled="!!respondingId"
              @click="emit('decline-request', pendingRequest)"
              ><X />Decline</Button
            ><Button
              type="button"
              variant="pill-accent"
              size="pill"
              data-accept-friend-request
              :disabled="!!respondingId"
              @click="emit('accept-request', pendingRequest)"
              ><Check />Accept</Button
            >
          </template>
        </div>
      </section>
      <section class="grid gap-4 rounded-[1.4rem] bg-harbor-app p-4 text-sm sm:grid-cols-3">
        <div class="inline-flex min-w-0 items-center gap-3 text-harbor-muted">
          <Mail class="size-4 shrink-0 text-harbor-icon" /><span class="min-w-0"
            ><span class="block text-xs">Email</span
            ><strong class="block truncate font-semibold text-harbor-ink">{{
              profile.relationship === 'none' ? 'Shared with friends' : profile.email
            }}</strong></span
          >
        </div>
        <div class="inline-flex items-center gap-3 text-harbor-muted">
          <CalendarDays class="size-4 shrink-0 text-harbor-icon" /><span class="min-w-0"
            ><span class="block text-xs">Joined</span
            ><strong class="block font-semibold text-harbor-ink">{{ formatDate(profile.createdAt) }}</strong></span
          >
        </div>
        <div class="inline-flex items-center gap-3 text-harbor-muted">
          <Clock3 class="size-4 shrink-0 text-harbor-icon" /><span class="min-w-0"
            ><span class="block text-xs">Last active</span
            ><strong class="block font-semibold text-harbor-ink">{{ formatDate(profile.lastSeenAt) }}</strong></span
          >
        </div>
      </section>
      <SharedMediaPanel
        v-if="sharedConversationId && profile.relationship !== 'owner'"
        :conversation-id="sharedConversationId"
        :access-token="accessToken"
        :user-id="currentUserId"
      />
    </div>
  </InfoPage>
  <Dialog :open="isAvatarPreviewOpen" @update:open="isAvatarPreviewOpen = $event"
    ><HarborDialogContent
      overlay-class="!z-[1050] bg-harbor-shade/50 backdrop-blur-lg"
      hide-close
      class="!z-[1050] w-auto max-w-[min(88dvw,42rem)] border-0 bg-transparent p-0 shadow-none"
      ><DialogTitle class="sr-only">{{ profile?.name }} profile picture</DialogTitle
      ><img
        v-if="profile && avatarUrls[profile.id]"
        :src="fullAvatarUrl ?? avatarUrls[profile.id]"
        :alt="`${profile.name}'s profile picture`"
        class="max-h-[78dvh] max-w-[min(88dvw,42rem)] rounded-[2rem] object-contain shadow-[0_24px_70px_rgba(16,47,53,0.35)]"
      />
    </HarborDialogContent> </Dialog
  ><ConfirmDialog
    :open="confirmationOpen"
    :icon="UserX"
    :title="`Remove ${profileFriend?.name ?? 'friend'}?`"
    description="They leave your friends. You can send another request later."
    action-label="Remove friend"
    busy-label="Removing..."
    :busy="removingId !== null"
    @update:open="emit('update:confirmationOpen', $event)"
    @confirm="emit('remove')"
  />
</template>
