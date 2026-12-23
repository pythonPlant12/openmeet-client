<script setup lang="ts">
import { AlertCircle, CircleCheck } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute } from 'vue-router';

import AuthPageShell from '@/components/auth/AuthPageShell.vue';
import { Button } from '@/components/ui/button';
import { LoadingRipple } from '@/components/ui/loading';
import { useAuth } from '@/composables/useAuth';
import { authApi } from '@/services/auth-api';
import { AuthEventType } from '@/xstate/machines/auth/types';

type VerifyState = 'verifying' | 'verified' | 'failed' | 'missingToken';

const route = useRoute();
const { t } = useI18n();
const { accessToken, currentUser, isAuthenticated, send } = useAuth();

const token = typeof route.query.token === 'string' ? route.query.token : '';
const state = ref<VerifyState>(token ? 'verifying' : 'missingToken');

onMounted(async () => {
  if (!token) return;
  try {
    await authApi.verifyEmail(token);
    state.value = 'verified';
    // The link can open in a tab that is signed in; update its user so the profile warning goes away.
    if (currentUser.value && accessToken.value) {
      send({ type: AuthEventType.USER_UPDATED, user: { ...currentUser.value, email_verified: true } });
    }
  } catch (error) {
    console.error('[VerifyEmailPage] Failed to verify email:', error);
    state.value = 'failed';
  }
});
</script>

<template>
  <AuthPageShell
    :visual-title="t('auth.verify.visualTitle')"
    :visual-description="t('auth.verify.visualDescription')"
    :eyebrow="t('auth.verify.eyebrow')"
    :title="
      state === 'verified'
        ? t('auth.verify.successTitle')
        : state === 'verifying'
          ? t('auth.verify.verifying')
          : t('auth.verify.failureTitle')
    "
  >
    <div class="space-y-6" :data-verify-state="state">
      <div v-if="state === 'verifying'" class="flex justify-center py-4" role="status">
        <LoadingRipple class="text-harbor-accent" />
        <span class="sr-only">{{ t('auth.verify.verifying') }}</span>
      </div>

      <div
        v-else-if="state === 'verified'"
        role="status"
        class="flex items-start gap-3 rounded-xl bg-harbor-accent-soft p-4 text-sm leading-6 text-harbor-ink-soft"
      >
        <CircleCheck class="mt-0.5 size-5 shrink-0 text-harbor-accent" />
        {{ t('auth.verify.success') }}
      </div>

      <div
        v-else
        role="alert"
        class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0" />
        {{ state === 'missingToken' ? t('auth.verify.missingToken') : t('auth.verify.failure') }}
      </div>

      <template v-if="state !== 'verifying'">
        <Button v-if="isAuthenticated" as-child variant="pill" class="h-12 w-full text-base">
          <RouterLink :to="state === 'verified' ? '/dashboard' : '/account/me'">
            {{ state === 'verified' ? t('auth.verify.goToDashboard') : t('auth.verify.goToProfile') }}
          </RouterLink>
        </Button>
        <Button v-else as-child variant="pill" class="h-12 w-full text-base">
          <RouterLink to="/login">{{ t('common.logIn') }}</RouterLink>
        </Button>
      </template>
    </div>
  </AuthPageShell>
</template>
