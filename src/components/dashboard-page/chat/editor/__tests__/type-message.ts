import type { VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';

import MessageEditor from '../MessageEditor.vue';

// The simulated browser has no text layout, which menus beside the caret ask for.
Range.prototype.getClientRects ??= () => [new DOMRect()] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

export const messageField = (wrapper: Pick<VueWrapper<any>, 'get' | 'getComponent'>) =>
  wrapper.get('[data-message-editor]');

/** Fills the message field like a person typing plain text, with the caret at the end or at `caret`. */
export async function typeMessage(
  wrapper: Pick<VueWrapper<any>, 'get' | 'getComponent'>,
  text: string,
  caret = text.length,
) {
  const { editor } = wrapper.getComponent(MessageEditor).vm;
  editor.commands.setContent(text ? { type: 'paragraph', content: [{ type: 'text', text }] } : null, {
    emitUpdate: true,
  });
  editor.commands.setTextSelection(caret + 1);
  await nextTick();
  await nextTick();
}
