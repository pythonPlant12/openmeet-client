<script setup lang="ts">
import { Maximize2, Minimize2 } from 'lucide-vue-next';

// The square button that opens the message field or code over the whole window, and the one that puts it back.
withDefaults(defineProps<{ label: string; collapse?: boolean; size?: 'xs' | 'sm' | 'md' | 'lg' }>(), { size: 'lg' });

const SIZES = {
  xs: 'size-6 rounded-md [&_svg]:size-3.5',
  sm: 'size-7 rounded-md [&_svg]:size-3.5',
  md: 'size-8 rounded-lg [&_svg]:size-4',
  lg: 'size-9 rounded-lg [&_svg]:size-[1.125rem]',
};
</script>

<template>
  <button
    type="button"
    class="harbor-ghost-action flex shrink-0 items-center justify-center text-harbor-icon"
    :class="SIZES[size]"
    :aria-label="label"
    :title="collapse ? 'Collapse' : 'Expand'"
  >
    <component :is="collapse ? Minimize2 : Maximize2" />
  </button>
</template>
