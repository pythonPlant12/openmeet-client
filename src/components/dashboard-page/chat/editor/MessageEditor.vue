<script setup lang="ts">
import { Extension, posToDOMRect } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { Editor, EditorContent } from '@tiptap/vue-3';
import { BubbleMenu } from '@tiptap/vue-3/menus';
import { useEventListener, useMediaQuery } from '@vueuse/core';
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';

import { detectLanguage, findLanguage } from '@/lib/code-highlight';
import {
  type FormatNode,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_LINES,
  MAX_PASTED_LINES,
  parseMessage,
  plainDocument,
  serializeMessage,
} from '@/lib/message-format';

import FormatMenu from './FormatMenu.vue';
import SlashMenu from './SlashMenu.vue';
import { type MessageCommand, type OwnerAction, commandGroups, findCommands, runCommand } from './commands';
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
  /** The owner takes files, so a paste too long for the message becomes one. Without it, what fits goes in. */
  takesFiles?: boolean;
  /** Commands beyond formatting that the owner carries out. */
  actions?: readonly OwnerAction[];
  /** Attributes of the field, such as the ARIA state of a suggestions menu. */
  attributes?: Record<string, string>;
}>();
const emit = defineEmits<{
  (event: 'keydown', keyboard: KeyboardEvent): void;
  /** Files from the clipboard, or code too long for a message. */
  (event: 'files', files: File[]): void;
  /** The text of the line with the caret, and the caret's place in it. Empty in code. */
  (event: 'caret', line: string, offset: number): void;
  (event: 'action', action: OwnerAction): void;
}>();
const model = defineModel<string>({ required: true });

const isTouch = useMediaQuery('(pointer: coarse)');
// On touch screens a long press opens the formatting menu; the owner of the field places it, away from the system's
// own Cut, Copy, and Paste bubble.
const touchMenuOpen = ref(false);
// A right-click opens the menu without a selection too.
const MENU_KEY = 'formatMenu';
let menuRequested = false;
// The menu points at the selection, but its own commands, such as Select all, change that selection. From the first
// press in the menu it keeps its place, so it never moves from under the pointer, until the person is back in the text.
let isMenuHeld = false;
let menuAnchor = new DOMRect();
let serialized = model.value;
let isReplacing = false;
let isAddingLine = false;

// A line that starts with a slash offers the commands. `from` is the slash, `to` the caret.
const slash = shallowRef<{ from: number; to: number; query: string } | null>(null);
const slashView = ref<'commands' | 'link' | null>(null);
const slashMenu = ref<InstanceType<typeof SlashMenu> | null>(null);
// Put away with Escape or a press elsewhere, it stays away until the slash is gone.
let isSlashDismissed = false;
let slashAnchor = 0;
const groups = computed(() => commandGroups(props.actions));

const fieldAttributes = computed<Record<string, string>>(() => {
  if (slashView.value !== 'commands') return props.attributes ?? {};
  const option = slashMenu.value?.activeOption;
  return {
    ...props.attributes,
    'aria-expanded': 'true',
    'aria-controls': 'chat-command-menu',
    ...(option ? { 'aria-activedescendant': option } : {}),
  };
});

// Code is written as is: no command, mention, or formatting menu opens for it.
function isInCodeBlock({ selection: { $from, $to } }: EditorState) {
  return $from.sameParent($to) && !!$from.parent.type.spec.code;
}

function isInCode(state: EditorState) {
  const { $from } = state.selection;
  const inline = state.schema.marks.code!;
  return isInCodeBlock(state) || !!inline.isInSet(state.storedMarks ?? $from.marks());
}

const isCodeBlockPress = (event: Event) => !!(event.target as Element | null)?.closest('.harbor-code');

function typedCommand(state: EditorState) {
  const { $from, empty } = state.selection;
  if (!empty || isInCode(state) || !['paragraph', 'heading'].includes($from.parent.type.name)) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset);
  // After its name, the GIF command takes words to search for.
  if (!before.startsWith('/') || /^\/giphy\s/i.test(before)) return null;
  return { from: $from.start(), to: $from.pos, query: before.slice(1) };
}

