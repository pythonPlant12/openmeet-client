<script setup lang="ts">
import { Monitor, Moon, Sun } from 'lucide-vue-next';

import type { AppAppearance } from '@/composables/useAppearance';

// The one icon of each appearance, shared by the navbar's button and the appearance menus.
defineProps<{ appearance: AppAppearance }>();

const ICONS = { system: Monitor, light: Sun, dark: Moon };
</script>

<template>
  <component :is="ICONS[appearance]" aria-hidden="true" />
</template>
