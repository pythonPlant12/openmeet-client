<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { useAppearance } from '@/composables/useAppearance';
import {
  type GoogleButtonText,
  isGoogleSignInAvailable,
  releaseGoogleButton,
  renderGoogleButton,
} from '@/services/google-identity';

const props = withDefaults(defineProps<{ text?: GoogleButtonText; disabled?: boolean }>(), {
  text: 'continue_with',
  disabled: false,
});
const emit = defineEmits<{ credential: [credential: string] }>();

const { t } = useI18n();
const isAvailable = isGoogleSignInAvailable();
const container = ref<HTMLElement | null>(null);
const hasFailed = ref(false);
const { resolvedAppAppearance } = useAppearance();

// Google's button accepts a width from 200 to 400 pixels and does not resize itself.
const MIN_WIDTH = 200;
const MAX_WIDTH = 400;

function handleCredential(credential: string) {
  if (!props.disabled) emit('credential', credential);
}

// Google draws the button in its own frame, so it follows the app's appearance through its theme, and is drawn
// again when the appearance changes.
async function render() {
  if (!isAvailable || !container.value) return;
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.floor(container.value.clientWidth)));
  const theme = resolvedAppAppearance.value === 'dark' ? 'filled_black' : 'outline';
  try {
    await renderGoogleButton(container.value, { text: props.text, width, theme }, handleCredential);
  } catch (error) {
    console.error('[GoogleSignInButton] Failed to load Google sign-in:', error);
    hasFailed.value = true;
  }
}

onMounted(render);
watch(resolvedAppAppearance, render);

onBeforeUnmount(() => releaseGoogleButton(handleCredential));
</script>

<template>
  <div v-if="isAvailable && !hasFailed" class="space-y-5" data-google-sign-in>
    <div class="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.12em] text-harbor-subtle">
      <span class="h-px flex-1 bg-harbor-line" aria-hidden="true" />
      {{ t('auth.google.divider') }}
      <span class="h-px flex-1 bg-harbor-line" aria-hidden="true" />
    </div>
    <!-- Google renders its own button into this element; the reserved height stops the form from jumping. -->
    <div class="relative flex min-h-11 justify-center" :class="{ 'pointer-events-none opacity-60': disabled }">
      <div ref="container" class="flex w-full justify-center" />
    </div>
  </div>
</template>
