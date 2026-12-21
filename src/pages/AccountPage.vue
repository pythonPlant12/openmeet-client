<script setup lang="ts">
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Check,
  Copy,
  Eye,
  KeyRound,
  LogOut,
  MailWarning,
  Trash2,
} from 'lucide-vue-next';
import { motion } from 'motion-v';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingRipple } from '@/components/ui/loading';
import { toast } from '@/components/ui/toast/store';
import { useAuth } from '@/composables/useAuth';
import { useFullAvatar } from '@/composables/useFullAvatar';
import { useSwipeBack } from '@/composables/useSwipeBack';
import { USER_STATUS_OPTIONS } from '@/config/user-status.config';
import { authApi } from '@/services/auth-api';
import { hasNativeMediaPicker, pickNativeMedia } from '@/services/media-picker';
import { type UserStatus, socialApi } from '@/services/social-api';
import { AuthEventType } from '@/xstate/machines/auth/types';

const router = useRouter();
const swipeBack = useSwipeBack({ onBack: () => router.push('/dashboard') });
const { t } = useI18n();
const { accessToken, currentUser, isAuthenticated, isCheckingSession, send } = useAuth();

const name = ref('');
const nickname = ref('');
const email = ref('');
const statusMessage = ref('');
const status = ref<UserStatus | null>(null);
const isUpdatingStatus = ref(false);
const isNicknameCopied = ref(false);
let nicknameCopiedTimer: number | undefined;
const avatarUrl = ref<string | null>(null);
const avatarInput = ref<HTMLInputElement | null>(null);
const isAvatarPreviewOpen = ref(false);
const avatarPath = ref<string | null>(null);
const fullAvatarUrl = useFullAvatar(
  () => avatarPath.value,
  () => isAvatarPreviewOpen.value,
);
const isLoadingProfile = ref(false);
const isSendingVerification = ref(false);
const isSendingPasswordLink = ref(false);
// Unknown until the session loads, so the warning does not flash for verified users.
const isEmailUnverified = computed(() => currentUser.value?.email_verified === false);
const hasPassword = computed(() => currentUser.value?.has_password !== false);
const isSaving = ref(false);
const profileError = ref('');
let profileRequest = 0;
let avatarObjectUrl: string | null = null;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

const initials = computed(
  () =>
    name.value
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || '?',
);

watch(
  [currentUser, accessToken, isAuthenticated, isCheckingSession],
  ([user, token, authenticated, checking]) => {
    if (!checking && !authenticated) {
      void router.replace('/login');
      return;
    }
    if (!user || !token) return;

    name.value = user.name;
    nickname.value = user.nickname;
    email.value = user.email;
    profileError.value = '';
    const request = ++profileRequest;
    isLoadingProfile.value = true;

    void socialApi
      .getCurrentUserProfile(token)
      .then((profile) => {
        if (request !== profileRequest) return;
        name.value = profile.name;
        email.value = profile.email;
        nickname.value = profile.nickname;
        void loadAvatar(profile.avatarUrl);
        statusMessage.value = profile.statusMessage;
        status.value = profile.status;
      })
      .catch((error) => {
        console.error('[Account] Failed to load profile:', error);
        if (request === profileRequest) profileError.value = t('account.profileUnavailable');
      })
      .finally(() => {
        if (request === profileRequest) isLoadingProfile.value = false;
      });
  },
  { immediate: true },
);

// Statuses apply immediately, independent of the profile form's Save button.
async function updateStatus(nextStatus: UserStatus) {
  if (!accessToken.value || nextStatus === status.value || isUpdatingStatus.value) return;
  const previous = status.value;
  status.value = nextStatus;
  isUpdatingStatus.value = true;
  try {
    await socialApi.updateCurrentUserStatus(accessToken.value, nextStatus);
    window.dispatchEvent(new Event('openmeet:profile-updated'));
  } catch (error) {
    console.error('[Account] Failed to update status:', error);
    status.value = previous;
    toast({ title: 'Could not update your status.', variant: 'destructive' });
  } finally {
    isUpdatingStatus.value = false;
  }
}

async function copyNickname() {
  if (!nickname.value) return;
  try {
    await navigator.clipboard.writeText(nickname.value);
    isNicknameCopied.value = true;
    window.clearTimeout(nicknameCopiedTimer);
    nicknameCopiedTimer = window.setTimeout(() => (isNicknameCopied.value = false), 2_000);
  } catch (error) {
    console.error('[Account] Failed to copy nickname:', error);
    toast({ title: 'Could not copy nickname.', variant: 'destructive' });
  }
}

