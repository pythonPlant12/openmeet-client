import type { CommandProps, Editor } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import {
  Bold,
  Code,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Image,
  ImagePlay,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  RemoveFormatting,
  SquareCode,
  Strikethrough,
  TextQuote,
  Type,
  Underline,
} from 'lucide-vue-next';

/**
 * Cmd+Enter on a Mac and Ctrl+Enter elsewhere send or save a message. Enter alone always adds a line, as on a phone's
 * keyboard, where the send button sends.
 */
export function isSendShortcut(event: KeyboardEvent) {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey);
}

// Every chat command, once: the menu after a slash, the formatting menu, and its search all list these.

export type BlockId =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'taskList'
  | 'bulletList'
  | 'orderedList'
  | 'blockquote'
  | 'codeBlock';
export type MarkId = 'bold' | 'italic' | 'underline' | 'strike' | 'code';
/** Commands the owner of the field carries out, where it offers them. */
export type OwnerAction = 'giphy' | 'file' | 'media';

export type MessageCommand = {
  /** What is typed after the slash. */
  name: string;
  label: string;
  icon: LucideIcon;
  /** Other words the search finds it by. */
  keywords?: string;
} & (
  | { kind: 'block'; id: BlockId }
  | { kind: 'mark'; id: MarkId }
  | { kind: 'link' | 'clear' }
  | { kind: 'owner'; id: OwnerAction }
);

export const BLOCK_COMMANDS = [
  { kind: 'block', id: 'paragraph', name: 'text', label: 'Text', icon: Type, keywords: 'plain paragraph' },
  { kind: 'block', id: 'heading1', name: 'h1', label: 'Heading 1', icon: Heading1, keywords: 'title' },
  { kind: 'block', id: 'heading2', name: 'h2', label: 'Heading 2', icon: Heading2, keywords: 'title' },
  { kind: 'block', id: 'heading3', name: 'h3', label: 'Heading 3', icon: Heading3, keywords: 'title' },
  { kind: 'block', id: 'taskList', name: 'todo', label: 'To-do list', icon: ListTodo, keywords: 'task checkbox' },
  { kind: 'block', id: 'bulletList', name: 'list', label: 'Bulleted list', icon: List, keywords: 'points ul' },
  { kind: 'block', id: 'orderedList', name: 'numbered', label: 'Numbered list', icon: ListOrdered, keywords: 'ol' },
  { kind: 'block', id: 'blockquote', name: 'quote', label: 'Quote', icon: TextQuote },
  { kind: 'block', id: 'codeBlock', name: 'code', label: 'Code block', icon: SquareCode, keywords: 'snippet' },
] as const satisfies MessageCommand[];

export const MARK_COMMANDS = [
  { kind: 'mark', id: 'bold', name: 'bold', label: 'Bold', icon: Bold },
  { kind: 'mark', id: 'italic', name: 'italic', label: 'Italic', icon: Italic },
  { kind: 'mark', id: 'underline', name: 'underline', label: 'Underline', icon: Underline },
  { kind: 'mark', id: 'strike', name: 'strike', label: 'Strikethrough', icon: Strikethrough },
  { kind: 'mark', id: 'code', name: 'inline', label: 'Inline code', icon: Code, keywords: 'monospace' },
] as const satisfies MessageCommand[];

const OWNER_COMMANDS = [
  { kind: 'owner', id: 'giphy', name: 'giphy', label: 'Search GIFs', icon: ImagePlay },
  { kind: 'owner', id: 'file', name: 'file', label: 'Attach file', icon: FileText, keywords: 'upload document' },
  { kind: 'owner', id: 'media', name: 'media', label: 'Send media', icon: Image, keywords: 'photo image video' },
] as const satisfies MessageCommand[];

export interface CommandGroup {
  label: string;
  commands: readonly MessageCommand[];
}

/** All commands, with those of the owner it can carry out. */
export function commandGroups(actions: readonly OwnerAction[] = []): CommandGroup[] {
  return [
    { label: 'Insert', commands: OWNER_COMMANDS.filter((command) => actions.includes(command.id)) },
    { label: 'Type of text', commands: BLOCK_COMMANDS },
    {
      label: 'Style',
      commands: [
        ...MARK_COMMANDS,
        { kind: 'link', name: 'link', label: 'Link', icon: Link, keywords: 'url address' },
        { kind: 'clear', name: 'clear', label: 'Clear formatting', icon: RemoveFormatting, keywords: 'remove' },
      ] as MessageCommand[],
    },
  ].filter((group) => group.commands.length);
}

const searchable = (text: string) => text.toLowerCase().replace(/[\s-]+/g, '');

