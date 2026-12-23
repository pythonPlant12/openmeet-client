<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';

import { Button } from '@/components/ui/button';
import { editorSource, isBlankMessage } from '@/lib/message-format';
import type { ConversationMessage } from '@/services/social-api';

import FormatMenu from './editor/FormatMenu.vue';
import MessageEditor from './editor/MessageEditor.vue';

// Editing happens inside the message's own bubble, so the composer below keeps whatever is being written there.
const props = defineProps<{ message: ConversationMessage; saving: boolean }>();
const emit = defineEmits<{
  (event: 'save', source: string): void;
  (event: 'cancel'): void;
}>();

const original = editorSource(props.message);
const source = ref(original);
const field = ref<InstanceType<typeof MessageEditor> | null>(null);

// The text beside an attachment may go; a message with nothing else may not become empty.
const canSave = () => !props.saving && (!isBlankMessage(source.value) || !!props.message.attachments?.length);

function save() {
  if (!canSave()) return;
  if (source.value === original) emit('cancel');
  else emit('save', source.value);
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  } else if (event.key === 'Enter' && !field.value?.addsLine(event)) {
    event.preventDefault();
    save();
  }
}

onMounted(() => {
  void nextTick(() => field.value?.editor.commands.focus('end'));
});
</script>

<template>
  <!-- Its own presses, long presses, and drags select text; they open no message menu and swipe nothing. -->
  <div
    data-message-edit
    data-no-swipe
    class="w-full select-text"
    @contextmenu.stop.prevent
    @pointerdown.stop
    @touchstart.stop
  >
    <FormatMenu v-if="field?.touchMenuOpen" :editor="field.editor" class="mb-12" @done="field.closeMenu()" />
    <MessageEditor
      ref="field"
      v-model="source"
      label="Edit message"
      :placeholder="message.attachments?.length ? 'Add a caption' : 'Write a message'"
      :locked="saving"
      class="max-h-60 overflow-y-auto leading-snug"
      @keydown="handleKeydown"
    />
    <div class="mb-0.5 mt-2 flex justify-end gap-1.5">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        class="harbor-ghost-action rounded-full"
        :disabled="saving"
        @click="emit('cancel')"
        >Cancel</Button
      >
      <Button type="button" size="sm" variant="accent" :disabled="!canSave()" :aria-busy="saving" @click="save"
        >Save</Button
      >
    </div>
  </div>
</template>
