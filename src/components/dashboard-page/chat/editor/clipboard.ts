import type { EditorView } from '@tiptap/pm/view';

// The field shows its own menu in place of the browser's, so that menu also cuts, copies, and pastes. Each goes through
// the event the keyboard shortcut would cause, which keeps formatting, code, and files the same either way.

export function copySelection(view: EditorView, command: 'copy' | 'cut') {
  view.focus();
  return document.execCommand(command);
}

/** Rejects when the browser or the user refuses access to the clipboard. */
export async function pasteClipboard(view: EditorView) {
  const clipboardData = new DataTransfer();
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types) {
      const blob = await item.getType(type);
      if (type.startsWith('image/')) {
        clipboardData.items.add(new File([blob], `image.${type.slice(6).replace(/\+.*/, '')}`, { type }));
      } else if (type === 'text/plain' || type === 'text/html') {
        clipboardData.setData(type, await blob.text());
      }
    }
  }
  if (view.isDestroyed) return;
  view.focus();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  view.dom.dispatchEvent(Object.assign(event, { clipboardData }));
}
