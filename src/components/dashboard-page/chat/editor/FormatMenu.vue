<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Link,
  RemoveFormatting,
  Scissors,
  Slash,
  TextSelect,
} from 'lucide-vue-next';
import { computed, nextTick, ref, watch } from 'vue';

import { toast } from '@/components/ui/toast';

import CommandList from './CommandList.vue';
import LinkForm from './LinkForm.vue';
import { copySelection, pasteClipboard } from './clipboard';
import {
  BLOCK_COMMANDS,
  MARK_COMMANDS,
  type MessageCommand,
  type OwnerAction,
  activeBlock,
  commandGroups,
  runCommand,
} from './commands';

const props = defineProps<{ editor: Editor; actions?: readonly OwnerAction[] }>();
const emit = defineEmits<{
  (event: 'done'): void;
  /** The menu shows another view, which has its own height. */
  (event: 'resize'): void;
  (event: 'action', action: OwnerAction): void;
}>();

// Every view stays inside this one surface, so choosing never takes the focus, or a phone's keyboard, from the text.
const view = ref<'main' | 'blocks' | 'commands' | 'link'>('main');
const list = ref<InstanceType<typeof CommandList> | null>(null);
watch(view, () => emit('resize'), { flush: 'post' });

const BLOCK_GROUPS = [{ label: 'Type of text', commands: BLOCK_COMMANDS }];
const allCommands = computed(() => commandGroups(props.actions));

// Read from the editor on every render, which follows its state.
const block = () => activeBlock(props.editor.state);
const isCode = () => block().id === 'codeBlock';

async function openList(which: 'blocks' | 'commands') {
  view.value = which;
  await nextTick();
  // On touch screens the text keeps the focus until the search field is tapped.
  if (window.matchMedia?.('(hover: hover)').matches) list.value?.focusSearch();
}

function choose(command: MessageCommand) {
  if (command.kind === 'link') {
    view.value = 'link';
    return;
  }
  view.value = 'main';
  runCommand(props.editor, command);
  if (command.kind !== 'owner') return;
  emit('done');
  emit('action', command.id);
}

function backToMain() {
  view.value = 'main';
  props.editor.commands.focus();
}

function copy(command: 'copy' | 'cut') {
  if (copySelection(props.editor.view, command)) emit('done');
  else toast({ title: `Could not ${command} the text.`, variant: 'destructive' });
}

async function paste() {
  try {
    await pasteClipboard(props.editor.view);
    emit('done');
  } catch {
    toast({ title: 'Allow access to the clipboard to paste from here.', variant: 'destructive' });
  }
}

function keepFocus(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
}
</script>

<template>
  <div
    data-format-menu
    data-no-swipe
    role="toolbar"
    aria-label="Formatting"
    class="w-64 rounded-2xl bg-harbor-surface p-1.5 text-sm text-harbor-ink shadow-harbor-raised"
    @mousedown="keepFocus"
    @contextmenu="keepFocus"
  >
    <template v-if="view === 'main'">
      <div class="grid grid-cols-4 gap-0.5">
        <button
          v-for="command in ['cut', 'copy'] as const"
          :key="command"
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl disabled:opacity-40"
          :aria-label="command === 'cut' ? 'Cut' : 'Copy'"
          :title="command === 'cut' ? 'Cut' : 'Copy'"
          :disabled="editor.state.selection.empty"
          @click="copy(command)"
        >
          <component :is="command === 'cut' ? Scissors : Copy" class="size-4" />
        </button>
        <button
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl"
          aria-label="Paste"
          title="Paste"
          @click="paste"
        >
          <ClipboardPaste class="size-4" />
        </button>
        <button
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl"
          aria-label="Select all"
          title="Select all"
          @click="editor.chain().focus().selectAll().run()"
        >
          <TextSelect class="size-4" />
        </button>
      </div>
      <div class="mx-1 my-1 h-px bg-harbor-line" />
      <button
        type="button"
        data-format-block
        class="harbor-ghost-action flex min-h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left font-medium"
        aria-label="Change the type of text"
        @click="openList('blocks')"
      >
        <component :is="block().icon" class="size-4 shrink-0" />
        <span class="flex-1">{{ block().label }}</span>
        <ChevronRight class="size-4 text-harbor-muted" />
      </button>
      <button
        type="button"
        data-all-commands
        class="harbor-ghost-action flex min-h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left font-medium"
        @click="openList('commands')"
      >
        <Slash class="size-4 shrink-0" />
        <span class="flex-1">All commands</span>
        <ChevronRight class="size-4 text-harbor-muted" />
      </button>
      <div class="mx-1 my-1 h-px bg-harbor-line" />
      <div class="grid grid-cols-4 gap-0.5">
        <button
          v-for="mark in MARK_COMMANDS"
          :key="mark.id"
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl disabled:opacity-40"
          :class="{ 'bg-harbor-accent-soft text-harbor-accent': editor.isActive(mark.id) }"
          :aria-label="mark.label"
          :title="mark.label"
          :aria-pressed="editor.isActive(mark.id)"
          :disabled="isCode()"
          @click="editor.chain().focus().toggleMark(mark.id).run()"
        >
          <component :is="mark.icon" class="size-4" />
        </button>
        <button
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl disabled:opacity-40"
          :class="{ 'bg-harbor-accent-soft text-harbor-accent': editor.isActive('link') }"
          aria-label="Link"
          title="Link"
          :aria-pressed="editor.isActive('link')"
          :disabled="isCode()"
          @click="view = 'link'"
        >
          <Link class="size-4" />
        </button>
        <button
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl"
          aria-label="Clear formatting"
          title="Clear formatting"
          @click="runCommand(editor, { kind: 'clear', name: 'clear', label: '', icon: RemoveFormatting })"
        >
          <RemoveFormatting class="size-4" />
        </button>
      </div>
    </template>
    <LinkForm v-else-if="view === 'link'" :editor="editor" @done="view = 'main'" />
    <div v-else class="flex max-h-[min(22rem,60dvh)] flex-col">
      <button
        type="button"
        class="harbor-ghost-action flex min-h-9 w-full shrink-0 items-center gap-2 rounded-xl px-2 text-left text-xs font-semibold text-harbor-muted"
        @click="backToMain"
      >
        <ChevronLeft class="size-4" />{{ view === 'blocks' ? 'Type of text' : 'All commands' }}
      </button>
      <CommandList
        ref="list"
        :key="view"
        :groups="view === 'blocks' ? BLOCK_GROUPS : allCommands"
        :label="view === 'blocks' ? 'Search types of text' : 'Search commands'"
        :current="block().name"
        @select="choose"
        @keydown.esc.prevent.stop="backToMain"
      />
    </div>
  </div>
</template>
