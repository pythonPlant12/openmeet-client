<script setup lang="ts">
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/vue-3';
import {
  Bold,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Code,
  Copy,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  RemoveFormatting,
  Scissors,
  SquareCode,
  Strikethrough,
  TextQuote,
  TextSelect,
  Type,
  Underline,
} from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';

import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { safeHref } from '@/lib/message-format';

import { copySelection, pasteClipboard } from './clipboard';

const props = defineProps<{ editor: Editor }>();
const emit = defineEmits<{ (event: 'done'): void }>();

// Every view stays inside this one surface, so choosing never takes the focus, or a phone's keyboard, from the text.
const view = ref<'main' | 'blocks' | 'link'>('main');
const href = ref('');
const linkInput = ref<HTMLInputElement | null>(null);

const BLOCKS = [
  { id: 'paragraph', label: 'Text', icon: Type },
  { id: 'taskList', label: 'To-do list', icon: ListTodo },
  { id: 'bulletList', label: 'Bulleted list', icon: List },
  { id: 'orderedList', label: 'Numbered list', icon: ListOrdered },
  { id: 'blockquote', label: 'Quote', icon: TextQuote },
  { id: 'codeBlock', label: 'Code block', icon: SquareCode },
] as const;
type BlockId = (typeof BLOCKS)[number]['id'];

const MARKS = [
  { id: 'bold', label: 'Bold', icon: Bold },
  { id: 'italic', label: 'Italic', icon: Italic },
  { id: 'underline', label: 'Underline', icon: Underline },
  { id: 'strike', label: 'Strikethrough', icon: Strikethrough },
  { id: 'code', label: 'Inline code', icon: Code },
] as const;

// Read from the editor on every render, which follows its state.
function activeBlock() {
  // The first selected line decides, so selecting everything still counts as the code or list it starts in.
  const { doc, selection } = props.editor.state;
  const first = doc.maybeChild(selection.$from.index(0));
  return BLOCKS.find((block) => block.id === first?.type.name) ?? BLOCKS[0];
}
const isCode = () => activeBlock().id === 'codeBlock';

/** The lines the block holds, without the block: list items, quoted lines, or lines of code. */
function linesOf(node: ProseMirrorNode): Fragment[] {
  if (node.type.spec.code) {
    return node.textContent
      .split('\n')
      .map((line) => (line ? Fragment.from(node.type.schema.text(line)) : Fragment.empty));
  }
  if (node.isTextblock) return [node.content];
  return node.children.flatMap(linesOf);
}

// The selected lines change as a whole: several lines become one list, one quote, or one block of code.
function setBlock(id: BlockId) {
  view.value = 'main';
  if (activeBlock().id === id) return;
  props.editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const { schema } = state;
      const { nodes } = schema;
      const { $from, $to } = tr.selection;
      const first = $from.index(0);
      const last = Math.min(Math.max(first, $to.depth ? $to.index(0) : $to.index(0) - 1), tr.doc.childCount - 1);
      const from = $from.posAtIndex(first, 0);
      const selected = tr.doc.children.slice(first, last + 1);
      const to = selected.reduce((end, node) => end + node.nodeSize, from);
      const lines = selected.flatMap(linesOf);
      const paragraphs = lines.map((line) => nodes.paragraph!.create(null, line));
      let blocks = paragraphs;
      if (id === 'codeBlock') {
        const code = paragraphs.map((line) => line.textContent).join('\n');
        blocks = [nodes.codeBlock!.create(null, code ? schema.text(code) : null)];
      } else if (id === 'blockquote') {
        blocks = [nodes.blockquote!.create(null, paragraphs)];
      } else if (id !== 'paragraph') {
        const item = id === 'taskList' ? nodes.taskItem! : nodes.listItem!;
        blocks = [
          nodes[id]!.create(
            null,
            paragraphs.map((line) => item.create(null, line)),
          ),
        ];
      }
      tr.replaceWith(from, to, blocks);
      const end = from + blocks.reduce((size, block) => size + block.nodeSize, 0);
      const start = TextSelection.near(tr.doc.resolve(from + 1));
      // A caret stays a caret, at the end of what changed.
      const target = TextSelection.near(tr.doc.resolve(end - 1), -1);
      tr.setSelection(state.selection.empty ? target : TextSelection.between(start.$from, target.$to));
      return true;
    })
    .run();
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

