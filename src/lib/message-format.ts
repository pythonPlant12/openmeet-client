// The stored form of a formatted message, and the only place that reads or writes it. It is a small, strict subset of
// Markdown: every line is a block, a backslash escapes a marker, and HTML means nothing. The document is the shape
// Tiptap uses, so the editor and the sent message share it. The server's `formatting.rs` reads the same markers to
// make plain text, so a new marker needs a change there too.
//
//   **bold**  _italic_  ++underline++  ~~strikethrough~~  `code`  [text](https://link)
//   # heading, ## and ### for smaller ones
//   > quote   - bulleted   1. numbered   - [ ] to-do   ```language … ```

export interface FormatMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface FormatNode {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: FormatMark[];
  content?: FormatNode[];
}

/** The most lines of pasted text or code that go into a message; more become a file. */
export const MAX_PASTED_LINES = 2000;
/** The most lines a message may hold, with some for the marks around code. The server enforces the same limits. */
export const MAX_MESSAGE_LINES = MAX_PASTED_LINES + 10;
/** Bounds the size of a message whose lines are very long. */
export const MAX_MESSAGE_LENGTH = 200_000;

// From the outside in, so marks always nest the same way.
const MARKERS = { bold: '**', italic: '_', underline: '++', strike: '~~' } as const;
type SimpleMark = keyof typeof MARKERS;
const SIMPLE_MARKS = Object.keys(MARKERS) as SimpleMark[];
const LISTS = ['bulletList', 'orderedList', 'taskList'];
const INDENT = '  ';