// The navbar can change the status too; keep this page in step without touching unsaved form fields.
async function refreshStatus() {
  if (!accessToken.value) return;
  try {
    status.value = (await socialApi.getCurrentUserProfile(accessToken.value)).status;
  } catch (error) {
    console.error('[Account] Failed to refresh status:', error);
  }
}

window.addEventListener('openmeet:profile-updated', refreshStatus);

async function handleProfileSave() {
  if (!accessToken.value) return;
  isSaving.value = true;
  profileError.value = '';
  try {
    const profile = await socialApi.updateCurrentUserProfile(accessToken.value, {
      name: name.value,
      nickname: nickname.value,
      statusMessage: statusMessage.value,
    });
    name.value = profile.name;
    nickname.value = profile.nickname;
    statusMessage.value = profile.statusMessage;
    window.dispatchEvent(new Event('openmeet:profile-updated'));
    toast({ title: 'Profile updated', description: 'Your account details were saved.', variant: 'success' });
  } catch (error) {
    console.error('[Account] Failed to update profile:', error);
    profileError.value = error instanceof Error ? error.message : t('account.profileUnavailable');
    toast({ title: 'Could not update profile', description: profileError.value, variant: 'destructive' });
  } finally {
    isSaving.value = false;
  }
}

async function loadAvatar(path: string | null) {
  if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);
  avatarObjectUrl = null;
  avatarUrl.value = null;
  avatarPath.value = path;
  if (!path || !accessToken.value) return false;

  try {
    const nextAvatarUrl = URL.createObjectURL(await socialApi.loadAvatar(accessToken.value, path));
    const image = new Image();
    image.src = nextAvatarUrl;
    try {
      await image.decode();
    } catch (error) {
      URL.revokeObjectURL(nextAvatarUrl);
      throw error;
    }
    avatarObjectUrl = nextAvatarUrl;
    avatarUrl.value = avatarObjectUrl;
    return true;
  } catch (error) {
    console.error('[Account] Failed to load avatar:', error);
    return false;
  }
}

async function chooseAvatar() {
  if (!hasNativeMediaPicker()) {
    avatarInput.value?.click();
    return;
  }
  try {
    const { files, oversized } = await pickNativeMedia({ kind: 'image', multiple: false, maxBytes: MAX_AVATAR_BYTES });
    if (oversized > 0) rejectLargeAvatar();
    else if (files[0]) await uploadAvatar(files[0]);
  } catch (error) {
    console.error('[Account] Failed to pick avatar:', error);
    toast({ title: 'Could not open your photos.', variant: 'destructive' });
  }
}

async function handleAvatarChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const avatar = input.files?.[0];
  input.value = '';
  if (avatar) await uploadAvatar(avatar);
}

function rejectLargeAvatar() {
  profileError.value = 'Avatar must be 5 MiB or smaller.';
  toast({ title: 'Avatar is too large', description: profileError.value, variant: 'destructive' });
}

async function uploadAvatar(avatar: File) {
  if (!accessToken.value) return;
  if (avatar.size > MAX_AVATAR_BYTES) {
    rejectLargeAvatar();
    return;
  }
  isSaving.value = true;
  profileError.value = '';
  try {
    const profile = await socialApi.uploadCurrentUserAvatar(accessToken.value, avatar);
    const previewLoaded = await loadAvatar(profile.avatarUrl);
    window.dispatchEvent(new Event('openmeet:profile-updated'));
    if (previewLoaded) {
      toast({ title: 'Avatar updated', description: 'Your new profile picture is ready.', variant: 'success' });
    } else {
      toast({
        title: 'Avatar uploaded',
        description: 'Your photo was saved, but its preview could not be loaded.',
        variant: 'destructive',
      });
    }
  } catch (error) {
    console.error('[Account] Failed to upload avatar:', error);
    profileError.value = error instanceof Error ? error.message : t('account.profileUnavailable');
    toast({ title: 'Could not update avatar', description: profileError.value, variant: 'destructive' });
  } finally {
    isSaving.value = false;
  }
}

