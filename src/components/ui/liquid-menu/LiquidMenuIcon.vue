<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { type Component } from 'vue';

/**
 * A menu item icon that moves like the navbar's: it plays while the item is hovered and when it is pressed.
 * `animated` takes an icon from @respeak/lucide-motion-vue; icons the library lacks pass a static lucide icon
 * as `fallback`, which gets a short CSS bounce on the same triggers. `play` runs the animation once as the icon
 * appears, such as the new icon of an item that toggles while its menu stays open.
 */
withDefaults(defineProps<{ animated?: Component; fallback?: Component; size?: number; play?: boolean }>(), {
  size: 16,
});

const supportsHover = useMediaQuery('(hover: hover) and (pointer: fine)');
const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
</script>

<template>
  <component
    :is="animated"
    v-if="animated"
    :size="size"
    :stroke-width="2"
    :animate="play && !prefersReducedMotion"
    :animate-on-hover="supportsHover && !prefersReducedMotion"
    :animate-on-tap="!prefersReducedMotion"
    trigger-target="closest:[role^='menuitem']"
    class="shrink-0"
  />
  <component
    :is="fallback"
    v-else-if="fallback"
    :size="size"
    :class="['shrink-0', { 'liquid-menu-static-icon': !prefersReducedMotion }]"
  />
</template>