const escapeText = (text: string) => text.replace(/[\\*_`[\]~+]/g, '\\$&');

// Text that would open a block at the start of a line.
const escapeLineStart = (line: string) =>
  line
    .replace(/^(\s*)([>-])/, '$1\\$2')
    .replace(/^(\s*\d+)\. /, '$1\\. ')
    .replace(/^(#{1,3} )/, '\\$1');

/** Only web and mail links are followed; anything else, such as `javascript:`, is not a link. */
export function safeHref(href: unknown) {
  if (typeof href !== 'string') return null;
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(href).protocol) ? href : null;
  } catch {
    return null;
  }
}

// A bracket or space in the address would end the link early.
const linkOf = (node: FormatNode) =>
  safeHref(node.marks?.find((mark) => mark.type === 'link')?.attrs?.href)?.replace(
    /[()\s]/g,
    (character) => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`,
  ) ?? null;

const hasMark = (node: FormatNode, type: string) => !!node.marks?.some((mark) => mark.type === type);

function codeSpan(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  // A space keeps a backtick at either end apart from the marker.
  const pad = /^[` ]|[` ]$/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function serializeInline(nodes: FormatNode[] = []) {
  let line = '';
  let link: string | null = null;
  let open: SimpleMark[] = [];
  const close = (keep: number) => {
    for (const mark of open.slice(keep).reverse()) line += MARKERS[mark];
    open = open.slice(0, keep);
  };
  for (const node of nodes) {
    if (node.type !== 'text' || !node.text) continue;
    const href = linkOf(node);
    if (href !== link) {
      close(0);
      if (link) line += `](${link})`;
      if (href) line += '[';
      link = href;
    }
    const wanted = SIMPLE_MARKS.filter((mark) => hasMark(node, mark));
    const shared = open.findIndex((mark, index) => wanted[index] !== mark);
    close(shared < 0 ? open.length : shared);
    for (const mark of wanted.slice(open.length)) {
      line += MARKERS[mark];
      open.push(mark);
    }
    line += hasMark(node, 'code') ? codeSpan(node.text) : escapeText(node.text);
  }
  close(0);
  return link ? `${line}](${link})` : line;
}

function serializeList(list: FormatNode, depth: number): string[] {
  let number = Number(list.attrs?.start ?? 1);
  return (list.content ?? []).flatMap((item) =>
    (item.content ?? []).flatMap((child) => {
      if (LISTS.includes(child.type)) return serializeList(child, depth + 1);
      const marker =
        list.type === 'orderedList'
          ? `${number++}. `
          : list.type === 'taskList'
            ? `- [${item.attrs?.checked ? 'x' : ' '}] `
            : '- ';
      return [`${INDENT.repeat(depth)}${marker}${serializeInline(child.content)}`];
    }),
  );
}

function serializeBlock(node: FormatNode): string[] {
  if (LISTS.includes(node.type)) return serializeList(node, 0);
  if (node.type === 'blockquote') {
    return (node.content ?? []).map((child) => `> ${serializeInline(child.content)}`);
  }
  if (node.type === 'codeBlock') {
    const code = (node.content ?? []).map((child) => child.text ?? '').join('');
    const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((run) => run[0].length));
    const fence = '`'.repeat(longest + 1);
    return [`${fence}${node.attrs?.language ?? ''}`, ...code.split('\n'), fence];
  }
  if (node.type === 'heading') {
    const line = serializeInline(node.content);
    // A heading that says nothing yet is an empty line.
    return [line && `${'#'.repeat(Number(node.attrs?.level ?? 1))} ${line}`];
  }
  return [escapeLineStart(serializeInline(node.content))];
}

/** The document in its stored form. */
export function serializeMessage(doc: FormatNode) {
  return (doc.content ?? []).flatMap(serializeBlock).join('\n');
}

function parseInline(source: string): FormatNode[] {
  const nodes: FormatNode[] = [];
  const active = new Set<SimpleMark>();
  let text = '';
  const marks = (extra: FormatMark[] = []) => [
    ...SIMPLE_MARKS.filter((mark) => active.has(mark)).map((type) => ({ type }) as FormatMark),
    ...extra,
  ];
  const push = (value: string, extra?: FormatMark[]) => {
    if (!value) return;
    const all = marks(extra);
    nodes.push(all.length ? { type: 'text', text: value, marks: all } : { type: 'text', text: value });
  };
  const flush = () => {
    push(text);
    text = '';
  };

  // What found no end once has none further on either. Without this, a long line of unfinished marks takes minutes.
  const unclosedRuns = new Set<number>();
  let noLinkBefore = 0;
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const escaped = /^\\([!-/:-@[-`{-~])/.exec(rest);
    if (escaped) {
      text += escaped[1];
      index += 2;
      continue;
    }
    const run = /^`*/.exec(rest)![0].length;
    const code = run && !unclosedRuns.has(run) ? /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/.exec(rest) : null;
    if (code) {
      flush();
      const padded = /^ ([\s\S]*[\s\S]) $/.exec(code[2]!);
      push(padded ? padded[1]! : code[2]!, [{ type: 'code' }]);
      index += code[0].length;
      continue;
    }
    if (run) {
      unclosedRuns.add(run);
      text += source.slice(index, index + run);
      index += run;
      continue;
    }
    const mayBeLink = rest[0] === '[' && index >= noLinkBefore;
    const link = mayBeLink ? /^\[((?:\\.|[^\]\\])*)\]\(([^)\s]{1,4000})\)/.exec(rest) : null;
    const href = link && safeHref(link[2]);
    if (link && href) {
      flush();
      for (const node of parseInline(link[1]!)) {
        nodes.push({ ...node, marks: [...marks(), ...(node.marks ?? []), { type: 'link', attrs: { href } }] });
      }
      index += link[0].length;
      continue;
    }
    if (mayBeLink) noLinkBefore = index + /^(?:\\.|[^\]\\])*/.exec(rest)![0].length;
    const mark = SIMPLE_MARKS.find((type) => rest.startsWith(MARKERS[type]));
    if (mark) {
      flush();
      if (!active.delete(mark)) active.add(mark);
      index += MARKERS[mark].length;
      continue;
    }
    text += source[index];
    index += 1;
  }
  flush();
  return nodes;
}

function paragraph(source: string): FormatNode {
  const content = parseInline(source);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

interface ListLine {
  depth: number;
  type: string;
  checked: boolean;
  start: number;
  text: string;
}

function listLine(line: string): ListLine | null {
  const match = /^(\s*)(?:(\d{1,9})\.|-(?: \[([ xX])\])?)(?: |$)(.*)$/.exec(line);
  if (!match) return null;
  return {
    depth: Math.floor(match[1]!.length / INDENT.length),
    type: match[2] ? 'orderedList' : match[3] ? 'taskList' : 'bulletList',
    checked: match[3]?.toLowerCase() === 'x',
    start: Number(match[2] ?? 1),
    text: match[4]!,
  };
}

function buildLists(lines: ListLine[]): FormatNode[] {
  const lists: FormatNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const first = lines[index]!;
    const list: FormatNode = { type: first.type, content: [] };
    if (first.type === 'orderedList') list.attrs = { start: first.start };
    while (index < lines.length && lines[index]!.type === first.type && lines[index]!.depth <= first.depth) {
      const line = lines[index]!;
      index += 1;
      const nested: ListLine[] = [];
      while (index < lines.length && lines[index]!.depth > first.depth) nested.push(lines[index++]!);
      const item: FormatNode = {
        type: first.type === 'taskList' ? 'taskItem' : 'listItem',
        content: [paragraph(line.text), ...buildLists(nested)],
      };
      if (first.type === 'taskList') item.attrs = { checked: line.checked };
      list.content!.push(item);
    }
    lists.push(list);
  }
  return lists;
}

