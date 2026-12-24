<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { computed, nextTick, onMounted, ref, watch } from 'vue';

import { editorSource, isBlankMessage } from '@/lib/message-format';
import type { ConversationMessage } from '@/services/social-api';

import ExpandButton from './ExpandButton.vue';
import ExpandedComposer from './ExpandedComposer.vue';
import MessageEditActions from './MessageEditActions.vue';
import FormatMenu from './editor/FormatMenu.vue';
import MessageEditor from './editor/MessageEditor.vue';
import { isSendShortcut } from './editor/commands';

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
const canSave = computed(() => !props.saving && (!isBlankMessage(source.value) || !!props.message.attachments?.length));
const placeholder = computed(() => (props.message.attachments?.length ? 'Add a caption' : 'Write a message'));

const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
const isExpanded = ref(false);
// Mounted at the first use, and then kept for its closing animation.
const hasExpanded = ref(false);
watch(isExpanded, (expanded) => {
  if (expanded) hasExpanded.value = true;
  // On touch screens this would bring the keyboard up.
  else if (window.matchMedia?.('(hover: hover)').matches) field.value?.focus();
});

function save() {
  if (!canSave.value) return;
  if (source.value === original) emit('cancel');
  else emit('save', source.value);
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('cancel');
  } else if (isSendShortcut(event)) {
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
      :placeholder="placeholder"
      :locked="saving"
      class="max-h-60 overflow-y-auto leading-snug"
      @keydown="handleKeydown"
    />
    <div class="mb-0.5 mt-2 flex items-center justify-end gap-2">
      <ExpandButton
        data-expand-edit
        size="md"
        class="mr-auto"
        label="Expand the message field"
        :disabled="saving"
        @click="isExpanded = true"
      />
      <MessageEditActions :saving="saving" :can-save="canSave" @cancel="emit('cancel')" @save="save" />
    </div>
    <ExpandedComposer
      v-if="hasExpanded"
      v-model:open="isExpanded"
      v-model:content="source"
      editing
      title="Edit message"
      :placeholder="placeholder"
      send-label="Save"
      :sending="saving"
      :can-send="canSave"
      :prefers-reduced-motion="prefersReducedMotion"
      @cancel="emit('cancel')"
      @send="save"
    />
  </div>
</template>