function followSlash(state: EditorState, isTyping: boolean) {
  const typed = isReplacing ? null : typedCommand(state);
  slash.value = typed;
  if (slashView.value === 'link') return;
  if (!typed) {
    isSlashDismissed = false;
    slashView.value = null;
    return;
  }
  // Text such as a path matches nothing and goes on as text. The search field stays under a search without results.
  const isSearching = !!document.activeElement?.closest('[data-slash-menu]');
  const matches = findCommands(groups.value, typed.query).length > 0;
  if (isSlashDismissed || !(matches || isSearching)) slashView.value = null;
  else if (isTyping) {
    slashAnchor = typed.from;
    slashView.value = 'commands';
    touchMenuOpen.value = false;
  }
}

const slashQuery = computed({
  get: () => slash.value?.query ?? '',
  set: (query) => {
    if (slash.value) editor.view.dispatch(editor.view.state.tr.insertText(query, slash.value.from + 1, slash.value.to));
    // A GIF search goes on in the message.
    if (!slashView.value) editor.commands.focus();
  },
});

function closeSlashMenu() {
  isSlashDismissed = slashView.value === 'commands';
  slashView.value = null;
}

function runSlashCommand(command: MessageCommand) {
  const typed = slash.value;
  if (!typed) return;
  slashView.value = command.kind === 'link' ? 'link' : null;
  runCommand(editor, command, typed);
  if (command.kind === 'owner') emit('action', command.id);
}

interface MessageSize {
  length: number;
  lines: number;
}

function storedSize(node: ProseMirrorNode): MessageSize {
  const doc = node.toJSON() as FormatNode;
  // Sending names the language of code that has none, which takes some of the length.
  const unnamed = (doc.content ?? []).filter((node) => node.type === 'codeBlock' && !node.attrs?.language).length;
  const source = serializeMessage(doc);
  return { length: source.length + unnamed * 12, lines: lineCount(source) };
}

