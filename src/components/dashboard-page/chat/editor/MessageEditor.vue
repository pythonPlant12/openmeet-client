<script setup lang="ts">
import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { Editor, EditorContent } from '@tiptap/vue-3';
import { BubbleMenu } from '@tiptap/vue-3/menus';
import { useMediaQuery } from '@vueuse/core';
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import { detectLanguage, findLanguage } from '@/lib/code-highlight';
import {
  type FormatNode,
  MAX_MESSAGE_LENGTH,
  parseMessage,
  plainDocument,
  serializeMessage,
} from '@/lib/message-format';

import FormatMenu from './FormatMenu.vue';
import { messageExtensions } from './extensions';
import { type PastedCode, pastedCode } from './paste';

// The text field of a message, in the composer and inside a message being edited. Its value is the stored form of
// lib/message-format.ts, so drafts, sending, and editing share one representation.
// The formatting menu is a second root, so the field takes the class itself.
defineOptions({ inheritAttrs: false });

const props = defineProps<{
  placeholder?: string;
  label: string;
  /** Keeps the focus, and with it the phone's keyboard, but takes no input. */
  locked?: boolean;
  /** Attributes of the field, such as the ARIA state of a suggestions menu. */
  attributes?: Record<string, string>;
}>();
const emit = defineEmits<{
  (event: 'keydown', keyboard: KeyboardEvent): void;
  /** Files from the clipboard, or code too long for a message. */
  (event: 'files', files: File[]): void;
  /** The text of the line with the caret, and the caret's place in it. */
  (event: 'caret', line: string, offset: number): void;
}>();
const model = defineModel<string>({ required: true });

const isTouch = useMediaQuery('(pointer: coarse)');
// On touch screens a long press opens the formatting menu; the owner of the field places it, away from the system's
// own Cut, Copy, and Paste bubble.
const touchMenuOpen = ref(false);
// A right-click opens the menu without a selection too.
const MENU_KEY = 'formatMenu';
let menuRequested = false;
let serialized = model.value;
let isReplacing = false;
let isAddingLine = false;

function storedLength(state: EditorState) {
  const doc = state.doc.toJSON() as FormatNode;
  // Sending names the language of code that has none, which takes some of the length.
  const unnamed = (doc.content ?? []).filter((node) => node.type === 'codeBlock' && !node.attrs?.language).length;
  return serializeMessage(doc).length + unnamed * 12;
}

// Like a text field's maxlength and readonly, which a rich text field lacks.
const Limits = Extension.create({
  name: 'messageLimits',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('messageLimits'),
        filterTransaction(transaction, state) {
          if (!transaction.docChanged || isReplacing) return true;
          if (props.locked) return false;
          const length = storedLength({ doc: transaction.doc } as EditorState);
          return length <= MAX_MESSAGE_LENGTH || length <= storedLength(state);
        },
      }),
    ];
  },
});

function insertCode(view: EditorView, { code, language, inline }: PastedCode) {
  // The text goes in first and becomes code in a second step, so one undo leaves the plain text.
  const { schema } = view.state;
  view.dispatch(closeHistory(view.state.tr));
  const { from } = view.state.selection;
  if (inline) {
    view.dispatch(view.state.tr.insertText(code));
    view.dispatch(closeHistory(view.state.tr).addMark(from, from + code.length, schema.marks.code!.create()));
    return;
  }
  const lines = code.split('\n').map((line) => schema.nodes.paragraph!.create(null, line ? schema.text(line) : null));
  const { $from, $to } = view.state.selection;
  // Code takes lines of its own at the top level: it cannot sit inside a list or a quote.
  const isEmptyLine = $from.depth === 1 && $from.parent.content.size === 0;
  const insertAt = isEmptyLine ? $from.before(1) : $to.after(1);
  const insert = view.state.tr;
  if (!view.state.selection.empty && $from.sameParent($to) && $from.depth === 1) insert.deleteSelection();
  const start = insert.mapping.map(insertAt);
  insert.replaceWith(start, isEmptyLine ? start + $from.parent.nodeSize : start, lines);
  const before = view.state.doc;
  view.dispatch(insert);
  if (view.state.doc === before) return;
  const size = lines.reduce((sum, line) => sum + line.nodeSize, 0);
  const wrap = closeHistory(view.state.tr);
  wrap.replaceWith(start, start + size, schema.nodes.codeBlock!.create({ language }, schema.text(code)));
  wrap.setSelection(TextSelection.near(wrap.doc.resolve(start + 1 + code.length)));
  view.dispatch(wrap.scrollIntoView());
}

