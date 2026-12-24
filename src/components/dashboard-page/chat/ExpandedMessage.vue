<script setup lang="ts">
import { provide } from 'vue';

import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';

import ExpandButton from './ExpandButton.vue';
import MessageContent from './MessageContent.vue';
import { SHOWS_ALL_CODE } from './code-preview';

// A sent message over the whole window, for long text. Its code is shown in full, unlike in the chat.
defineProps<{ title: string; content: string; formatted?: boolean }>();
const open = defineModel<boolean>('open', { required: true });

provide(SHOWS_ALL_CODE, true);
</script>

<template>
  <Dialog v-model:open="open">
    <HarborDialogContent
      data-expanded-message
      hide-close
      overlay-class="!z-[1060] bg-harbor-shade/30 backdrop-blur-md"
      class="marketing-font !z-[1060] flex h-[calc(100dvh-1.5rem-2*env(safe-area-inset-top,0px))] w-[calc(100%-1.5rem)] max-w-none flex-col gap-0 overflow-hidden rounded-[1.75rem] border-harbor-line bg-harbor-surface p-0 text-harbor-ink sm:h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)] sm:rounded-[1.75rem]"
      :aria-describedby="undefined"
    >
      <header class="flex shrink-0 items-center justify-between gap-3 border-b border-harbor-line py-3 pl-5 pr-3">
        <DialogTitle class="truncate text-base font-semibold">{{ title }}</DialogTitle>
        <ExpandButton collapse label="Collapse message" @click="open = false" />
      </header>
      <div
        tabindex="0"
        class="min-h-0 flex-1 select-text overflow-y-auto px-5 py-4 text-[0.9375rem] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-harbor-subtle"
      >
        <MessageContent :content="content" :formatted="formatted" />
      </div>
    </HarborDialogContent>
  </Dialog>
</template>