async function openLink() {
  href.value = props.editor.getAttributes('link').href ?? '';
  view.value = 'link';
  await nextTick();
  linkInput.value?.focus();
}

const linkTarget = computed(() => {
  const value = href.value.trim();
  if (!value || /\s/.test(value)) return null;
  return safeHref(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
});

function applyLink() {
  if (!linkTarget.value) return;
  const chain = props.editor.chain().focus();
  if (props.editor.state.selection.empty && !props.editor.isActive('link')) {
    // Nothing is selected, so the address is its own text.
    chain.insertContent({
      type: 'text',
      text: href.value.trim(),
      marks: [{ type: 'link', attrs: { href: linkTarget.value } }],
    });
  } else {
    chain.extendMarkRange('link').setLink({ href: linkTarget.value });
  }
  chain.run();
  view.value = 'main';
}

function removeLink() {
  props.editor.chain().focus().extendMarkRange('link').unsetLink().run();
  view.value = 'main';
}

function cancelLink() {
  view.value = 'main';
  props.editor.commands.focus();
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
    class="w-60 rounded-2xl bg-harbor-surface p-1.5 text-sm text-harbor-ink shadow-harbor-raised"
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
        @click="view = 'blocks'"
      >
        <component :is="activeBlock().icon" class="size-4 shrink-0" />
        <span class="flex-1">{{ activeBlock().label }}</span>
        <ChevronRight class="size-4 text-harbor-muted" />
      </button>
      <div class="mx-1 my-1 h-px bg-harbor-line" />
      <div class="grid grid-cols-4 gap-0.5">
        <button
          v-for="mark in MARKS"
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
          @click="openLink"
        >
          <Link class="size-4" />
        </button>
        <button
          type="button"
          class="harbor-ghost-action flex h-10 items-center justify-center rounded-xl"
          aria-label="Clear formatting"
          title="Clear formatting"
          @click="
            editor.chain().focus().unsetAllMarks().run();
            setBlock('paragraph');
          "
        >
          <RemoveFormatting class="size-4" />
        </button>
      </div>
    </template>
    <template v-else-if="view === 'blocks'">
      <button
        type="button"
        class="harbor-ghost-action flex min-h-9 w-full items-center gap-2 rounded-xl px-2 text-left text-xs font-semibold text-harbor-muted"
        @click="view = 'main'"
      >
        <ChevronLeft class="size-4" />Type of text
      </button>
      <button
        v-for="block in BLOCKS"
        :key="block.id"
        type="button"
        :data-block="block.id"
        class="harbor-ghost-action flex min-h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left"
        :aria-pressed="activeBlock().id === block.id"
        @click="setBlock(block.id)"
      >
        <component :is="block.icon" class="size-4 shrink-0" />
        <span class="flex-1">{{ block.label }}</span>
        <Check v-if="activeBlock().id === block.id" class="size-4 text-harbor-accent" />
      </button>
    </template>
    <div v-else class="space-y-2 p-1">
      <!-- Not a form: the composer's own form is around this menu on phones. -->
      <input
        ref="linkInput"
        v-model="href"
        type="text"
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        placeholder="Paste or type a link"
        aria-label="Link address"
        class="h-10 w-full rounded-full border border-harbor-line bg-transparent px-3.5 text-harbor-ink outline-none placeholder:text-harbor-muted"
        @keydown.enter.prevent.stop="applyLink"
        @keydown.esc.prevent.stop="cancelLink"
      />
      <div class="flex justify-end gap-1.5">
        <Button v-if="editor.isActive('link')" type="button" size="sm" variant="soft-danger" @click="removeLink">
          Remove
        </Button>
        <Button type="button" size="sm" variant="ghost" class="harbor-ghost-action rounded-full" @click="cancelLink">
          Cancel
        </Button>
        <Button type="button" size="sm" variant="soft-primary" :disabled="!linkTarget" @click="applyLink">
          Add link
        </Button>
      </div>
    </div>
  </div>
</template>