/** Reads the stored form. Anything malformed is kept as text, so no message fails to show. */
export function parseMessage(source: string): FormatNode {
  const lines = source.split('\n');
  const content: FormatNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const fence = /^(`{3,})([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      // An unfinished block runs to the end.
      let end = lines.findIndex(
        (other, at) => at > index && /^`+\s*$/.test(other) && other.trim().length >= fence[1]!.length,
      );
      if (end < 0) end = lines.length;
      const code = lines.slice(index + 1, end).join('\n');
      const block: FormatNode = { type: 'codeBlock', attrs: { language: fence[2] || null } };
      if (code) block.content = [{ type: 'text', text: code }];
      content.push(block);
      index = end + 1;
      continue;
    }
    if (line.startsWith('>')) {
      const quoted: FormatNode[] = [];
      while (index < lines.length && lines[index]!.startsWith('>'))
        quoted.push(paragraph(lines[index++]!.replace(/^> ?/, '')));
      content.push({ type: 'blockquote', content: quoted });
      continue;
    }
    const items: ListLine[] = [];
    for (let item = listLine(line); item; item = index < lines.length ? listLine(lines[index]!) : null) {
      items.push(item);
      index += 1;
    }
    if (items.length) {
      content.push(...buildLists(items));
      continue;
    }
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    content.push(
      heading ? { ...paragraph(heading[2]!), type: 'heading', attrs: { level: heading[1]!.length } } : paragraph(line),
    );
    index += 1;
  }
  return { type: 'doc', content };
}

/** The document for text that was typed or pasted without formatting. */
export function plainDocument(text: string): FormatNode {
  return {
    type: 'doc',
    content: text
      .split(/\r?\n/)
      .map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
}

function nodeText(node: FormatNode): string {
  if (node.text !== undefined) return node.text;
  const inline = ['paragraph', 'heading', 'codeBlock'].includes(node.type);
  return (node.content ?? []).map(nodeText).join(inline ? '' : '\n');
}

/** The message without any formatting, for copying, searching, and commands. */
export function messageText(source: string) {
  return nodeText(parseMessage(source));
}

/** Whether the message says nothing, such as an empty list. */
export function isBlankMessage(source: string) {
  return !messageText(source).trim();
}

/** What a stored message says, without formatting, as quotes and copies show it. */
export function plainContent(message: { content: string; formatted?: boolean }) {
  return message.formatted ? messageText(message.content) : message.content;
}

function hasFormatting(node: FormatNode): boolean {
  if (node.marks?.length) return true;
  if (!['doc', 'paragraph', 'text'].includes(node.type)) return true;
  return !!node.content?.some(hasFormatting);
}

export interface MessageBody {
  content: string;
  formatted: boolean;
}

/**
 * What to send for the editor's text. A message without any formatting goes out as plain text, exactly as typed, so
 * it needs no markers and older apps show it correctly.
 */
export function messageBody(source: string, languageOf?: (code: string) => string): MessageBody {
  const doc = parseMessage(source.trim());
  for (const node of doc.content ?? []) {
    if (node.type === 'codeBlock' && !node.attrs?.language && languageOf) {
      node.attrs = { ...node.attrs, language: languageOf(nodeText(node)) };
    }
  }
  return hasFormatting(doc)
    ? { content: serializeMessage(doc), formatted: true }
    : { content: nodeText(doc).trim(), formatted: false };
}

/** The editor's text for a stored message. */
export function editorSource(message: { content: string; formatted?: boolean }) {
  return message.formatted ? message.content : serializeMessage(plainDocument(message.content));
}

/** The text to look for links in: the plain text, then the addresses of links that show other text. */
export function linkSearchText(doc: FormatNode) {
  const hrefs: string[] = [];
  const text: string[] = [];
  const visit = (node: FormatNode) => {
    // An address inside code is part of the code, not a link.
    if (node.type === 'codeBlock' || hasMark(node, 'code')) return;
    const href = node.marks?.find((mark) => mark.type === 'link')?.attrs?.href;
    if (typeof href === 'string') hrefs.push(href);
    else if (node.text) text.push(node.text);
    node.content?.forEach(visit);
    if (node.type === 'paragraph' || node.type === 'heading') text.push('\n');
  };
  visit(doc);
  return [text.join(''), ...hrefs].join(' ');
}
