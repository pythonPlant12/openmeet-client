<script setup lang="ts">
import { Check, CircleUserRound, Copy, LogOut, SunMoon } from 'lucide-vue-next';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import AppearanceIcon from '@/components/layout/AppearanceIcon.vue';
import { Avatar } from '@/components/ui/avatar';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { LoadingRipple } from '@/components/ui/loading';
import { APP_APPEARANCES, useAppearance } from '@/composables/useAppearance';
import { useAuth } from '@/composables/useAuth';
import { USER_STATUS_OPTIONS, userStatusOption } from '@/config/user-status.config';
import type { UserStatus } from '@/services/social-api';
import { AuthEventType } from '@/xstate/machines/auth/types';

// The signed-in user's account menu, shared by the navbar avatar and the dashboard account card. The navbar
// turns off the workspace links and the profile link and fills the `actions` slot with its own Settings item, so its
// menu matches the mobile account sheet.
const props = withDefaults(
  defineProps<{
    nickname: string | null;
    avatarUrl?: string | null;
    ownStatus: UserStatus | null;
    isNicknameCopied: boolean;
    side?: 'top' | 'right' | 'bottom' | 'left';
    align?: 'start' | 'center' | 'end';
    workspaceLinks?: boolean;
    /** Whether the name row opens the account page; without it the row only shows the name and the copy button. */
    profileLink?: boolean;
  }>(),
  { side: 'bottom', align: 'end', workspaceLinks: true, profileLink: true },
);
const emit = defineEmits<{
  (event: 'copy-nickname'): void;
  (event: 'set-status', status: UserStatus): void;
}>();

const { t } = useI18n();
const router = useRouter();
const { currentUser, isAuthenticating, isRegistering, isCheckingSession, state, send } = useAuth();
const { appAppearance, setAppAppearance } = useAppearance();
// The menu leads with the person's name, above their @nickname.
const accountName = computed(() => currentUser.value?.name?.trim() || t('nav.accountInformation'));
const ownStatusOption = computed(() => userStatusOption(props.ownStatus));
const isLoggingOut = computed(() => state.value.value === 'loggingOut');
const isAuthBusy = computed(
  () => isAuthenticating.value || isRegistering.value || isCheckingSession.value || isLoggingOut.value,
);
</script>

<template>
  <DropdownMenuContent :side="side" :align="align" :side-offset="12" class="marketing-font min-w-52">
    <component
      :is="profileLink ? DropdownMenuItem : 'div'"
      data-account-profile
      :class="profileLink ? undefined : 'harbor-menu-item flex cursor-default items-center'"
      v-on="profileLink ? { select: () => router.push('/account/me') } : {}"
    >
      <span class="min-w-0 flex-1">
        <span class="block truncate font-semibold">{{ accountName }}</span>
        <button
          v-if="nickname"
          type="button"
          tabindex="-1"
          data-copy-nickname
          class="mt-0.5 inline-flex max-w-full items-center gap-1 rounded-md text-xs font-medium text-harbor-ink-soft hover:text-harbor-ink"
          :aria-label="isNicknameCopied ? t('nav.nicknameCopied') : t('nav.copyNickname', { nickname: `@${nickname}` })"
          :title="isNicknameCopied ? t('nav.nicknameCopied') : undefined"
          @click.stop="emit('copy-nickname')"
        >
          <span class="truncate">@{{ nickname }}</span>
          <Check v-if="isNicknameCopied" class="size-3 shrink-0" />
          <Copy v-else class="size-3 shrink-0" />
        </button>
      </span>
      <Avatar :src="avatarUrl" size="sm" class="ml-3" data-account-avatar><CircleUserRound /></Avatar>
    </component>
    <template v-if="workspaceLinks">
      <DropdownMenuItem @select="router.push('/dashboard')">
        {{ t('common.dashboard') }}
      </DropdownMenuItem>
      <DropdownMenuItem @select="router.push({ path: '/dashboard', query: { panel: 'friends' } })">
        {{ t('nav.friends') }}
      </DropdownMenuItem>
    </template>
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-status-submenu>
        <span class="size-2.5 shrink-0 rounded-full" :class="ownStatusOption.dotClass" />
        <span class="flex-1">{{ t('nav.status') }}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent class="marketing-font min-w-56">
        <DropdownMenuItem
          v-for="option in USER_STATUS_OPTIONS"
          :key="option.value"
          :data-status-option="option.value"
          @select="emit('set-status', option.value)"
        >
          <span class="size-2.5 shrink-0 rounded-full" :class="option.dotClass" />
          <span class="min-w-0 flex-1">{{ option.label }}</span>
          <Check v-if="option.value === ownStatus" class="size-4 text-harbor-icon" />
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-appearance-submenu>
        <SunMoon class="size-4 text-harbor-icon" />
        <span class="flex-1">{{ t('appearance.title') }}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent class="marketing-font min-w-44">
        <DropdownMenuItem
          v-for="appearance in APP_APPEARANCES"
          :key="appearance"
          role="menuitemradio"
          :aria-checked="appearance === appAppearance"
          :data-appearance-option="appearance"
          @select="setAppAppearance(appearance)"
        >
          <AppearanceIcon :appearance="appearance" class="size-4 text-harbor-icon" />
          <span class="min-w-0 flex-1">{{ t(`appearance.${appearance}`) }}</span>
          <Check v-if="appearance === appAppearance" class="size-4 text-harbor-icon" />
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <slot name="actions">
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="isAuthBusy" @select="send({ type: AuthEventType.LOGOUT })">
        <LoadingRipple v-if="isLoggingOut" size="sm" />
        <LogOut v-else class="size-4" />
        {{ t('common.logOut') }}
      </DropdownMenuItem>
    </slot>
  </DropdownMenuContent>
</template>
