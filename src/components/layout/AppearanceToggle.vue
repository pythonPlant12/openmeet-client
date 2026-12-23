<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { AnimatePresence, motion } from 'motion-v';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import AppearanceIcon from '@/components/layout/AppearanceIcon.vue';
import { APP_APPEARANCES, useAppearance } from '@/composables/useAppearance';

// One button that steps through System, Light, and Dark. The old icon turns away while the new one turns in.
const { t } = useI18n();
const { appAppearance, setAppAppearance } = useAppearance();
const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

const next = computed(
  () => APP_APPEARANCES[(APP_APPEARANCES.indexOf(appAppearance.value) + 1) % APP_APPEARANCES.length]!,
);
const label = computed(() =>
  t('appearance.switch', {
    current: t(`appearance.${appAppearance.value}`),
    next: t(`appearance.${next.value}`),
  }),
);
</script>

<template>
  <button
    type="button"
    data-appearance-toggle
    :data-appearance="appAppearance"
    :aria-label="label"
    :title="label"
    @click="setAppAppearance(next)"
  >
    <span class="relative inline-flex size-5 overflow-hidden" aria-hidden="true">
      <AnimatePresence :initial="false">
        <motion.span
          :key="appAppearance"
          class="absolute inset-0 flex items-center justify-center"
          :initial="prefersReducedMotion ? false : { opacity: 0, rotate: -90, scale: 0.4 }"
          :animate="{ opacity: 1, rotate: 0, scale: 1 }"
          :exit="prefersReducedMotion ? undefined : { opacity: 0, rotate: 90, scale: 0.4 }"
          :transition="prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 24 }"
        >
          <AppearanceIcon :appearance="appAppearance" class="size-[18px]" />
        </motion.span>
      </AnimatePresence>
    </span>
  </button>
</template>
