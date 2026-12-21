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
const { isRegistering, isAuthenticating, isCheckingSession, hasRegisterError, hasLoginError, errorMessage, send } =
  useAuth();

const name = ref('');
const nickname = ref('');
const email = ref('');
const password = ref('');
const confirmPassword = ref('');
const isPasswordVisible = ref(false);
const isConfirmPasswordVisible = ref(false);
const passwordMismatch = ref(false);
const emailInput = ref<{ focus: () => void } | null>(null);

watch(
  isCheckingSession,
  (checkingSession) => {
    if (!checkingSession) nextTick(() => emailInput.value?.focus());
  },
  { immediate: true },
);

const handleRegister = () => {
  if (password.value !== confirmPassword.value) {
    passwordMismatch.value = true;
    return;
  }
  passwordMismatch.value = false;

  send({
    type: AuthEventType.REGISTER,
    email: email.value,
    name: name.value,
    nickname: nickname.value,
    password: password.value,
  });
};

const handleRegisterKeydown = (event: KeyboardEvent) => {
  if (event.key !== 'Enter' || isRegistering.value) return;
  const form = event.currentTarget as HTMLFormElement;
  if (!form.reportValidity()) return;
  event.preventDefault();
  handleRegister();
};

const handleRetry = () => {
  send({ type: AuthEventType.RETRY });
};

// Google sign-up lands in the login flow, so its errors show here as login errors.
const handleGoogleCredential = (credential: string) => {
  send({ type: AuthEventType.GOOGLE_LOGIN, credential });
};

const goToLogin = () => {
  if (hasRegisterError.value || hasLoginError.value) send({ type: AuthEventType.RETRY });
  router.push('/login');
};
</script>

