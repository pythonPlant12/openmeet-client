<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { computed } from 'vue';

import { cn } from '@/lib/utils';

/**
 * The round teal count for unread messages and pending requests. Large counts cap at `max` ("99+"); a zero count
 * leaves a bare dot, for a chat marked unread without new messages.
 * The digits sit in a box trimmed to cap height and baseline, so flex centring centres the glyphs themselves and
 * not the font's line box, whose extra ascender space would push them off centre.
 */
const props = withDefaults(
  defineProps<{
    count: number;
    max?: number;
    size?: 'sm' | 'md';
    class?: HTMLAttributes['class'];
  }>(),
  { max: 99, size: 'md', class: undefined },
);

const text = computed(() => {
  if (props.count <= 0) return '';
  return props.count > props.max ? `${props.max}+` : String(props.count);
});
</script>

<template>
  <span
    data-count-badge
    :class="
      cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-harbor-accent font-semibold tabular-nums text-harbor-on-accent',
        size === 'sm' ? 'h-[1.125rem] min-w-[1.125rem] px-1 text-[10px]' : 'h-5 min-w-5 px-1.5 text-[11px]',
        props.class,
      )
    "
    ><span v-if="text" class="block [text-box:trim-both_cap_alphabetic]">{{ text }}</span></span
  >
</template>
