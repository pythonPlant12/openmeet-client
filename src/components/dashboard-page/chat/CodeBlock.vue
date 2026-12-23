<script setup lang="ts">
import { Check, Copy } from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref } from 'vue';

import { toast } from '@/components/ui/toast';
import { findLanguage, highlightCode } from '@/lib/code-highlight';

const props = defineProps<{ code: string; language?: string | null }>();

const COPIED_MS = 1500;
const tokens = computed(() => highlightCode(props.code, props.language));
const languageName = computed(() => findLanguage(props.language)?.name ?? 'Plain text');
const copied = ref(false);
let copiedTimer: number | undefined;

async function copy() {
  try {
    await navigator.clipboard.writeText(props.code);
    copied.value = true;
    window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => (copied.value = false), COPIED_MS);
  } catch (error) {
    console.error('[CodeBlock] Failed to copy code:', error);
    toast({ title: 'Could not copy the code.', variant: 'destructive' });
  }
}

// Wide code scrolls sideways itself; code that fits leaves a sideways drag to the message's own swipe.
function claimSwipe(event: PointerEvent) {
  const pane = event.currentTarget as HTMLElement;
  pane.toggleAttribute('data-no-swipe', pane.scrollWidth > pane.clientWidth);
}

onBeforeUnmount(() => window.clearTimeout(copiedTimer));
</script>

<template>
  <figure data-code-block class="harbor-code my-1 overflow-hidden rounded-xl">
    <figcaption class="flex items-center justify-between gap-3 pl-3 pr-1 pt-1 text-[0.6875rem] text-harbor-muted">
      <span class="truncate">{{ languageName }}</span>
      <button
        type="button"
        class="harbor-ghost-action flex size-7 shrink-0 items-center justify-center rounded-full"
        :aria-label="copied ? 'Copied' : 'Copy code'"
        :title="copied ? 'Copied' : 'Copy code'"
        @click="copy"
      >
        <Check v-if="copied" class="size-3.5" /><Copy v-else class="size-3.5" />
      </button>
    </figcaption>
    <pre
      class="touch-auto overflow-x-auto whitespace-pre px-3 pb-2.5 pt-0.5"
      @pointerdown.capture="claimSwipe"
    ><code><span v-for="(token, index) in tokens" :key="index" :class="token.className">{{ token.text }}</span></code></pre>
  </figure>
</template>