async function removeAvatar() {
  if (!accessToken.value || isSaving.value || !avatarUrl.value) return;
  isSaving.value = true;
  profileError.value = '';
  try {
    await socialApi.removeCurrentUserAvatar(accessToken.value);
    if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);
    avatarObjectUrl = null;
    avatarUrl.value = null;
    isAvatarPreviewOpen.value = false;
    window.dispatchEvent(new Event('openmeet:profile-updated'));
    toast({ title: 'Avatar removed', variant: 'success' });
  } catch (error) {
    console.error('[Account] Failed to remove avatar:', error);
    profileError.value = error instanceof Error ? error.message : t('account.profileUnavailable');
    toast({ title: 'Could not remove avatar', description: profileError.value, variant: 'destructive' });
  } finally {
    isSaving.value = false;
  }
}

async function resendVerificationEmail() {
  if (!accessToken.value || isSendingVerification.value) return;
  isSendingVerification.value = true;
  try {
    await authApi.resendVerificationEmail(accessToken.value);
    toast({
      title: t('account.security.resent'),
      description: t('account.security.resentDescription', { email: email.value }),
      variant: 'success',
    });
  } catch (error) {
    console.error('[Account] Failed to resend verification email:', error);
    // Verified in another tab since this page loaded: show the current state instead of an error.
    if ((error as { status?: number }).status === 409 && currentUser.value) {
      send({ type: AuthEventType.USER_UPDATED, user: { ...currentUser.value, email_verified: true } });
    }
    toast({
      title: t('account.security.actionFailed'),
      description: error instanceof Error ? error.message : undefined,
      variant: 'destructive',
    });
  } finally {
    isSendingVerification.value = false;
  }
}

// The reset link doubles as "set a password" for accounts created with Google.
async function sendPasswordLink() {
  if (!email.value || isSendingPasswordLink.value) return;
  isSendingPasswordLink.value = true;
  try {
    await authApi.forgotPassword(email.value);
    toast({
      title: t('account.security.resetSent'),
      description: t('account.security.resetSentDescription', { email: email.value }),
      variant: 'success',
    });
  } catch (error) {
    console.error('[Account] Failed to send password link:', error);
    toast({
      title: t('account.security.actionFailed'),
      description: error instanceof Error ? error.message : undefined,
      variant: 'destructive',
    });
  } finally {
    isSendingPasswordLink.value = false;
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('openmeet:profile-updated', refreshStatus);
  window.clearTimeout(nicknameCopiedTimer);
  if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);
});
</script>

