<script setup lang="ts">
import { ArrowUpRight, Github } from 'lucide-vue-next';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';

import logoUrl from '@/assets/logo.svg';
import SplitText from '@/components/marketing/SplitText.vue';
import { useTheme } from '@/composables/useTheme';

const { theme } = useTheme();
const { t } = useI18n();

const footerLinks = [
  { path: '/technologies', key: 'nav.technologies.title' },
  { path: '/idea', key: 'nav.idea.title' },
  { path: '/freedom', key: 'nav.freedom.title' },
];
</script>

<template>
  <footer class="marketing-font border-t border-harbor-line bg-harbor-surface px-5 text-harbor-ink sm:px-8">
    <div class="mx-auto grid max-w-7xl gap-10 py-12 md:grid-cols-[1.4fr_0.8fr_0.8fr] md:py-14">
      <div class="max-w-md">
        <div class="flex items-center gap-2.5">
          <img :src="logoUrl" alt="" class="size-9 shrink-0" aria-hidden="true" />
          <SplitText as="span" :text="theme.branding.companyName" class="text-lg font-semibold" />
        </div>
        <SplitText
          as="p"
          :text="t('footer.description')"
          :delay="80"
          class="mt-5 text-base leading-7 text-harbor-muted"
        />
        <SplitText
          as="p"
          :text="t('footer.builtIn')"
          :delay="140"
          class="mt-3 text-sm font-semibold text-harbor-accent"
        />
      </div>

      <div>
        <SplitText
          as="p"
          :text="t('footer.explore')"
          class="text-xs font-semibold uppercase tracking-[0.16em] text-harbor-accent"
        />
        <nav class="mt-4 flex flex-col items-start gap-3">
          <RouterLink
            v-for="link in footerLinks"
            :key="link.path"
            :to="link.path"
            class="font-semibold text-harbor-ink-soft underline-offset-4 transition-colors hover:text-harbor-accent hover:underline"
          >
            {{ t(link.key) }}
          </RouterLink>
        </nav>
      </div>

      <div>
        <SplitText
          as="p"
          :text="t('nav.openSource')"
          class="text-xs font-semibold uppercase tracking-[0.16em] text-harbor-accent"
        />
        <a
          href="https://github.com/pythonPlant12/openmeet"
          target="_blank"
          rel="noreferrer"
          class="mt-4 inline-flex items-center gap-3 rounded-2xl border border-harbor-line bg-harbor-app px-4 py-3 font-semibold text-harbor-ink-soft transition-all hover:border-harbor-accent/40 hover:text-harbor-accent hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-harbor-accent"
          :aria-label="t('footer.githubLabel')"
        >
          <Github class="size-5" />
          {{ t('footer.github') }}
          <ArrowUpRight class="size-4 text-harbor-subtle" />
        </a>
      </div>
    </div>

    <div class="mx-auto flex max-w-7xl items-center justify-between gap-4 border-t border-harbor-line py-5">
      <SplitText as="p" :text="t('footer.tagline')" class="text-sm text-harbor-muted" />
      <span class="size-2 rounded-full bg-harbor-success" aria-hidden="true" />
    </div>
  </footer>
</template>
