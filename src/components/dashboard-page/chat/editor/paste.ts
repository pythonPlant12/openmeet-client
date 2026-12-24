import { findLanguage } from '@/lib/code-highlight';

export interface PastedCode {
  code: string;
  /** The language the source named, when we know it. */
  language: string | null;
  /** A piece of code within a line, such as a copied function name. */
  inline: boolean;
}

function languageFromClasses(element: Element) {
  const classes = [element, ...element.querySelectorAll('[class]')].flatMap((item) => [...item.classList]);
  for (const name of classes) {
    const language = /^(?:language|lang|highlight-source)-(.+)$/.exec(name)?.[1];
    const known = findLanguage(language);
    if (known) return known.id;
  }
  return null;
}

/**
 * The code in the clipboard, or null when the source does not mark its text as code: VS Code says so itself, and a
 * page does when everything copied sits in a `pre` or `code` element. Text that only looks like code stays text.
 */
export function pastedCode(clipboard: Pick<DataTransfer, 'getData' | 'types'>): PastedCode | null {
  const code = clipboard.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!code.trim()) return null;
  if (clipboard.types.includes('vscode-editor-data')) {
    let mode: string | null = null;
    try {
      mode = JSON.parse(clipboard.getData('vscode-editor-data')).mode ?? null;
    } catch {
      // The marker alone says it is code; the language is then detected.
    }
    // Prose written in an editor is still prose.
    if (mode === 'markdown' || mode === 'plaintext') return null;
    return { code, language: findLanguage(mode)?.id ?? null, inline: false };
  }
  const html = clipboard.getData('text/html');
  if (!html) return null;
  // A parsed document runs no scripts and loads nothing.
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const element = body.querySelector('pre') ?? body.querySelector('code');
  const withoutSpace = (text: string | null) => (text ?? '').replace(/\s/g, '');
  if (!element || withoutSpace(element.textContent) !== withoutSpace(body.textContent)) return null;
  return {
    code,
    language: languageFromClasses(element),
    inline: element.tagName === 'CODE' && !element.closest('pre') && !code.includes('\n'),
  };
}
