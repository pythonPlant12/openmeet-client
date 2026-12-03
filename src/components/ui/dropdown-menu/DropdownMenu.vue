<script setup lang="ts">
import type { DropdownMenuRootEmits, DropdownMenuRootProps } from 'reka-ui';
import { DropdownMenuRoot, useForwardPropsEmits } from 'reka-ui';
import { inject } from 'vue';

import { menuContainerKey } from '@/lib/menu-container';

const props = defineProps<DropdownMenuRootProps>();
const emits = defineEmits<DropdownMenuRootEmits>();

const forwarded = useForwardPropsEmits(props, emits);
// Menus in a menu container (the mini call, also in the call popout's own window) are not modal. A modal menu
// turns off pointer events on its page while open, and when it closes Reka turns them back on in this page's
// body, so a popout window would stop taking any pointer input.
const container = inject(menuContainerKey, null);
</script>

<template>
  <DropdownMenuRoot v-bind="container ? { ...forwarded, modal: false } : forwarded">
    <slot />
  </DropdownMenuRoot>
</template>
