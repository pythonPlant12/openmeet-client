import type { AnyExtension } from '@tiptap/core';
import { Blockquote } from '@tiptap/extension-blockquote';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { VueNodeViewRenderer } from '@tiptap/vue-3';

import { editorLowlight } from '@/lib/code-highlight';
import { safeHref } from '@/lib/message-format';

import CodeBlockEditorView from './CodeBlockEditorView.vue';

// An item holds one line and nested lists, and a quote holds lines, as in the stored form (lib/message-format.ts).
const ITEM_CONTENT = 'paragraph (bulletList | orderedList | taskList)*';

/** The formatting a message can have. Anything else that is pasted loses its formatting and keeps its text. */
export function messageExtensions(placeholder: () => string): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      horizontalRule: false,
      // Shift+Enter starts a new paragraph instead: every line of a message is a block of its own.
      hardBreak: false,
      blockquote: false,
      codeBlock: false,
      listItem: false,
      // Code gets an empty line after it to type on. The rest is left with an empty item, so it needs none.
      trailingNode: { notAfter: ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote'] },
      link: { openOnClick: false, autolink: false, isAllowedUri: (href) => !!safeHref(href) },
    }),
    Blockquote.extend({ content: 'paragraph+' }),
    ListItem.extend({ content: ITEM_CONTENT }),
    TaskList,
    TaskItem.extend({ content: ITEM_CONTENT }).configure({ nested: true }),
    CodeBlockLowlight.extend({
      addNodeView() {
        return VueNodeViewRenderer(CodeBlockEditorView);
      },
    }).configure({ lowlight: editorLowlight, enableTabIndentation: true }),
    Placeholder.configure({ placeholder }),
  ];
}