const lineCount = (text: string) => text.split(/\r\n?|\n/).length;
const isWithinLimits = ({ length, lines }: MessageSize) => length <= MAX_MESSAGE_LENGTH && lines <= MAX_MESSAGE_LINES;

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
          const after = storedSize(transaction.doc);
          if (isWithinLimits(after)) return true;
          const before = storedSize(state.doc);
          return after.length <= before.length && after.lines <= before.lines;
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
  const block = schema.nodes.codeBlock!.create({ language }, schema.text(code));
  insert.replaceWith(start, isEmptyLine ? start + $from.parent.nodeSize : start, lines);
  // As text, code full of markers takes more room than as code. Without that room it goes in as code at once.
  if (!isWithinLimits(storedSize(insert.doc))) {
    const direct = view.state.tr;
    if (insert.steps.length > 1) direct.deleteSelection();
    direct.replaceWith(start, isEmptyLine ? start + $from.parent.nodeSize : start, block);
    direct.setSelection(TextSelection.near(direct.doc.resolve(start + 1 + code.length)));
    view.dispatch(direct.scrollIntoView());
    return;
  }
  const before = view.state.doc;
  view.dispatch(insert);
  if (view.state.doc === before) return;
  const size = lines.reduce((sum, line) => sum + line.nodeSize, 0);
  const wrap = closeHistory(view.state.tr);
  wrap.replaceWith(start, start + size, block);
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
  // What is selected makes way for the paste.
  const kept = storedSize(view.state.tr.deleteSelection().doc);
  const pastedLines = lineCount(text.replace(/\s+$/, ''));
  const fits = (length: number) =>
    pastedLines <= MAX_PASTED_LINES &&
    isWithinLimits({ length: kept.length + length, lines: kept.lines + pastedLines + 2 });
  const { parent } = view.state.selection.$from;
  const isInCode = parent.type.spec.code;
  const code = isInCode ? null : pastedCode(clipboard);
  // The fence, the language's name, and the line breaks around the code count too.
  if (code && fits(code.code.length + 24)) {
    insertCode(view, code);
    return true;
  }
  if (code && props.takesFiles) {
    emit('files', [codeFile(code)]);
    return true;
  }
  // Fenced code pasted as plain text is still code.
  if (!isInCode && !clipboard.types.includes('text/html') && /^```/m.test(text) && fits(text.length + 24)) {
    const content = parseFences(text);
    editor.commands.insertContent(content);
    return true;
  }
  // Inside code the text needs no escapes.
  const lengthOf = (part: string) => (isInCode ? part.length : serializeMessage(plainDocument(part)).length);
  if (fits(lengthOf(text))) return false;
  if (props.takesFiles) {
    const language = isInCode ? parent.attrs.language : null;
    emit('files', [codeFile({ code: text.replace(/\r\n?/g, '\n'), language, inline: false })]);
    return true;
  }
  // Too long: what fits goes in, as in any text field with a limit.
  const room = Math.max(0, MAX_MESSAGE_LENGTH - kept.length);
  const lineRoom = Math.max(0, MAX_MESSAGE_LINES - kept.lines);
  let fitting = text
    .split(/\r\n?|\n/)
    .slice(0, lineRoom)
    .join('\n')
    .slice(0, room);
  // An escape at most doubles a character, so this never cuts more than needed.
  for (let excess = lengthOf(fitting) - room; excess > 0; excess = lengthOf(fitting) - room) {
    fitting = fitting.slice(0, -Math.ceil(excess / 2));
  }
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
      ...fieldAttributes.value,
    }),
    handlePaste,
    // `/h1 Title` works without choosing from the menu: the space after the name of a format applies it.
    handleTextInput: (_view, _from, _to, text) => {
      if (text !== ' ' || slashView.value !== 'commands') return false;
      const command = findCommands(groups.value, slashQuery.value)[0];
      if (command?.name !== slashQuery.value.toLowerCase()) return false;
      if (command.kind !== 'block' && command.kind !== 'mark') return false;
      runSlashCommand(command);
      return true;
    },
    handleDOMEvents: {
      // The editor library marks every Escape as handled, and a dialog around the field, such as a meeting's chat,
      // then no longer closes with it. It has no use for the key, so it does not get it.
      keydown: (_view, event) => {
        if (event.key !== 'Escape' || event.isComposing) return false;
        if (slashView.value) {
          event.preventDefault();
          // Only the menu closes, not a dialog or an edit around the field.
          event.stopPropagation();
          closeSlashMenu();
          return true;
        }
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
      isMenuHeld = false;
      // Adding a line runs the editor's own Enter, which comes back here.
      if (isAddingLine || event.isComposing) return false;
      if (slashView.value === 'commands' && slashMenu.value?.handleKey(event)) return true;
      emit('keydown', event);
      if (event.defaultPrevented) return true;
      if (event.key !== 'Enter') return false;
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
    followSlash(current.view.state, transaction.docChanged);
    const { $head } = current.state.selection;
    if (isInCode(current.state)) emit('caret', '', 0);
    else emit('caret', $head.parent.textContent, $head.parentOffset);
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
  editor.commands.setTextSelection(editor.view.state.doc.content.size);
  isReplacing = false;
});

// ProseMirror reads the attributes only when it renders.
watch(
  () => [fieldAttributes.value, props.locked, props.label, props.placeholder],
  () => editor.view.dispatch(editor.view.state.tr),
  { deep: true, flush: 'post' },
);

// A long press selects a word on most phones, but not in an empty field, so the press itself is watched too.
// The browser's own menu would cover the formatting menu, which has its commands.
function onContextMenu(event: MouseEvent) {
  if (isCodeBlockPress(event)) {
    // The system's own menu, for its Copy and Paste; a message around the field would put its menu in the way.
    event.stopPropagation();
    closeMenu();
    return;
  }
  event.preventDefault();
  if (isTouch.value || props.locked || (event as PointerEvent).pointerType === 'touch') return;
  editor.view.focus();
  closeSlashMenu();
  menuRequested = true;
  isMenuHeld = false;
  editor.view.dispatch(editor.view.state.tr.setMeta(MENU_KEY, 'show'));
  placeMenu();
}

function menuReference() {
  if (!isMenuHeld) {
    const { from, to } = editor.view.state.selection;
    const selected = posToDOMRect(editor.view, from, to);
    // Text scrolled out of the field is no place for the menu.
    const field = (editor.view.dom.parentElement ?? editor.view.dom).getBoundingClientRect();
    const within = (y: number) => Math.min(Math.max(y, field.top), field.bottom);
    const top = within(selected.top);
    menuAnchor = new DOMRect(selected.left, top, selected.width, within(selected.bottom) - top);
  }
  const anchor = menuAnchor;
  return { getBoundingClientRect: () => anchor, getClientRects: () => [anchor] };
}

function holdMenu() {
  isMenuHeld = true;
}

function releaseMenu() {
  isMenuHeld = false;
}

function placeMenu() {
  editor.view.dispatch(editor.view.state.tr.setMeta(MENU_KEY, 'updatePosition'));
}

// The place it kept may be gone in a window of another size.
useEventListener(window, 'resize', releaseMenu);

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
  isMenuHeld = false;
  if (event.pointerType === 'mouse') {
    if (event.button === 0) closeMenu();
    return;
  }
  endPress();
  // A tap elsewhere in the text puts the menu away.
  touchMenuOpen.value = false;
  if (isCodeBlockPress(event)) return;
  press = {
    x: event.clientX,
    y: event.clientY,
    timer: window.setTimeout(() => {
      press = null;
      closeSlashMenu();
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

// Each time the menu opens it starts at its first view.
const menuSession = ref(0);
function onMenuHide() {
  releaseMenu();
  menuSession.value += 1;
}

// The menu floats over everything, but stays inside a dialog or sheet: outside it, a press would close the chat.
const menuContainer = () => editor.view.dom.closest<HTMLElement>('[role="dialog"]') ?? document.body;

function showsSelectionMenu({ state, view, element }: { state: EditorState; view: EditorView; element: HTMLElement }) {
  return (
    !isTouch.value &&
    !props.locked &&
    !(state.selection instanceof NodeSelection) &&
    (menuRequested || (!state.selection.empty && !isInCodeBlock(state))) &&
    (view.hasFocus() || element.contains(document.activeElement))
  );
}

defineExpose({
  editor: editorRef,
  touchMenuOpen,
  closeMenu,
  focus: () => editor.commands.focus(),
  /** Moves the caret to the end of the first line that starts with the text. */
  focusLine: (start: string) => {
    let end: number | null = null;
    editor.view.state.doc.forEach((node, offset) => {
      if (end === null && node.textContent.startsWith(start)) end = offset + node.nodeSize - 1;
    });
    if (end !== null) editor.chain().setTextSelection(end).focus().run();
  },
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
    :get-referenced-virtual-element="menuReference"
    :options="{
      placement: 'top',
      offset: 8,
      flip: { padding: 12 },
      shift: { padding: 12, crossAxis: true },
      onHide: onMenuHide,
    }"
    class="z-[2000]"
  >
    <FormatMenu
      :key="menuSession"
      :editor="editor"
      :actions="actions"
      @pointerdown.capture="holdMenu"
      @done="closeMenu"
      @resize="placeMenu"
      @action="(action) => emit('action', action)"
    />
  </BubbleMenu>
  <SlashMenu
    v-if="slashView"
    ref="slashMenu"
    v-model:query="slashQuery"
    :editor="editor"
    :groups="groups"
    :view="slashView"
    :container="menuContainer()"
    :anchor="() => posToDOMRect(editor.view, slashAnchor, slashAnchor)"
    @select="runSlashCommand"
    @close="closeSlashMenu"
  />
</template>
