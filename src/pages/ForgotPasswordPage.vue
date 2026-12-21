<script setup lang="ts">
import { ArrowRightAnimated } from '@respeak/lucide-motion-vue';
import { AlertCircle, MailCheck } from 'lucide-vue-next';
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';

import AuthPageShell from '@/components/auth/AuthPageShell.vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingRipple } from '@/components/ui/loading';
import { useBranding } from '@/config/branding.config';
import { authApi } from '@/services/auth-api';

const branding = useBranding();
const { t } = useI18n();

const email = ref('');
const sentTo = ref<string | null>(null);
const isSending = ref(false);
const errorMessage = ref('');

async function handleSubmit() {
  if (isSending.value) return;
  isSending.value = true;
  errorMessage.value = '';
  try {
    await authApi.forgotPassword(email.value.trim());
    sentTo.value = email.value.trim();
  } catch (error) {
    console.error('[ForgotPasswordPage] Failed to request a reset link:', error);
    errorMessage.value = error instanceof Error ? error.message : t('errors.generic');
  } finally {
    isSending.value = false;
  }
}

function useAnotherEmail() {
  sentTo.value = null;
  email.value = '';
}
</script>

<template>
  <AuthPageShell
    :visual-title="t('auth.forgot.visualTitle')"
    :visual-description="t('auth.forgot.visualDescription')"
    :eyebrow="t('auth.forgot.eyebrow')"
    :title="sentTo ? t('auth.forgot.sentTitle') : t('auth.forgot.title')"
    :description="sentTo ? undefined : t('auth.forgot.description', { appName: branding.appName })"
  >
    <div v-if="sentTo" class="space-y-6" data-reset-link-sent>
      <div
        class="flex items-start gap-3 rounded-xl bg-harbor-accent-soft p-4 text-sm leading-6 text-harbor-ink-soft"
        role="status"
      >
        <MailCheck class="mt-0.5 size-5 shrink-0 text-harbor-accent" />
        {{ t('auth.forgot.sent', { email: sentTo }) }}
      </div>
      <Button
        type="button"
        variant="outline"
        class="harbor-soft-action h-11 w-full rounded-full border-transparent bg-harbor-accent-soft text-harbor-ink-soft"
        @click="useAnotherEmail"
      >
        {{ t('auth.forgot.useAnotherEmail') }}
      </Button>
    </div>

    <form v-else class="space-y-5" @submit.prevent="handleSubmit">
      <div class="space-y-2">
        <Label for="forgot-email" class="text-harbor-ink-soft">{{ t('auth.email') }}</Label>
        <Input
          id="forgot-email"
          v-model="email"
          type="email"
          autocomplete="email"
          :placeholder="t('auth.emailPlaceholder')"
          required
          autofocus
          :disabled="isSending"
          class="h-12 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
        />
      </div>

      <div
        v-if="errorMessage"
        role="alert"
        class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0" />
        {{ errorMessage }}
      </div>

      <Button type="submit" variant="pill" class="h-12 w-full text-base" :disabled="isSending">
        <LoadingRipple v-if="isSending" size="sm" />
        {{ isSending ? t('auth.forgot.submitting') : t('auth.forgot.submit') }}
        <ArrowRightAnimated v-if="!isSending" :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
      </Button>
    </form>
  </AuthPageShell>
</template>
