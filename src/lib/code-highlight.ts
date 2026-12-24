// Languages, detection, and colours for code in messages. Only the listed languages are bundled.
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import lua from 'highlight.js/lib/languages/lua';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';

import { type MessageBody, messageBody } from '@/lib/message-format';

export interface CodeLanguage {
  id: string;
  name: string;
  /** The extension of a file with code in this language. */
  extension: string;
  /** Other names that editors and pages use for it. */
  aliases?: string[];
}

export const PLAIN_TEXT = 'plaintext';

export const CODE_LANGUAGES: CodeLanguage[] = [
  { id: PLAIN_TEXT, name: 'Plain text', extension: 'txt', aliases: ['text', 'plain'] },
  { id: 'bash', name: 'Bash', extension: 'sh', aliases: ['shell', 'shellscript', 'zsh', 'console'] },
  { id: 'c', name: 'C', extension: 'c' },
  { id: 'cpp', name: 'C++', extension: 'cpp', aliases: ['c++'] },
  { id: 'csharp', name: 'C#', extension: 'cs', aliases: ['c#'] },
  { id: 'css', name: 'CSS', extension: 'css' },
  { id: 'diff', name: 'Diff', extension: 'diff', aliases: ['patch'] },
  { id: 'dockerfile', name: 'Dockerfile', extension: 'dockerfile', aliases: ['docker'] },
  { id: 'go', name: 'Go', extension: 'go', aliases: ['golang'] },
  { id: 'xml', name: 'HTML / XML', extension: 'html', aliases: ['html', 'svg', 'vue', 'svelte'] },
  { id: 'java', name: 'Java', extension: 'java' },
  { id: 'javascript', name: 'JavaScript', extension: 'js', aliases: ['jsx', 'javascriptreact', 'mjs', 'cjs'] },
  { id: 'json', name: 'JSON', extension: 'json', aliases: ['jsonc'] },
  { id: 'kotlin', name: 'Kotlin', extension: 'kt' },
  { id: 'lua', name: 'Lua', extension: 'lua' },
  { id: 'markdown', name: 'Markdown', extension: 'md' },
  { id: 'php', name: 'PHP', extension: 'php' },
  { id: 'python', name: 'Python', extension: 'py' },
  { id: 'ruby', name: 'Ruby', extension: 'rb' },
  { id: 'rust', name: 'Rust', extension: 'rs' },
  { id: 'scss', name: 'SCSS', extension: 'scss', aliases: ['sass', 'less'] },
  { id: 'sql', name: 'SQL', extension: 'sql', aliases: ['postgres', 'mysql'] },
  { id: 'swift', name: 'Swift', extension: 'swift' },
  { id: 'ini', name: 'TOML / INI', extension: 'toml', aliases: ['toml', 'properties'] },
  { id: 'typescript', name: 'TypeScript', extension: 'ts', aliases: ['tsx', 'typescriptreact', 'mts', 'cts'] },
  { id: 'yaml', name: 'YAML', extension: 'yml', aliases: ['yaml'] },
];

const lowlight = createLowlight({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  lua,
  markdown,
  php,
  plaintext,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
});

// Prose matches these grammars too easily, so they are only ever picked by hand or named by the source.
const DETECTABLE = CODE_LANGUAGES.map((language) => language.id).filter(
  (id) => ![PLAIN_TEXT, 'markdown', 'ini', 'diff', 'scss', 'yaml'].includes(id),
);
// Below this, the guess is often wrong; plain text is better than wrong colours.
const MIN_RELEVANCE = 5;

/** The language with this name, alias, or extension, or null when it is not one we know. */
export function findLanguage(name: string | null | undefined): CodeLanguage | null {
  const wanted = name?.toLowerCase();
  if (!wanted) return null;
  return (
    CODE_LANGUAGES.find((language) => language.id === wanted) ??
    CODE_LANGUAGES.find((language) => language.extension === wanted || language.aliases?.includes(wanted)) ??
    null
  );
}

// The grammars barely tell a query from a sentence, but these openings do.
const SQL_STATEMENT =
  /^\s*(?:select\b[\s\S]+\bfrom\s+[\w"`.]+|insert\s+into\s|update\s+[\w"`.]+\s+set\s|delete\s+from\s|(?:create|alter|drop)\s+(?:table|index|view)\s)[\s\S]*(?:[;=(*]|\b(?:where|join|limit)\b)/i;

function isJson(code: string) {
  if (!/^\s*[[{]/.test(code)) return false;
  try {
    JSON.parse(code);
    return true;
  } catch {
    return false;
  }
}

// The guess tries every grammar at each change, so it reads only the start of long code.
const DETECTION_CHARS = 5000;
// Beyond this, colouring the whole code again at each key press makes typing lag.
const MAX_EDITOR_HIGHLIGHT_CHARS = 20_000;

/** The language the code is written in, or null when there is no confident guess. */
export function detectLanguage(source: string): string | null {
  if (isJson(source)) return 'json';
  const code = source.slice(0, DETECTION_CHARS);
  if (SQL_STATEMENT.test(code)) return 'sql';
  const { data } = lowlight.highlightAuto(code, { subset: DETECTABLE });
  return data?.language && (data.relevance ?? 0) >= MIN_RELEVANCE ? data.language : null;
}

/** What the editor highlights with: code without a chosen language uses the same detection as a sent message. */
export const editorLowlight = {
  ...lowlight,
  highlight: (language: string, code: string) =>
    lowlight.highlight(code.length > MAX_EDITOR_HIGHLIGHT_CHARS ? PLAIN_TEXT : language, code),
  highlightAuto: (code: string) =>
    lowlight.highlight(
      code.length > MAX_EDITOR_HIGHLIGHT_CHARS ? PLAIN_TEXT : (detectLanguage(code) ?? PLAIN_TEXT),
      code,
    ),
};

export interface CodeToken {
  text: string;
  className: string;
}

type HighlightNode = ReturnType<typeof lowlight.highlight>['children'][number];

/** The code in coloured pieces. A language we do not know shows without colours. */
export function highlightCode(code: string, language: string | null | undefined): CodeToken[] {
  const tokens: CodeToken[] = [];
  const visit = (node: HighlightNode, classes: string[]) => {
    if (node.type === 'text') tokens.push({ text: node.value, className: classes.join(' ') });
    if (node.type !== 'element') return;
    const own = node.properties.className;
    node.children.forEach((child) =>
      visit(child as HighlightNode, [...classes, ...(Array.isArray(own) ? own.map(String) : [])]),
    );
  };
  lowlight.highlight(findLanguage(language)?.id ?? PLAIN_TEXT, code).children.forEach((child) => visit(child, []));
  return tokens;
}

/**
 * What to send for the editor's text. Code whose language the sender left to us goes out with the detected one, so
 * everyone sees the same.
 */
export function composeMessage(source: string): MessageBody {
  return messageBody(source, (code) => detectLanguage(code) ?? PLAIN_TEXT);
}
