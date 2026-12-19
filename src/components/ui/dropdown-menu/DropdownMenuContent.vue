<script setup lang="ts">
import { reactiveOmit } from '@vueuse/core';
import type { DropdownMenuContentEmits, DropdownMenuContentProps } from 'reka-ui';
import { DropdownMenuContent, DropdownMenuPortal, useForwardPropsEmits } from 'reka-ui';
import { type HTMLAttributes, computed, inject } from 'vue';

import LiquidMenuHighlight from '@/components/ui/liquid-menu/LiquidMenuHighlight.vue';
import { MENU_CONTAINER_PADDING, menuContainerKey } from '@/lib/menu-container';
import { useOverlayFocusReturn } from '@/lib/overlay-focus';
import { cn } from '@/lib/utils';

// The portal is the root, so attributes such as data-* go onto the content element itself.
defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<DropdownMenuContentProps & { class?: HTMLAttributes['class'] }>(), {
  sideOffset: 4,
  // Every menu flips or shifts to stay this far inside the viewport, and scrolls when taller than it.
  collisionPadding: 12,
  // Shifting keeps the whole menu on screen, even when its trigger sits at an edge.
  sticky: 'always',
});
const emits = defineEmits<DropdownMenuContentEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);
// Focus returns to the trigger only for keyboard users; see lib/overlay-focus.ts.
const focusReturn = useOverlayFocusReturn();
// Inside a menu container (the mini call) the menu portals into it and stays within its edges.
const container = inject(menuContainerKey, null);
const portalTarget = computed(() => container?.target.value ?? undefined);
const containerProps = computed(() => {
  const boundary = container?.boundary.value;
  return boundary ? { collisionBoundary: boundary, collisionPadding: MENU_CONTAINER_PADDING } : {};
});
</script>

<template>
  <DropdownMenuPortal :to="portalTarget">
    <DropdownMenuContent
      v-bind="{ ...forwarded, ...$attrs, ...containerProps }"
      @open-auto-focus="focusReturn.onOpenAutoFocus"
      @close-auto-focus="focusReturn.onCloseAutoFocus"
      :class="
        cn(
          'liquid-menu relative z-[2000] max-h-[var(--reka-dropdown-menu-content-available-height)] max-w-[var(--reka-dropdown-menu-content-available-width)] harbor-menu-surface min-w-52 overflow-y-auto overflow-x-hidden border data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=bottom]:slide-out-to-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=open]:duration-200 data-[state=closed]:duration-150 data-[state=open]:ease-out data-[state=closed]:ease-in data-[state=open]:fill-mode-both data-[state=closed]:fill-mode-both motion-reduce:animate-none',
          props.class,
        )
      "
    >
      <LiquidMenuHighlight />
      <slot />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
