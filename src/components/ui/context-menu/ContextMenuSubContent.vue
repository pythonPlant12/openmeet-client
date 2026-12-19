<script setup lang="ts">
import { reactiveOmit } from '@vueuse/core';
import type { ContextMenuSubContentEmits, ContextMenuSubContentProps } from 'reka-ui';
import { ContextMenuPortal, ContextMenuSubContent, useForwardPropsEmits } from 'reka-ui';
import type { HTMLAttributes } from 'vue';

import LiquidMenuHighlight from '@/components/ui/liquid-menu/LiquidMenuHighlight.vue';
import { cn } from '@/lib/utils';

// The portal is the root, so attributes such as data-* go onto the content element itself.
defineOptions({ inheritAttrs: false });

// Like DropdownMenuSubContent: a clear gap from the menu it opens from, and always on screen.
const props = withDefaults(defineProps<ContextMenuSubContentProps & { class?: HTMLAttributes['class'] }>(), {
  sideOffset: 8,
  collisionPadding: 12,
  sticky: 'always',
});
const emits = defineEmits<ContextMenuSubContentEmits>();
const delegatedProps = reactiveOmit(props, 'class');
const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <!-- Portalled like ContextMenuContent: inside the parent menu it would be clipped by its overflow. -->
  <ContextMenuPortal>
    <ContextMenuSubContent
      v-bind="{ ...forwarded, ...$attrs }"
      :class="
        cn(
          'liquid-menu relative z-[2000] max-h-[var(--reka-context-menu-content-available-height)] max-w-[var(--reka-context-menu-content-available-width)] harbor-menu-surface min-w-52 overflow-y-auto overflow-x-hidden border data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 motion-reduce:animate-none',
          props.class,
        )
      "
    >
      <LiquidMenuHighlight />
      <slot />
    </ContextMenuSubContent>
  </ContextMenuPortal>
</template>
