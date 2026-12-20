<script setup lang="ts">
import { CountBadge } from '@/components/ui/count-badge';

defineProps<{ count: number; singular: string; plural: string }>();
</script>

<template>
  <CountBadge
    v-if="count > 0"
    data-section-badge
    :count="count"
    class="normal-case tracking-normal"
    :aria-label="`${count} ${count === 1 ? singular : plural}`"
  />
</template>
