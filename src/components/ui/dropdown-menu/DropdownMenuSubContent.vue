<script setup lang="ts">
import { reactiveOmit } from '@vueuse/core';
import type { DropdownMenuSubContentEmits, DropdownMenuSubContentProps } from 'reka-ui';
import { DropdownMenuPortal, DropdownMenuSubContent, useForwardPropsEmits } from 'reka-ui';
import { type HTMLAttributes, computed, inject } from 'vue';

import LiquidMenuHighlight from '@/components/ui/liquid-menu/LiquidMenuHighlight.vue';
import { MENU_CONTAINER_PADDING, menuContainerKey } from '@/lib/menu-container';
import { cn } from '@/lib/utils';

// The portal is the root, so attributes such as data-* go onto the content element itself.
defineOptions({ inheritAttrs: false });

// Like DropdownMenuContent: stay inside the viewport and scroll when taller than it.
const props = withDefaults(defineProps<DropdownMenuSubContentProps & { class?: HTMLAttributes['class'] }>(), {
  // A clear gap from the menu it opens from, so the two read as separate surfaces.
  sideOffset: 8,
  collisionPadding: 12,
  // Shifting keeps the whole menu on screen, even when its trigger sits at an edge.
  sticky: 'always',
});
const emits = defineEmits<DropdownMenuSubContentEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);
// Inside a menu container (the mini call) the menu portals into it and stays within its edges.
const container = inject(menuContainerKey, null);
const portalTarget = computed(() => container?.target.value ?? undefined);
const containerProps = computed(() => {
  const boundary = container?.boundary.value;
  return boundary ? { collisionBoundary: boundary, collisionPadding: MENU_CONTAINER_PADDING } : {};
});
</script>

<template>
  <!-- Portalled like DropdownMenuContent: inside the parent menu it would be clipped by its overflow and transform. -->
  <DropdownMenuPortal :to="portalTarget">
    <DropdownMenuSubContent
      v-bind="{ ...forwarded, ...$attrs, ...containerProps }"
      :class="
        cn(
          'liquid-menu relative z-[2000] max-h-[var(--reka-dropdown-menu-content-available-height)] max-w-[var(--reka-dropdown-menu-content-available-width)] harbor-menu-surface min-w-52 overflow-y-auto overflow-x-hidden border data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          props.class,
        )
      "
    >
      <LiquidMenuHighlight />
      <slot />
    </DropdownMenuSubContent>
  </DropdownMenuPortal>
</template>
