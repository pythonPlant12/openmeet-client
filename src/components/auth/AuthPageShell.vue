<script setup lang="ts">
import { ArrowLeftAnimated } from '@respeak/lucide-motion-vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';

import AuthVisual from '@/components/auth/AuthVisual.vue';
import SplitText from '@/components/marketing/SplitText.vue';
import { useAuth } from '@/composables/useAuth';

// The split layout of the login and register pages, for the smaller auth pages: password reset and email
// verification.
defineProps<{
  visualTitle: string;
  visualDescription: string;
  eyebrow: string;
  title: string;
  description?: string;
}>();

const { t } = useI18n();
// Emailed links can open in a signed-in tab, where "back to log in" would be the wrong way back.
const { isAuthenticated } = useAuth();
</script>

<template>
  <div class="marketing-font min-h-svh bg-harbor-app text-harbor-ink lg:grid lg:grid-cols-2">
    <AuthVisual :title="visualTitle" :description="visualDescription" />

    <section class="flex min-h-svh items-center justify-center px-5 pb-12 pt-[132px] sm:px-10 lg:px-12 xl:px-20">
      <div class="w-full max-w-md">
        <div class="mb-10">
          <RouterLink
            :to="isAuthenticated ? '/dashboard' : '/login'"
            class="inline-flex items-center gap-2 rounded-full py-2 text-sm font-semibold text-harbor-ink-soft underline-offset-4 hover:text-harbor-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
          >
            <ArrowLeftAnimated :size="16" animate-on-hover animate-on-tap trigger-target="parent" />
            {{ isAuthenticated ? t('account.backToDashboard') : t('auth.forgot.backToLogin') }}
          </RouterLink>
        </div>

        <SplitText as="p" :text="eyebrow" class="text-sm font-semibold text-harbor-accent" />
        <SplitText
          as="h1"
          :text="title"
          :delay="80"
          class="mt-3 text-4xl font-semibold tracking-[-0.045em] sm:text-5xl"
        />
        <p v-if="description" class="mt-4 text-base leading-7 text-harbor-muted">{{ description }}</p>

        <div class="mt-9">
          <slot />
        </div>
      </div>
    </section>
  </div>
</template>
