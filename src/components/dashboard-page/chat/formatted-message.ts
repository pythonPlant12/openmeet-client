import { type FunctionalComponent, type VNodeChild, h } from 'vue';

import { type FormatNode, safeHref } from '@/lib/message-format';
import { splitMessageLinks } from '@/lib/message-links';

import CodeBlock from './CodeBlock.vue';

const MARK_TAGS: Record<string, string> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code' };

function link(href: string, children: VNodeChild) {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, [children]);
}

function renderText(node: FormatNode): VNodeChild {
  const marks = node.marks ?? [];
  const href = safeHref(marks.find((mark) => mark.type === 'link')?.attrs?.href);
  const isCode = marks.some((mark) => mark.type === 'code');
  // Addresses typed as text are links too, as in plain messages.
  let content: VNodeChild =
    href || isCode
      ? node.text
      : splitMessageLinks(node.text ?? '').map((part) =>
          part.kind === 'link' ? link(part.href, part.text) : part.text,
        );
  for (const mark of [...marks].reverse()) {
    const tag = MARK_TAGS[mark.type];
    if (tag) content = h(tag, null, [content]);
  }
  return href ? link(href, content) : content;
}

const renderAll = (nodes: FormatNode[] | undefined) => (nodes ?? []).map(renderNode);

function renderNode(node: FormatNode): VNodeChild {
  switch (node.type) {
    case 'text':
      return renderText(node);
    case 'paragraph':
      return h('p', null, renderAll(node.content));
    case 'heading':
      return h(`h${node.attrs?.level ?? 1}`, null, renderAll(node.content));
    case 'blockquote':
      return h('blockquote', null, renderAll(node.content));
    case 'bulletList':
      return h('ul', null, renderAll(node.content));
    case 'orderedList':
      return h('ol', { start: node.attrs?.start }, renderAll(node.content));
    case 'listItem':
      return h('li', null, renderAll(node.content));
    case 'taskList':
      return h('ul', { 'data-type': 'taskList' }, renderAll(node.content));
    case 'taskItem': {
      // The boxes show the state only; nobody can tick them in a sent message yet.
      const checked = !!node.attrs?.checked;
      return h('li', null, [
        h('label', null, [
          h('input', { type: 'checkbox', checked, disabled: true, 'aria-label': checked ? 'Done' : 'To do' }),
        ]),
        h('div', null, renderAll(node.content)),
      ]);
    }
    case 'codeBlock':
      return h(CodeBlock, {
        code: (node.content ?? []).map((child) => child.text ?? '').join(''),
        language: node.attrs?.language as string | null,
      });
    default:
      return renderAll(node.content);
  }
}

/** A formatted message. It builds elements from the parsed document, so no text of a message is ever read as HTML. */
export const FormattedMessage: FunctionalComponent<{ doc: FormatNode }> = (props) =>
  h('div', { class: 'harbor-formatted leading-snug' }, renderAll(props.doc.content));
FormattedMessage.props = { doc: { type: Object, required: true } };