<template>
  <div class="marketing-font min-h-svh bg-harbor-app text-harbor-ink lg:grid lg:grid-cols-2">
    <AuthVisual :title="t('auth.register.visualTitle')" :description="t('auth.register.visualDescription')" />

    <section class="flex min-h-svh items-center justify-center px-5 pb-10 pt-[124px] sm:px-10 lg:px-12 xl:px-20">
      <div v-if="isCheckingSession" class="flex flex-col items-center gap-4 text-harbor-muted">
        <LoadingRipple class="text-harbor-accent" />
        <p class="text-sm">{{ t('auth.checkingSession') }}</p>
      </div>

      <div v-else class="w-full max-w-md">
        <div class="mb-7 flex items-center justify-between gap-4">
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
            :disabled="isRegistering"
            @click="createMeeting"
          >
            <Video class="size-4" />
            {{ t('auth.meetNow') }}
          </button>
        </div>

        <SplitText
          as="p"
          :text="t('auth.register.eyebrow', { appName: branding.appName })"
          class="text-sm font-semibold text-harbor-accent"
        />
        <SplitText
          as="h1"
          :text="t('auth.register.title')"
          :delay="80"
          class="mt-2 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl"
        />
        <SplitText
          as="p"
          :text="t('auth.register.description')"
          :delay="140"
          class="mt-3 text-base leading-7 text-harbor-muted"
        />

        <form class="mt-7 space-y-4" @submit.prevent="handleRegister" @keydown="handleRegisterKeydown">
          <div class="space-y-2">
            <Label for="name" class="text-harbor-ink-soft">{{ t('auth.register.name') }}</Label>
            <Input
              id="name"
              v-model="name"
              type="text"
              autocomplete="name"
              :placeholder="t('auth.register.namePlaceholder')"
              required
              :disabled="isRegistering"
              class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
            />
          </div>

          <div class="space-y-2">
            <Label for="nickname" class="text-harbor-ink-soft">{{ t('auth.register.nickname') }}</Label>
            <Input
              id="nickname"
              v-model="nickname"
              type="text"
              autocomplete="nickname"
              :placeholder="t('auth.register.nicknamePlaceholder')"
              required
              minlength="3"
              maxlength="50"
              pattern="[A-Za-z0-9_]+"
              :disabled="isRegistering"
              class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
            />
          </div>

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
              :disabled="isRegistering"
              class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
            />
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div class="space-y-2">
              <Label for="password" class="text-harbor-ink-soft">{{ t('auth.password') }}</Label>
              <div class="relative">
                <Input
                  id="password"
                  v-model="password"
                  :type="isPasswordVisible ? 'text' : 'password'"
                  autocomplete="new-password"
                  :placeholder="t('auth.register.passwordPlaceholder')"
                  required
                  minlength="6"
                  :disabled="isRegistering"
                  class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 pr-12 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
                />
                <button
                  type="button"
                  class="harbor-ghost-action absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-harbor-ink-soft"
                  :aria-label="isPasswordVisible ? 'Hide password' : 'Show password'"
                  :disabled="isRegistering"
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
              <Label for="confirmPassword" class="text-harbor-ink-soft">{{ t('auth.register.confirmPassword') }}</Label>
              <div class="relative">
                <Input
                  id="confirmPassword"
                  v-model="confirmPassword"
                  :type="isConfirmPasswordVisible ? 'text' : 'password'"
                  autocomplete="new-password"
                  :placeholder="t('auth.register.confirmPasswordPlaceholder')"
                  required
                  :disabled="isRegistering"
                  class="h-11 rounded-xl border-harbor-line bg-harbor-surface px-4 pr-12 text-harbor-ink shadow-none placeholder:text-harbor-subtle focus-visible:ring-harbor-accent"
                />
                <button
                  type="button"
                  class="harbor-ghost-action absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-harbor-ink-soft"
                  :aria-label="isConfirmPasswordVisible ? 'Hide password' : 'Show password'"
                  :disabled="isRegistering"
                  @click="isConfirmPasswordVisible = !isConfirmPasswordVisible"
                >
                  <EyeOffAnimated
                    v-if="isConfirmPasswordVisible"
                    :size="16"
                    animate-on-hover
                    animate-on-tap
                    trigger-target="parent"
                  />
                  <EyeAnimated v-else :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
                </button>
              </div>
            </div>
          </div>

          <div
            v-if="passwordMismatch || hasRegisterError || hasLoginError"
            role="alert"
            class="flex items-start gap-2.5 rounded-xl bg-harbor-danger-soft p-3.5 text-sm text-harbor-danger-strong"
          >
            <AlertCircle class="mt-0.5 size-4 shrink-0" />
            {{ passwordMismatch ? t('auth.register.passwordMismatch') : errorMessage }}
          </div>

          <Button type="submit" variant="pill" class="h-12 w-full text-base" :disabled="isRegistering">
            <LoadingRipple v-if="isRegistering" size="sm" />
            {{ isRegistering ? t('auth.register.submitting') : t('auth.register.title') }}
            <ArrowRightAnimated
              v-if="!isRegistering"
              :size="16"
              animate-on-hover
              animate-on-tap
              trigger-target="parent"
            />
          </Button>

          <Button
            v-if="hasRegisterError"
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
          text="signup_with"
          :disabled="isRegistering || isAuthenticating"
          @credential="handleGoogleCredential"
        />

        <div
          class="mt-6 flex flex-col gap-3 border-t border-harbor-line pt-6 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p class="text-harbor-muted">
            <span class="mr-2">{{ t('auth.register.alreadyRegistered') }}</span>
            <button
              type="button"
              class="font-semibold text-harbor-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="isRegistering"
              @click="goToLogin"
            >
              {{ t('common.logIn') }}
            </button>
          </p>
          <button
            type="button"
            :disabled="isRegistering"
            class="inline-flex items-center gap-1.5 font-semibold text-harbor-ink-soft underline-offset-4 hover:text-harbor-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent disabled:cursor-not-allowed disabled:opacity-50"
            @click="createMeeting"
          >
            {{ t('auth.register.skip') }}
            <ArrowRightAnimated :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
