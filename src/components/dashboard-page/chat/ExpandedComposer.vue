<script setup lang="ts">
import { ArrowUp, Paperclip } from 'lucide-vue-next';
import { ref, watch } from 'vue';

import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, HarborDialogContent } from '@/components/ui/dialog';

import EmojiPickerButton from './EmojiPickerButton.vue';
import ExpandButton from './ExpandButton.vue';
import MessageEditActions from './MessageEditActions.vue';
import FormatMenu from './editor/FormatMenu.vue';
import MessageEditor from './editor/MessageEditor.vue';
import type { OwnerAction } from './editor/commands';

// The message field over the whole window, for long text and code. It edits the same draft as the field it opened from,
// the composer or a message being edited, so collapsing it keeps everything. Enter adds a line here, as in any large text field; Ctrl+Enter or Cmd+Enter sends or saves.
const props = defineProps<{
  title?: string;
  /** Changes a sent message: Cancel and Save take the place of the send button. */
  editing?: boolean;
  placeholder: string;
  sendLabel: string;
  sending: boolean;
  canSend: boolean;
  /** Files waiting in the composer, which this editor covers. Code too long for a message becomes one. */
  attachmentCount?: number;
  takesFiles?: boolean;
  actions?: readonly OwnerAction[];
  prefersReducedMotion: boolean;
}>();
const emit = defineEmits<{
  (event: 'send'): void;
  (event: 'cancel'): void;
  (event: 'files', files: File[]): void;
  (event: 'action', action: OwnerAction): void;
}>();
const open = defineModel<boolean>('open', { required: true });
const content = defineModel<string>('content', { required: true });
const field = ref<InstanceType<typeof MessageEditor> | null>(null);

function send() {
  if (props.canSend) emit('send');
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  send();
}

// Not the dialog's open-auto-focus event: mounting the field already moves the focus to the dialog, which skips it.
watch(field, (mounted) => mounted?.editor.commands.focus('end'), { flush: 'post' });

function insertEmoji(emoji: string) {
  field.value?.insertText(emoji);
  if (window.matchMedia?.('(hover: hover)').matches) field.value?.focus();
}
</script>

<template>
  <Dialog v-model:open="open">
    <HarborDialogContent
      data-expanded-composer
      hide-close
      overlay-class="!z-[1060] bg-harbor-shade/30 backdrop-blur-md"
      class="marketing-font !z-[1060] flex h-[calc(100dvh-1.5rem-2*env(safe-area-inset-top,0px))] w-[calc(100%-1.5rem)] max-w-none flex-col gap-0 overflow-hidden rounded-[1.75rem] border-harbor-line bg-harbor-surface p-0 text-harbor-ink sm:h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)] sm:rounded-[1.75rem]"
      :aria-describedby="undefined"
      @open-auto-focus.prevent
    >
      <header class="flex shrink-0 items-center justify-between gap-3 border-b border-harbor-line py-3 pl-5 pr-3">
        <DialogTitle class="truncate text-base font-semibold">{{ title ?? 'Message' }}</DialogTitle>
        <ExpandButton collapse label="Collapse the message field" @click="open = false" />
      </header>
      <FormatMenu
        v-if="field?.touchMenuOpen"
        :editor="field.editor"
        :actions="actions"
        class="mx-3 mt-3 shrink-0"
        @action="(action) => emit('action', action)"
        @done="field.closeMenu()"
      />
      <!-- A tall or wide block of code scrolls inside itself both ways, so its sideways scrollbar stays in view. -->
      <MessageEditor
        ref="field"
        v-model="content"
        :label="title ?? 'Message'"
        :placeholder="placeholder"
        :locked="sending"
        :takes-files="takesFiles"
        :actions="actions"
        class="min-h-0 flex-1 cursor-text overflow-y-auto px-5 py-4 text-[0.9375rem] leading-[1.375rem] [&_.harbor-code_pre]:max-h-[calc(100dvh-15rem)] [&_.harbor-code_pre]:overflow-auto [&_[data-message-editor]]:min-h-full"
        @action="(action) => emit('action', action)"
        @files="(files) => emit('files', files)"
        @keydown="handleKeydown"
      />
      <div class="flex shrink-0 items-center justify-end gap-2 border-t border-harbor-line px-3 py-2.5">
        <p
          v-if="attachmentCount"
          data-attachment-count
          class="mr-auto flex items-center gap-1.5 pl-2 text-sm text-harbor-icon"
        >
          <Paperclip class="size-4" />{{ attachmentCount === 1 ? '1 attachment' : `${attachmentCount} attachments` }}
        </p>
        <EmojiPickerButton :prefers-reduced-motion="prefersReducedMotion" :disabled="sending" @pick="insertEmoji" />
        <MessageEditActions
          v-if="editing"
          :saving="sending"
          :can-save="canSend"
          @cancel="emit('cancel')"
          @save="send"
        />
        <Button
          v-else
          type="button"
          size="icon"
          variant="accent"
          class="size-11 shrink-0"
          :aria-label="sendLabel"
          :title="sendLabel"
          :disabled="!canSend"
          @pointerdown.prevent
          @click="send"
        >
          <ArrowUp class="!size-5" />
        </Button>
      </div>
    </HarborDialogContent>
  </Dialog>
</template>