function codeFile({ code, language }: PastedCode) {
  const extension = findLanguage(language ?? detectLanguage(code))?.extension ?? 'txt';
  const name = extension === 'dockerfile' ? 'Dockerfile' : `code.${extension}`;
  return new File([code], name, { type: 'text/plain' });
}

function handlePaste(view: EditorView, event: ClipboardEvent) {
  const clipboard = event.clipboardData;
  if (!clipboard || props.locked) return false;
  const text = clipboard.getData('text/plain');
  // A copied table or document carries a picture of itself beside its text; there the text is meant.
  if (clipboard.files.length && !text) {
    emit('files', [...clipboard.files]);
    return true;
  }
  const room = MAX_MESSAGE_LENGTH - storedLength(view.state);
  const isInCode = view.state.selection.$from.parent.type.spec.code;
  const code = isInCode ? null : pastedCode(clipboard);
  if (code) {
    // The fence, the language's name, and the line breaks around the code count too.
    if (code.code.length + 24 > room) emit('files', [codeFile(code)]);
    else insertCode(view, code);
    return true;
  }
  // Fenced code pasted as plain text is still code.
  if (!isInCode && !clipboard.types.includes('text/html') && /^```/m.test(text) && text.length + 24 <= room) {
    const content = parseFences(text);
    editor.commands.insertContent(content);
    return true;
  }
  if (serializeMessage(plainDocument(text)).length <= room) return false;
  // Too long: what fits goes in, as in any text field with a limit.
  let fitting = text.slice(0, Math.max(0, room));
  while (fitting && serializeMessage(plainDocument(fitting)).length > room) fitting = fitting.slice(0, -10);
  if (isInCode) view.dispatch(view.state.tr.insertText(fitting));
  else if (fitting) editor.commands.insertContent(plainDocument(fitting).content!);
  return true;
}

/** Only the fences mean something; the text around them stays as it is. */
function parseFences(text: string): FormatNode[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/^(```[^\n`]*\n[\s\S]*?\n```)[ \t]*$/m)
    .flatMap((part) => {
      const trimmed = part.replace(/^\n|\n$/g, '');
      if (!trimmed) return [];
      return (part.startsWith('```') ? parseMessage(part) : plainDocument(trimmed)).content ?? [];
    });
}

function isInBlock() {
  return ['listItem', 'taskItem', 'blockquote', 'codeBlock'].some((name) => editor.isActive(name));
}

/**
 * Whether Enter should add a line rather than finish the message: with Shift, and on phones, which have no Shift+Enter,
 * inside a list, a quote, or code.
 */
function addsLine(event: KeyboardEvent) {
  return event.key === 'Enter' && (event.shiftKey || (isTouch.value && isInBlock()));
}

const editor = new Editor({
  content: parseMessage(model.value),
  extensions: [...messageExtensions(() => props.placeholder ?? ''), Limits],
  editorProps: {
    attributes: () => ({
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': props.label,
      'data-message-editor': '',
      class: 'harbor-message-editor harbor-formatted outline-none',
      ...(props.locked ? { 'aria-readonly': 'true' } : {}),
      ...props.attributes,
    }),
    handlePaste,
    handleDOMEvents: {
      // The editor library marks every Escape as handled, and a dialog around the field, such as a meeting's chat,
      // then no longer closes with it. It has no use for the key, so it does not get it.
      keydown: (_view, event) => {
        if (event.key !== 'Escape' || event.isComposing) return false;
        if (menuRequested) {
          event.preventDefault();
          closeMenu();
          return true;
        }
        emit('keydown', event);
        return true;
      },
    },
    handleKeyDown: (_view, event) => {
      // Adding a line runs the editor's own Enter, which comes back here.
      if (isAddingLine || event.isComposing) return false;
      emit('keydown', event);
      if (event.defaultPrevented) return true;
      if (!addsLine(event)) return false;
      isAddingLine = true;
      editor.commands.enter();
      isAddingLine = false;
      return true;
    },
  },
  onUpdate: ({ editor: current }) => {
    serialized = serializeMessage(current.getJSON() as FormatNode);
    model.value = serialized;
  },
  onTransaction: ({ editor: current, transaction }) => {
    if (transaction.docChanged) closeMenu();
    const { $head } = current.state.selection;
    emit('caret', $head.parent.textContent, $head.parentOffset);
  },
  onBlur: ({ event }) => {
    // The menu's own link field takes the focus while the menu stays.
    if (!(event.relatedTarget as Element | null)?.closest('[data-format-menu]')) touchMenuOpen.value = false;
    if (!(event.relatedTarget as Element | null)?.closest('[data-format-menu]')) menuRequested = false;
  },
});

