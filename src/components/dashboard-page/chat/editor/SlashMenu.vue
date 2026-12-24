<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3';
import { PopoverAnchor, PopoverContent, PopoverPortal, PopoverRoot } from 'reka-ui';
import { computed, ref } from 'vue';

import CommandList from './CommandList.vue';
import LinkForm from './LinkForm.vue';
import type { CommandGroup, MessageCommand } from './commands';

// The commands beside a line that starts with a slash. What is typed after the slash and the search field are the
// same text, so the search works from either. The focus stays in the message until the search field is pressed.
const props = defineProps<{
  editor: Editor;
  groups: CommandGroup[];
  /** The link command asks for an address in the same place. */
  view: 'commands' | 'link';
  container: HTMLElement;
  anchor: () => DOMRect;
}>();
const emit = defineEmits<{
  (event: 'select', command: MessageCommand): void;
  (event: 'close'): void;
}>();
const query = defineModel<string>('query', { required: true });
const list = ref<InstanceType<typeof CommandList> | null>(null);

const reference = { getBoundingClientRect: () => props.anchor(), contextElement: props.editor.view.dom };

function onInteractOutside(event: Event) {
  event.preventDefault();
  const { originalEvent } = (event as CustomEvent<{ originalEvent: Event }>).detail;
  if (!props.editor.view.dom.contains(originalEvent.target as Node)) emit('close');
}

function escape() {
  props.editor.commands.focus();
  emit('close');
}

defineExpose({
  handleKey: (event: KeyboardEvent) => list.value?.handleKey(event) ?? false,
  activeOption: computed(() => list.value?.activeOption),
});
</script>

<template>
  <PopoverRoot :open="true">
    <PopoverAnchor :reference="reference" />
    <PopoverPortal :to="container">
      <PopoverContent
        data-slash-menu
        data-no-swipe
        side="top"
        align="start"
        :side-offset="8"
        :collision-padding="8"
        :aria-label="view === 'link' ? 'Add a link' : 'Chat commands'"
        class="z-[2000] flex max-h-[min(22rem,var(--reka-popover-content-available-height))] w-72 max-w-[calc(100vw-1rem)] flex-col rounded-2xl bg-harbor-surface p-1.5 text-sm text-harbor-ink shadow-harbor-raised outline-none"
        @open-auto-focus.prevent
        @close-auto-focus.prevent
        @interact-outside="onInteractOutside"
        @escape-key-down.prevent
        @keydown.esc.prevent.stop="escape"
      >
        <LinkForm v-if="view === 'link'" :editor="editor" @done="emit('close')" />
        <CommandList
          v-else
          ref="list"
          v-model:query="query"
          :groups="groups"
          label="Search commands"
          @select="(command) => emit('select', command)"
        />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
