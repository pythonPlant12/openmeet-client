<script setup lang="ts">
import {
  BadgeAlertAnimated,
  BellAnimated,
  CircleCheckAnimated,
  CircleXAnimated,
} from '@respeak/lucide-motion-vue';
import { useMediaQuery } from '@vueuse/core';
import { computed, onMounted, ref } from 'vue';

// A notification's icon shows its kind at a glance: its own symbol in a disc of the kind's Harbor color. It moves
// once as the toast comes in.
const props = defineProps<{ kind: 'success' | 'warning' | 'error' | 'info' }>();

const looks = {
  success: { icon: CircleCheckAnimated, tone: 'bg-harbor-success-soft text-harbor-success' },
  warning: { icon: BadgeAlertAnimated, tone: 'bg-harbor-warning-soft text-harbor-warning' },
  error: { icon: CircleXAnimated, tone: 'bg-harbor-danger-soft text-harbor-danger' },
  info: { icon: BellAnimated, tone: 'bg-harbor-accent-soft text-harbor-accent' },
} as const;

const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const look = computed(() => looks[props.kind]);
// Starts after the first paint, so the icon plays from its resting pose while the toast slides in.
const playing = ref(false);
onMounted(() => {
  if (!prefersReducedMotion.value) requestAnimationFrame(() => (playing.value = true));
});
</script>

<template>
  <span
    class="flex size-full items-center justify-center rounded-full"
    :class="look.tone"
    data-toast-icon
    :data-kind="kind"
  >
    <component :is="look.icon" :size="18" :stroke-width="2" :animate="playing" initial-on-animate-end />
  </span>
</template>