const editorRef = shallowRef(editor);

watch(model, (value) => {
  if (value === serialized) return;
  serialized = value;
  isReplacing = true;
  editor.commands.setContent(parseMessage(value), { emitUpdate: false });
  isReplacing = false;
  editor.commands.setTextSelection(editor.view.state.doc.content.size);
});

// ProseMirror reads the attributes only when it renders.
watch(
  () => [props.attributes, props.locked, props.label, props.placeholder],
  () => editor.view.dispatch(editor.view.state.tr),
  { deep: true, flush: 'post' },
);

// A long press selects a word on most phones, but not in an empty field, so the press itself is watched too.
// The browser's own menu would cover the formatting menu, which has its commands.
function onContextMenu(event: MouseEvent) {
  event.preventDefault();
  if (isTouch.value || props.locked || (event as PointerEvent).pointerType === 'touch') return;
  editor.view.focus();
  menuRequested = true;
  editor.view.dispatch(editor.view.state.tr.setMeta(MENU_KEY, 'show'));
  editor.view.dispatch(editor.view.state.tr.setMeta(MENU_KEY, 'updatePosition'));
}

function closeMenu() {
  touchMenuOpen.value = false;
  if (!menuRequested) return;
  menuRequested = false;
  editor.view.dispatch(editor.view.state.tr.setMeta(MENU_KEY, 'hide'));
}

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE = 10;
let press: { timer: number; x: number; y: number } | null = null;

function endPress() {
  if (press) window.clearTimeout(press.timer);
  press = null;
}

function onPointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse') {
    if (event.button === 0) closeMenu();
    return;
  }
  endPress();
  // A tap elsewhere in the text puts the menu away.
  touchMenuOpen.value = false;
  press = {
    x: event.clientX,
    y: event.clientY,
    timer: window.setTimeout(() => {
      press = null;
      touchMenuOpen.value = true;
    }, LONG_PRESS_MS),
  };
}

function onPointerMove(event: PointerEvent) {
  if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_MOVE) endPress();
}

onBeforeUnmount(() => {
  endPress();
  editor.destroy();
});

// The menu floats over everything, but stays inside a dialog or sheet: outside it, a press would close the chat.
const menuContainer = () => editor.view.dom.closest<HTMLElement>('[role="dialog"]') ?? document.body;

function showsSelectionMenu({ state, view, element }: { state: EditorState; view: EditorView; element: HTMLElement }) {
  return (
    !isTouch.value &&
    !props.locked &&
    !(state.selection instanceof NodeSelection) &&
    (menuRequested || !state.selection.empty) &&
    (view.hasFocus() || element.contains(document.activeElement))
  );
}

defineExpose({
  editor: editorRef,
  touchMenuOpen,
  closeMenu,
  addsLine,
  focus: () => editor.commands.focus(),
  /** Puts text in place of the selection. */
  // The view's own state: the editor's reactive copy lags a frame behind, which would undo a quick second insert.
  insertText: (text: string) => editor.view.dispatch(editor.view.state.tr.insertText(text)),
  /** Replaces part of the line with the caret, such as a mention being typed. */
  replaceInLine: (start: number, end: number, text: string) => {
    const lineStart = editor.view.state.selection.$head.start();
    editor.view.dispatch(editor.view.state.tr.insertText(text, lineStart + start, lineStart + end));
    editor.commands.focus();
  },
});
</script>

<template>
  <EditorContent
    v-bind="$attrs"
    :editor="editor"
    @contextmenu="onContextMenu"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="endPress"
    @pointercancel="endPress"
  />
  <BubbleMenu
    :editor="editor"
    :plugin-key="MENU_KEY"
    :append-to="menuContainer"
    :should-show="showsSelectionMenu"
    :options="{ placement: 'top', offset: 8, flip: { padding: 12 }, shift: { padding: 12 } }"
    class="z-[2000]"
  >
    <FormatMenu :editor="editor" @done="closeMenu" />
  </BubbleMenu>
</template>
