<script setup lang="ts">
import { Check, Copy } from 'lucide-vue-next';
import { computed, inject, onBeforeUnmount, ref } from 'vue';

import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { findLanguage, highlightCode } from '@/lib/code-highlight';

import ExpandButton from './ExpandButton.vue';
import { SHOWS_ALL_CODE } from './code-preview';

const props = defineProps<{ code: string; language?: string | null }>();

const COPIED_MS = 1500;
// A message shows the start of long code; the rest is in the expanded view, so one message never fills the chat.
const PREVIEW_LINES = 30;
const lines = computed(() => props.code.split('\n'));
const showsAll = inject(SHOWS_ALL_CODE, false);
const isLong = computed(() => !showsAll && lines.value.length > PREVIEW_LINES);
const tokens = computed(() =>
  highlightCode(isLong.value ? lines.value.slice(0, PREVIEW_LINES).join('\n') : props.code, props.language),
);
// Read only by the expanded view, so long code is coloured in full only once someone opens it.
const allTokens = computed(() => highlightCode(props.code, props.language));
const languageName = computed(() => findLanguage(props.language)?.name ?? 'Plain text');
const copied = ref(false);
let copiedTimer: number | undefined;
const isExpanded = ref(false);
// A chat holds many blocks, so each makes its dialog only at the first use.
const hasExpanded = ref(false);

function expand() {
  hasExpanded.value = true;
  isExpanded.value = true;
}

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
      <span class="flex shrink-0">
        <button
          type="button"
          class="harbor-ghost-action flex size-7 shrink-0 items-center justify-center rounded-md"
          :aria-label="copied ? 'Copied' : 'Copy code'"
          :title="copied ? 'Copied' : 'Copy code'"
          @click="copy"
        >
          <Check v-if="copied" class="size-3.5" /><Copy v-else class="size-3.5" />
        </button>
        <ExpandButton size="sm" label="Expand code" @click="expand" />
      </span>
    </figcaption>
    <pre
      class="touch-auto overflow-x-auto whitespace-pre px-3 pb-2.5 pt-0.5"
      @pointerdown.capture="claimSwipe"
    ><code><span v-for="(token, index) in tokens" :key="index" :class="token.className">{{ token.text }}</span></code></pre>
    <button
      v-if="isLong"
      type="button"
      data-show-all-code
      class="harbor-ghost-action flex min-h-9 w-full items-center justify-center border-t border-harbor-line px-3 text-xs font-semibold text-harbor-accent"
      @click="expand"
    >
      Show all {{ lines.length }} lines
    </button>
    <!-- The code alone over the whole window, like the composer's window-sized editor. -->
    <Dialog v-if="hasExpanded" v-model:open="isExpanded">
      <HarborDialogContent
        data-expanded-code
        hide-close
        overlay-class="!z-[1060] bg-harbor-shade/30 backdrop-blur-md"
        class="marketing-font !z-[1060] flex h-[calc(100dvh-1.5rem-2*env(safe-area-inset-top,0px))] w-[calc(100%-1.5rem)] max-w-none flex-col gap-0 overflow-hidden rounded-[1.75rem] border-harbor-line bg-harbor-surface p-0 text-harbor-ink sm:h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)] sm:rounded-[1.75rem]"
        :aria-describedby="undefined"
      >
        <header class="flex shrink-0 items-center gap-2 border-b border-harbor-line py-3 pl-5 pr-3">
          <DialogTitle class="min-w-0 truncate text-base font-semibold">{{ languageName }}</DialogTitle>
          <button
            type="button"
            class="harbor-ghost-action ml-auto flex size-9 shrink-0 items-center justify-center rounded-lg text-harbor-icon"
            :aria-label="copied ? 'Copied' : 'Copy code'"
            :title="copied ? 'Copied' : 'Copy code'"
            @click="copy"
          >
            <Check v-if="copied" class="size-[1.125rem]" /><Copy v-else class="size-[1.125rem]" />
          </button>
          <ExpandButton collapse label="Collapse code" @click="isExpanded = false" />
        </header>
        <pre
          tabindex="0"
          class="harbor-code min-h-0 flex-1 overflow-auto whitespace-pre px-5 py-4 !shadow-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-harbor-subtle"
        ><code><span v-for="(token, index) in allTokens" :key="index" :class="token.className">{{ token.text }}</span></code></pre>
      </HarborDialogContent>
    </Dialog>
  </figure>
</template>
