<script setup lang="ts">
import { ArrowRightAnimated, EyeAnimated, EyeOffAnimated } from '@respeak/lucide-motion-vue';
import { AlertCircle } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute, useRouter } from 'vue-router';

import AuthPageShell from '@/components/auth/AuthPageShell.vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingRipple } from '@/components/ui/loading';
import { toast } from '@/components/ui/toast/store';
import { useAuth } from '@/composables/useAuth';
import { authApi } from '@/services/auth-api';
import { AuthEventType } from '@/xstate/machines/auth/types';

const MIN_PASSWORD_CHARS = 6;
const MAX_PASSWORD_CHARS = 128;

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { isAuthenticated, send } = useAuth();

const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : ''));
const password = ref('');
const confirmPassword = ref('');
const isPasswordVisible = ref(false);
const isSaving = ref(false);
const errorMessage = ref('');
const isLinkInvalid = ref(false);

async function handleSubmit() {
  if (isSaving.value) return;
  errorMessage.value = '';
  const length = [...password.value].length;
  if (length < MIN_PASSWORD_CHARS || length > MAX_PASSWORD_CHARS) {
    errorMessage.value = t('auth.reset.passwordLength');
    return;
  }
  if (password.value !== confirmPassword.value) {
    errorMessage.value = t('auth.reset.passwordMismatch');
    return;
  }

  isSaving.value = true;
  try {
    await authApi.resetPassword(token.value, password.value);
    toast({ title: t('auth.reset.success'), description: t('auth.reset.successDescription'), variant: 'success' });
    // The server ended every session, this one included; logging out clears it and opens the login page.
    if (isAuthenticated.value) send({ type: AuthEventType.LOGOUT });
    else await router.push('/login');
  } catch (error) {
    console.error('[ResetPasswordPage] Failed to reset password:', error);
    isLinkInvalid.value = (error as { status?: number }).status === 400;
    errorMessage.value = error instanceof Error ? error.message : t('errors.generic');
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <AuthPageShell
    :visual-title="t('auth.reset.visualTitle')"
    :visual-description="t('auth.reset.visualDescription')"
    :eyebrow="t('auth.reset.eyebrow')"
    :title="t('auth.reset.title')"
    :description="token ? t('auth.reset.description') : undefined"
  >
    <div v-if="!token" class="space-y-6">
      <div
        role="alert"
        class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0" />
        {{ t('auth.reset.missingToken') }}
      </div>
      <Button as-child variant="pill" class="h-12 w-full text-base">
        <RouterLink to="/forgot-password">{{ t('auth.reset.requestNewLink') }}</RouterLink>
      </Button>
    </div>

    <form v-else class="space-y-5" @submit.prevent="handleSubmit">
      <div class="space-y-2">
        <Label for="reset-password" class="text-harbor-ink-soft">{{ t('auth.reset.password') }}</Label>
        <div class="relative">
          <Input
            id="reset-password"
            v-model="password"
            :type="isPasswordVisible ? 'text' : 'password'"
            autocomplete="new-password"
            :placeholder="t('auth.reset.passwordPlaceholder')"
            required
            autofocus
            :disabled="isSaving"
            class="h-12 rounded-xl border-harbor-line bg-harbor-surface px-4 pr-12 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
          />
          <button
            type="button"
            class="harbor-ghost-action absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-harbor-ink-soft"
            :aria-label="isPasswordVisible ? 'Hide password' : 'Show password'"
            :disabled="isSaving"
            @click="isPasswordVisible = !isPasswordVisible"
          >
            <EyeOffAnimated
              v-if="isPasswordVisible"
              :size="16"
              animate-on-hover
              animate-on-tap
              trigger-target="parent"
            />
            <EyeAnimated v-else :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
          </button>
        </div>
      </div>

      <div class="space-y-2">
        <Label for="reset-confirm-password" class="text-harbor-ink-soft">{{ t('auth.reset.confirmPassword') }}</Label>
        <Input
          id="reset-confirm-password"
          v-model="confirmPassword"
          :type="isPasswordVisible ? 'text' : 'password'"
          autocomplete="new-password"
          :placeholder="t('auth.reset.confirmPasswordPlaceholder')"
          required
          :disabled="isSaving"
          class="h-12 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
        />
      </div>

      <div
        v-if="errorMessage"
        role="alert"
        class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0" />
        <span>
          {{ errorMessage }}
          <RouterLink
            v-if="isLinkInvalid"
            to="/forgot-password"
            class="ml-1 font-semibold underline underline-offset-4"
            >{{ t('auth.reset.requestNewLink') }}</RouterLink
          >
        </span>
      </div>

      <Button type="submit" variant="pill" class="h-12 w-full text-base" :disabled="isSaving">
        <LoadingRipple v-if="isSaving" size="sm" />
        {{ isSaving ? t('auth.reset.submitting') : t('auth.reset.submit') }}
        <ArrowRightAnimated v-if="!isSaving" :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
      </Button>
    </form>
  </AuthPageShell>
</template>
