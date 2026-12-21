<script setup lang="ts">
import { ArrowLeftAnimated, ArrowRightAnimated, EyeAnimated, EyeOffAnimated } from '@respeak/lucide-motion-vue';
import { AlertCircle, Video } from 'lucide-vue-next';
import { nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRouter } from 'vue-router';

import AuthVisual from '@/components/auth/AuthVisual.vue';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton.vue';
import SplitText from '@/components/marketing/SplitText.vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingRipple } from '@/components/ui/loading';
import { useAuth } from '@/composables/useAuth';
import { useMeetingNavigation } from '@/composables/useMeetingNavigation';
import { useBranding } from '@/config/branding.config';
import { AuthEventType } from '@/xstate/machines/auth/types';

const branding = useBranding();
const router = useRouter();
const { t } = useI18n();
const { createMeeting } = useMeetingNavigation();
const { isAuthenticating, isCheckingSession, hasLoginError, errorMessage, send } = useAuth();

const email = ref('');
const password = ref('');
const isPasswordVisible = ref(false);
const emailInput = ref<{ focus: () => void } | null>(null);

watch(
  isCheckingSession,
  (checkingSession) => {
    if (!checkingSession) nextTick(() => emailInput.value?.focus());
  },
  { immediate: true },
);

const handleLogin = () => {
  send({
    type: AuthEventType.LOGIN,
    email: email.value,
    password: password.value,
  });
};

const handleLoginKeydown = (event: KeyboardEvent) => {
  if (event.key !== 'Enter' || isAuthenticating.value) return;
  const form = event.currentTarget as HTMLFormElement;
  if (!form.reportValidity()) return;
  event.preventDefault();
  handleLogin();
};

const handleRetry = () => {
  send({ type: AuthEventType.RETRY });
};

const handleGoogleCredential = (credential: string) => {
  send({ type: AuthEventType.GOOGLE_LOGIN, credential });
};

const goToRegister = () => {
  if (hasLoginError.value) send({ type: AuthEventType.RETRY });
  router.push('/register');
};
</script>

<template>
  <div class="marketing-font min-h-svh bg-harbor-app text-harbor-ink lg:grid lg:grid-cols-2">
    <AuthVisual :title="t('auth.login.visualTitle')" :description="t('auth.login.visualDescription')" />

    <section class="flex min-h-svh items-center justify-center px-5 pb-12 pt-[132px] sm:px-10 lg:px-12 xl:px-20">
      <div v-if="isCheckingSession" class="flex flex-col items-center gap-4 text-harbor-muted">
        <LoadingRipple class="text-harbor-accent" />
        <p class="text-sm">{{ t('auth.checkingSession') }}</p>
      </div>

      <div v-else class="w-full max-w-md">
        <div class="mb-10 flex items-center justify-between gap-4">
          <RouterLink
            to="/"
            class="inline-flex items-center gap-2 rounded-full py-2 text-sm font-semibold text-harbor-ink-soft underline-offset-4 hover:text-harbor-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
          >
            <ArrowLeftAnimated :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
            {{ t('common.backToHome') }}
          </RouterLink>
          <button
            type="button"
            class="inline-flex items-center gap-2 rounded-full bg-harbor-accent-soft px-3 py-2 text-sm font-semibold text-harbor-accent transition-colors hover:bg-harbor-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent lg:hidden"
            :disabled="isAuthenticating"
            @click="createMeeting"
          >
            <Video class="size-4" />
            {{ t('auth.meetNow') }}
          </button>
        </div>

        <SplitText as="p" :text="t('auth.login.eyebrow')" class="text-sm font-semibold text-harbor-accent" />
        <SplitText
          as="h1"
          :text="t('auth.login.title', { appName: branding.appName })"
          :delay="80"
          class="mt-3 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl"
        />
        <SplitText
          as="p"
          :text="t('auth.login.description')"
          :delay="140"
          class="mt-4 text-base leading-7 text-harbor-muted"
        />

        <form class="mt-9 space-y-5" @submit.prevent="handleLogin" @keydown="handleLoginKeydown">
          <div class="space-y-2">
            <Label for="email" class="text-harbor-ink-soft">{{ t('auth.email') }}</Label>
            <Input
              ref="emailInput"
              id="email"
              v-model="email"
              type="email"
              autocomplete="email"
              :placeholder="t('auth.emailPlaceholder')"
              required
              :disabled="isAuthenticating"
              class="h-12 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
            />
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between gap-4">
              <Label for="password" class="text-harbor-ink-soft">{{ t('auth.password') }}</Label>
              <RouterLink
                to="/forgot-password"
                class="rounded text-sm font-semibold text-harbor-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
                data-forgot-password
              >
                {{ t('auth.login.forgotPassword') }}
              </RouterLink>
            </div>
            <div class="relative">
              <Input
                id="password"
                v-model="password"
                :type="isPasswordVisible ? 'text' : 'password'"
                autocomplete="current-password"
                :placeholder="t('auth.login.passwordPlaceholder')"
                required
                :disabled="isAuthenticating"
                class="h-12 rounded-xl border-harbor-line bg-harbor-surface px-4 pr-12 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
              />
              <button
                type="button"
                class="harbor-ghost-action absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-harbor-ink-soft"
                :aria-label="isPasswordVisible ? 'Hide password' : 'Show password'"
                :disabled="isAuthenticating"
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

          <div
            v-if="hasLoginError"
            role="alert"
            class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
          >
            <AlertCircle class="mt-0.5 size-4 shrink-0" />
            {{ errorMessage }}
          </div>

          <Button type="submit" variant="pill" class="h-12 w-full text-base" :disabled="isAuthenticating">
            <LoadingRipple v-if="isAuthenticating" size="sm" />
            {{ isAuthenticating ? t('auth.login.submitting') : t('common.logIn') }}
            <ArrowRightAnimated
              v-if="!isAuthenticating"
              :size="16"
              animate-on-hover
              animate-on-tap
              trigger-target="parent"
            />
          </Button>

          <Button
            v-if="hasLoginError"
            type="button"
            variant="outline"
            class="harbor-soft-action h-11 w-full rounded-full border-transparent bg-harbor-accent-soft text-harbor-ink-soft"
            @click="handleRetry"
          >
            {{ t('common.retry') }}
          </Button>
        </form>

        <GoogleSignInButton
          class="mt-6"
          text="signin_with"
          :disabled="isAuthenticating"
          @credential="handleGoogleCredential"
        />

        <p class="mt-8 text-sm text-harbor-muted">
          <span class="mr-2">{{ t('auth.login.newUser', { appName: branding.appName }) }}</span>
          <button
            type="button"
            class="font-semibold text-harbor-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isAuthenticating"
            @click="goToRegister"
          >
            {{ t('auth.login.createAccount') }}
          </button>
        </p>

        <div class="mt-9 border-t border-harbor-line pt-7">
          <button
            type="button"
            :disabled="isAuthenticating"
            class="inline-flex items-center gap-2 text-sm font-semibold text-harbor-ink-soft underline-offset-4 hover:text-harbor-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent disabled:cursor-not-allowed disabled:opacity-50"
            @click="createMeeting"
          >
            {{ t('auth.login.guestMeeting') }}
            <ArrowRightAnimated :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