/** The commands a search finds, the best match first: `/code` means the block before inline code. */
export function findCommands(groups: CommandGroup[], query: string): MessageCommand[] {
  const wanted = searchable(query);
  const rank = ({ name, label, keywords }: MessageCommand) => {
    if (name === wanted) return 0;
    if (name.startsWith(wanted) || searchable(label).startsWith(wanted)) return 1;
    return [name, label, keywords ?? ''].some((text) => searchable(text).includes(wanted)) ? 2 : 3;
  };
  return groups
    .flatMap((group) => group.commands)
    .map((command) => ({ command, rank: rank(command) }))
    .filter((found) => found.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((found) => found.command);
}

const blockIdOf = (node?: ProseMirrorNode | null) =>
  node?.type.name === 'heading' ? `heading${node.attrs.level}` : node?.type.name;

/** The first selected line decides, so selecting everything still counts as the code or list it starts in. */
export function activeBlock({ doc, selection }: Pick<Transaction, 'doc' | 'selection'>) {
  const id = blockIdOf(doc.maybeChild(selection.$from.index(0)));
  return BLOCK_COMMANDS.find((block) => block.id === id) ?? BLOCK_COMMANDS[0];
}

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
const setBlock =
  (id: BlockId) =>
  ({ tr, state }: CommandProps) => {
    if (activeBlock(tr).id === id) return true;
    const { schema } = state;
    const { nodes } = schema;
    const { $from, $to, empty } = tr.selection;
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
    } else if (id.startsWith('heading')) {
      blocks = lines.map((line) => nodes.heading!.create({ level: Number(id.slice(-1)) }, line));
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
    tr.setSelection(empty ? target : TextSelection.between(start.$from, target.$to));
    return true;
  };

/** What stays of a list or quote before and after the line with the caret, once that line is taken out of it. */
function splitAround(
  node: ProseMirrorNode,
  $caret: ResolvedPos,
  depth: number,
): [ProseMirrorNode[], ProseMirrorNode[]] {
  const at = $caret.index(depth);
  const before = node.children.slice(0, at);
  const after = node.children.slice(at + 1);
  const rest = (children: ProseMirrorNode[]) => (children.length ? [node.copy(Fragment.from(children))] : []);
  if (node.type.name === 'blockquote') return [rest(before), rest(after)];
  const item = node.child(at);
  const inItem = $caret.index(depth + 1);
  const followers = item.children.slice(inItem + 1);
  // The line of the item itself: the lists under it follow it.
  if (!inItem) return [rest(before), [...followers, ...rest(after)]];
  const [nestedBefore, nestedAfter] = splitAround(item.child(inItem), $caret, depth + 2);
  const kept = item.copy(Fragment.from([...item.children.slice(0, inItem), ...nestedBefore]));
  return [rest([...before, kept]), [...nestedAfter, ...followers, ...rest(after)]];
}

/**
 * Takes the line out of its list or quote, so a command typed on one item leaves the others alone. The editor's own
 * commands for this only work as the first step of a change.
 */
function liftLine({ tr }: CommandProps, unless?: BlockId) {
  const { $from } = tr.selection;
  // An item's line is two levels inside its list, a quoted line one level inside the quote.
  const quote = $from.depth > 1 && $from.node(-1).type.name === 'blockquote';
  const container = quote ? $from.node(-1) : $from.depth > 2 ? $from.node(-2) : null;
  if (!container || container.type.name === unless) return true;
  const [before, after] = splitAround($from.node(1), $from, 1);
  const start = $from.before(1);
  tr.replaceWith(start, $from.after(1), [...before, $from.parent, ...after]);
  const line = start + before.reduce((size, node) => size + node.nodeSize, 0);
  tr.setSelection(TextSelection.create(tr.doc, line + 1 + $from.parentOffset));
  return true;
}

function clearFormatting({ tr }: CommandProps) {
  const { $from, $to, empty } = tr.selection;
  if (empty) tr.removeMark($from.start(), $from.end()).setStoredMarks([]);
  else tr.removeMark($from.pos, $to.pos);
  return true;
}

/** Puts `/giphy ` on a line of its own, where the search is typed. */
function startGifSearch(props: CommandProps) {
  liftLine(props);
  const { tr, state } = props;
  const { $to } = tr.selection;
  if ($to.depth === 1 && $to.parent.type.name === 'paragraph' && !$to.parent.content.size) {
    tr.insertText('/giphy ');
    return true;
  }
  const at = $to.after(1);
  tr.insert(at, state.schema.nodes.paragraph!.create(null, state.schema.text('/giphy ')));
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1 + '/giphy '.length)));
  return true;
}

/**
 * Carries out a command on the selection. One typed after a slash replaces what was typed and changes only its own
 * line. Links need an address, and files a picker, so for those this only clears the typed text.
 */
export function runCommand(editor: Editor, command: MessageCommand, typed?: { from: number; to: number }) {
  // At once, not a frame later as the chain does, so no key typed right after the choice is lost.
  editor.view.focus();
  const chain = editor.chain().focus();
  if (typed) {
    chain.command(({ tr }) => {
      tr.delete(typed.from, typed.to);
      return true;
    });
  }
  if (command.kind === 'block') {
    if (typed) chain.command((props) => liftLine(props, command.id));
    // Inside a list of the wanted kind there is nothing left to do.
    chain.command((props) => {
      const { $from } = props.tr.selection;
      const isInside = typed && Array.from({ length: $from.depth }, (_, at) => $from.node(at + 1).type.name);
      return isInside && isInside.includes(command.id) ? true : setBlock(command.id)(props);
    });
  } else if (command.kind === 'mark') {
    chain.toggleMark(command.id);
  } else if (command.kind === 'clear') {
    chain.command(clearFormatting);
    if (typed) chain.command((props) => liftLine(props));
    chain.command(setBlock('paragraph'));
  } else if (command.kind === 'owner' && command.id === 'giphy') {
    chain.command(startGifSearch);
  }
  chain.run();
}