<template>
  <main
    v-bind="swipeBack"
    class="marketing-font relative h-[calc(100dvh-84px)] touch-pan-y overflow-y-auto overscroll-contain bg-harbor-surface text-harbor-ink"
  >
    <div v-if="isCheckingSession" class="flex min-h-[calc(100dvh-132px)] items-center justify-center">
      <LoadingRipple class="size-8 text-harbor-icon" />
      <span class="sr-only">{{ t('common.loading') }}</span>
    </div>

    <template v-else-if="isAuthenticated">
      <!-- The header floats over the page like the chat header and Profile info, so the form blurs under it. -->
      <header class="pointer-events-none sticky top-0 z-20 px-3 pb-12 pt-3 sm:px-5">
        <span class="harbor-chat-header-fade absolute inset-0 -z-10" aria-hidden="true" data-system-bar-layer />
        <div class="mx-auto flex max-w-3xl items-center gap-3">
          <button
            type="button"
            class="harbor-round-button pointer-events-auto size-10 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
            :aria-label="t('account.backToDashboard')"
            :title="t('account.backToDashboard')"
            @click="router.push('/dashboard')"
          >
            <ArrowLeft class="size-5" />
          </button>
          <h1 class="truncate text-base font-semibold">{{ t('account.title') }}</h1>
        </div>
      </header>

      <!-- The page itself fades in (App.vue), so the content only settles into place; a second fade would flash
           the empty white page first. -->
      <motion.div
        :initial="{ y: 12 }"
        :animate="{ y: 0 }"
        :transition="{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }"
        class="mx-auto -mt-12 max-w-3xl space-y-8 px-4 pb-10 max-sm:pb-[calc(2.5rem+var(--liquid-bar-bottom)+var(--liquid-bar-height))] sm:px-6"
      >
        <section class="flex flex-col items-center gap-5 pt-2 text-center">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <button
                type="button"
                class="harbor-ghost-action relative flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-[28%] bg-harbor-avatar p-0 text-3xl font-semibold text-harbor-icon"
                aria-label="Manage profile avatar"
              >
                <img v-if="avatarUrl" :src="avatarUrl" alt="Your profile avatar" class="size-full object-cover" />
                <LoadingRipple v-else-if="isLoadingProfile" class="size-7 text-harbor-icon" />
                <span v-else>{{ initials }}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" :side-offset="10" class="min-w-48">
              <DropdownMenuItem v-if="avatarUrl" @select="isAvatarPreviewOpen = true">
                <Eye class="size-4" />View
              </DropdownMenuItem>
              <DropdownMenuSeparator v-if="avatarUrl" class="mx-1 my-2 bg-harbor-line" />
              <DropdownMenuItem :disabled="isSaving" @select="chooseAvatar">
                <Camera class="size-4" />Change avatar
              </DropdownMenuItem>
              <DropdownMenuItem v-if="avatarUrl" variant="danger" :disabled="isSaving" @select="removeAvatar">
                <Trash2 class="size-4" />Remove avatar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref="avatarInput"
            class="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            @change="handleAvatarChange"
          />
          <div class="min-w-0 max-w-full">
            <h2 class="truncate text-3xl font-semibold leading-tight tracking-[-0.03em]">
              {{ name || nickname || email }}
            </h2>
            <div class="mt-1 flex items-center justify-center gap-1 text-base text-harbor-muted">
              <span class="truncate">@{{ nickname || 'nickname' }}</span>
              <button
                v-if="nickname"
                type="button"
                data-copy-nickname
                class="harbor-ghost-action shrink-0 rounded-md p-1 text-harbor-icon"
                :aria-label="
                  isNicknameCopied ? t('nav.nicknameCopied') : t('nav.copyNickname', { nickname: `@${nickname}` })
                "
                :title="
                  isNicknameCopied ? t('nav.nicknameCopied') : t('nav.copyNickname', { nickname: `@${nickname}` })
                "
                @click="copyNickname"
              >
                <Check v-if="isNicknameCopied" class="size-4" /><Copy v-else class="size-4" />
              </button>
            </div>
          </div>
        </section>

        <section
          v-if="isEmailUnverified"
          role="alert"
          data-email-unverified
          class="flex flex-col gap-4 rounded-[1.4rem] bg-harbor-danger-soft p-4 text-harbor-danger-strong sm:flex-row sm:items-center sm:p-5"
        >
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <MailWarning class="mt-0.5 size-5 shrink-0" />
            <div class="min-w-0 space-y-1">
              <p class="font-semibold">{{ t('account.security.unverifiedTitle') }}</p>
              <p class="text-sm leading-6">{{ t('account.security.unverifiedDescription', { email }) }}</p>
            </div>
          </div>
          <button
            type="button"
            data-resend-verification
            :disabled="isSendingVerification"
            class="harbor-pill-button inline-flex shrink-0 items-center justify-center gap-2 px-5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle disabled:opacity-60"
            @click="resendVerificationEmail"
          >
            <LoadingRipple v-if="isSendingVerification" size="sm" />
            {{ isSendingVerification ? t('account.security.resending') : t('account.security.resend') }}
          </button>
        </section>

        <form class="space-y-6" @submit.prevent="handleProfileSave">
          <section class="grid gap-5 rounded-[1.4rem] bg-harbor-app p-4 sm:grid-cols-2 sm:p-5">
            <div class="space-y-2">
              <Label for="account-name" class="text-harbor-ink-soft">{{ t('account.name') }}</Label>
              <Input
                id="account-name"
                v-model="name"
                :disabled="isSaving"
                class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none"
              />
            </div>
            <div class="space-y-2">
              <Label for="account-nickname" class="text-harbor-ink-soft">{{ t('account.nickname') }}</Label>
              <Input
                id="account-nickname"
                v-model="nickname"
                :disabled="isSaving"
                class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none"
              />
            </div>
            <div class="space-y-2 sm:col-span-2">
              <div class="flex items-center justify-between gap-3">
                <Label for="account-email" class="text-harbor-ink-soft">{{ t('account.email') }}</Label>
                <span
                  v-if="currentUser"
                  data-email-verification-status
                  class="inline-flex items-center gap-1 text-xs font-semibold"
                  :class="isEmailUnverified ? 'text-harbor-danger-strong' : 'text-harbor-accent'"
                >
                  <MailWarning v-if="isEmailUnverified" class="size-3.5" /><BadgeCheck v-else class="size-3.5" />
                  {{ isEmailUnverified ? t('account.security.unverified') : t('account.security.verified') }}
                </span>
              </div>
              <Input
                id="account-email"
                v-model="email"
                type="email"
                disabled
                class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-icon shadow-none"
              />
            </div>
          </section>

          <section class="space-y-5 rounded-[1.4rem] bg-harbor-app p-4 sm:p-5">
            <!-- The status shows while the profile loads, with nothing chosen yet, so the page does not jump when it
                 arrives. The name, nickname, and email come from the session at once, so they need no loading line. -->
            <fieldset v-if="status || isLoadingProfile" class="space-y-2" data-account-status>
              <legend class="text-sm font-medium text-harbor-ink-soft">{{ t('nav.status') }}</legend>
              <div class="flex flex-wrap gap-2" role="radiogroup" :aria-label="t('nav.status')">
                <button
                  v-for="option in USER_STATUS_OPTIONS"
                  :key="option.value"
                  type="button"
                  role="radio"
                  :aria-checked="option.value === status"
                  :disabled="!status || isUpdatingStatus"
                  class="inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle disabled:opacity-60"
                  :class="
                    option.value === status
                      ? 'bg-harbor-surface text-harbor-ink shadow-harbor-soft'
                      : 'text-harbor-ink-soft [@media(hover:hover)]:hover:bg-harbor-hover'
                  "
                  @click="updateStatus(option.value)"
                >
                  <span class="size-2.5 rounded-full" :class="option.dotClass" />{{ option.label }}
                </button>
              </div>
            </fieldset>

            <div class="space-y-2">
              <Label for="account-status-message" class="text-harbor-ink-soft">{{ t('account.statusMessage') }}</Label>
              <Input
                id="account-status-message"
                v-model="statusMessage"
                :disabled="isSaving"
                :placeholder="t('account.statusMessagePlaceholder')"
                class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle"
              />
            </div>
          </section>

          <p v-if="profileError" role="status" class="text-sm text-harbor-danger-strong">{{ profileError }}</p>
          <div class="flex justify-end">
            <button
              type="submit"
              :disabled="isSaving"
              class="harbor-pill-button inline-flex items-center gap-2 px-6 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle disabled:opacity-60"
            >
              <LoadingRipple v-if="isSaving" size="sm" /><Check v-else class="size-4" />
              {{ isSaving ? t('common.loading') : t('account.save') }}
            </button>
          </div>
        </form>
        <section class="space-y-4 rounded-[1.4rem] bg-harbor-app p-4 sm:p-5" data-account-security>
          <h3 class="text-sm font-medium text-harbor-ink-soft">{{ t('account.security.title') }}</h3>
          <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-start gap-3">
              <KeyRound class="mt-0.5 size-5 shrink-0 text-harbor-icon" />
              <div class="min-w-0">
                <p class="font-semibold text-harbor-ink">{{ t('account.security.passwordTitle') }}</p>
                <p class="text-sm leading-6 text-harbor-muted">
                  {{
                    hasPassword
                      ? t('account.security.passwordDescription')
                      : t('account.security.noPasswordDescription')
                  }}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-send-password-link
              :disabled="isSendingPasswordLink || !email"
              class="harbor-pill-button inline-flex shrink-0 items-center justify-center gap-2 px-5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle disabled:opacity-60"
              @click="sendPasswordLink"
            >
              <LoadingRipple v-if="isSendingPasswordLink" size="sm" />
              {{ hasPassword ? t('account.security.sendReset') : t('account.security.setPassword') }}
            </button>
          </div>
        </section>

        <!-- Leaving the account sits apart from the profile form. -->
        <button
          type="button"
          data-account-log-out
          class="harbor-pill-button harbor-pill-button-danger inline-flex w-full items-center justify-center gap-2 px-6 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-subtle"
          @click="send({ type: AuthEventType.LOGOUT })"
        >
          <LogOut class="size-4" />{{ t('common.logOut') }}
        </button>
      </motion.div>
    </template>
    <Dialog :open="isAvatarPreviewOpen" @update:open="isAvatarPreviewOpen = $event"
      ><HarborDialogContent
        overlay-class="bg-harbor-shade/50 backdrop-blur-lg"
        hide-close
        class="w-auto max-w-[min(88dvw,42rem)] border-0 bg-transparent p-0 shadow-none"
        ><DialogTitle class="sr-only">Your profile avatar</DialogTitle
        ><img
          v-if="avatarUrl"
          :src="fullAvatarUrl ?? avatarUrl"
          alt="Your profile avatar"
          class="max-h-[78dvh] max-w-[min(88dvw,42rem)] rounded-[2rem] object-contain shadow-[0_24px_70px_rgba(16,47,53,0.35)]"
        />
      </HarborDialogContent>
    </Dialog>
  </main>
</template>
