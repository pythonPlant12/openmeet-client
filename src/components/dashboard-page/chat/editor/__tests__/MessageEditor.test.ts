import { EditorContent } from '@tiptap/vue-3';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import FormatMenu from '../FormatMenu.vue';
import MessageEditor from '../MessageEditor.vue';

import { typeMessage } from './type-message';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

function mountEditor(modelValue = '', props: Record<string, unknown> = {}) {
  const wrapper = mount(MessageEditor, { attachTo: document.body, props: { modelValue, label: 'Message', ...props } });
  const { editor } = wrapper.vm;
  const paste = (data: Record<string, string>, files: File[] = []) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(event, {
      clipboardData: { types: Object.keys(data), files, items: [], getData: (type: string) => data[type] ?? '' },
    });
    editor.view.dom.dispatchEvent(event);
  };
  const value = () => (wrapper.emitted('update:modelValue') ?? []).slice(-1)[0]?.[0];
  const key = (init: KeyboardEventInit) =>
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  return { wrapper, editor, paste, value, key };
}

describe('MessageEditor', () => {
  it("puts the owner's class on the field itself", async () => {
    const { wrapper } = mountEditor('', { class: 'max-h-32' });
    await nextTick();
    expect(wrapper.getComponent(EditorContent).classes()).toContain('max-h-32');
  });

  it('shows stored formatting and writes it back in the stored form', () => {
    const { editor, value } = mountEditor('**bold** and `code`\n- one');
    expect(editor.view.dom.querySelector('strong')?.textContent).toBe('bold');
    expect(editor.view.dom.querySelectorAll('li')).toHaveLength(1);
    editor.commands.focus('end');
    editor.commands.insertContent('!');
    expect(value()).toBe('**bold** and `code`\n- one!');
  });

  it('keeps typed markers as text in the stored form', async () => {
    const { wrapper, value } = mountEditor();
    await typeMessage(wrapper, '2*3 <b>');
    expect(value()).toBe('2\\*3 <b>');
  });

  it('pastes code from VS Code as a code block, and one undo leaves its plain text', () => {
    const { editor, paste, value } = mountEditor();
    paste({ 'text/plain': 'fn main() {\n    a();\n}', 'vscode-editor-data': '{"mode":"rust"}' });
    expect(value()).toBe('```rust\nfn main() {\n    a();\n}\n```\n');
    editor.commands.undo();
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual(['paragraph', 'paragraph', 'paragraph']);
    expect(editor.getText({ blockSeparator: '\n' })).toBe('fn main() {\n    a();\n}');
  });

  it('pastes code a page marks as code, and leaves text that only looks like it', () => {
    const page = mountEditor();
    page.paste({
      'text/plain': 'let a = 1;\nlet b;',
      'text/html': '<pre><code class="language-ts">let a = 1;\nlet b;</code></pre>',
    });
    expect(page.value()).toContain('```typescript\nlet a = 1;');
    const inline = mountEditor();
    inline.paste({ 'text/plain': 'useState', 'text/html': '<code>useState</code>' });
    expect(inline.value()).toBe('`useState`');
    const mixed = mountEditor();
    mixed.paste({ 'text/plain': 'call foo now', 'text/html': '<p>call <code>foo</code> now</p>' });
    expect(mixed.value()).not.toContain('```');
  });

  it('keeps the text around pasted code', () => {
    const { editor, paste, value } = mountEditor('before');
    editor.commands.setTextSelection(7);
    paste({ 'text/plain': 'a\nb', 'vscode-editor-data': '{"mode":"python"}' });
    expect(value()).toMatch(/^before\n```python\na\nb\n```/);
  });

  it('attaches pasted files, and code too long for a message under its own extension', () => {
    const { wrapper, paste } = mountEditor();
    const image = new File(['x'], 'image.png', { type: 'image/png' });
    paste({}, [image]);
    paste({ 'text/plain': 'x = 1\n'.repeat(400), 'vscode-editor-data': '{"mode":"python"}' });
    const files = (wrapper.emitted('files') ?? []).map(([list]) => (list as File[])[0]!);
    expect(files[0]).toBe(image);
    expect(files[1]!.name).toBe('code.py');
    expect(files[1]!.size).toBe(2399);
    // Text that comes with a picture of itself, such as table cells, stays text.
    paste({ 'text/plain': 'cell' }, [image]);
    expect(wrapper.emitted('files')).toHaveLength(2);
  });

  it('keeps every one of several quick inserts, such as emoji', () => {
    const { wrapper, value } = mountEditor('hi ');
    wrapper.vm.editor.commands.setTextSelection(4);
    wrapper.vm.insertText('😀');
    wrapper.vm.insertText('🎉');
    expect(value()).toBe('hi 😀🎉');
  });

  it('leaves Escape to what is around the field, unless its owner uses it', () => {
    const { wrapper, editor } = mountEditor('text');
    const press = () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      editor.view.dom.dispatchEvent(event);
      return event;
    };
    expect(press().defaultPrevented).toBe(false);
    expect(wrapper.emitted('keydown')).toHaveLength(1);
  });

  it('takes no more than the message limit', () => {
    const { editor, paste, value } = mountEditor();
    paste({ 'text/plain': 'a'.repeat(2500) });
    expect(value()).toHaveLength(2000);
    editor.commands.insertContent('b');
    expect(value()).toHaveLength(2000);
  });

  it('takes no input while locked, but still follows its value', async () => {
    const { wrapper, editor } = mountEditor('kept', { locked: true });
    editor.commands.insertContent('x');
    expect(editor.getText()).toBe('kept');
    await wrapper.setProps({ modelValue: '' });
    expect(editor.getText()).toBe('');
  });

  it('adds a line on Shift+Enter and leaves a plain Enter to the owner', () => {
    const { wrapper, editor, value, key } = mountEditor('- one');
    editor.commands.focus('end');
    key({ key: 'Enter', shiftKey: true });
    editor.commands.insertContent('two');
    expect(value()).toBe('- one\n- two');
    expect(wrapper.vm.addsLine(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
  });

  it('adds a line on Enter inside a list on a touch screen, which has no Shift+Enter', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('coarse'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const list = mountEditor('- one');
    list.editor.commands.focus('end');
    expect(list.wrapper.vm.addsLine(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    const plain = mountEditor('one');
    expect(plain.wrapper.vm.addsLine(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
  });

  it('opens the menu on a long press, not on a tap', async () => {
    vi.useFakeTimers();
    try {
      const { wrapper, editor } = mountEditor('text');
      vi.advanceTimersByTime(10);
      await nextTick();
      const press = async () => {
        const event = new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 });
        editor.view.dom.dispatchEvent(Object.assign(event, { pointerType: 'touch' }));
      };
      await press();
      editor.view.dom.dispatchEvent(new Event('pointerup', { bubbles: true }));
      vi.advanceTimersByTime(600);
      expect(wrapper.vm.touchMenuOpen).toBe(false);
      await press();
      vi.advanceTimersByTime(600);
      expect(wrapper.vm.touchMenuOpen).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('FormatMenu', () => {
  function mountMenu(source: string) {
    const field = mountEditor(source);
    field.editor.commands.selectAll();
    return { ...field, menu: mount(FormatMenu, { props: { editor: field.editor } }) };
  }

  it('formats the selection and clears it again', async () => {
    const { menu, value } = mountMenu('word');
    await menu.get('[aria-label="Bold"]').trigger('click');
    await menu.get('[aria-label="Underline"]').trigger('click');
    expect(value()).toBe('**++word++**');
    await menu.get('[aria-label="Clear formatting"]').trigger('click');
    expect(value()).toBe('word');
  });

  it.each([
    ['taskList', '- [ ] a\n- [ ] b'],
    ['bulletList', '- a\n- b'],
    ['orderedList', '1. a\n2. b'],
    ['blockquote', '> a\n> b'],
    ['codeBlock', '```\na\nb\n```'],
  ])('turns the selected lines into a %s and back to text', async (block, stored) => {
    const { editor, menu, value } = mountMenu('a\nb');
    await menu.get('[data-format-block]').trigger('click');
    await menu.get(`[data-block="${block}"]`).trigger('click');
    expect(String(value()).trim()).toBe(stored);
    editor.commands.selectAll();
    await menu.get('[data-format-block]').trigger('click');
    await menu.get('[data-block="paragraph"]').trigger('click');
    expect(String(value()).trim()).toBe('a\nb');
  });

  it('adds a link, completing the address, and refuses an unsafe one', async () => {
    const { menu, value } = mountMenu('site');
    await menu.get('[aria-label="Link"]').trigger('click');
    const input = menu.get('input');
    const add = () => menu.findAll('button').find((button) => button.text() === 'Add link')!;
    await input.setValue('javascript:alert(1)');
    expect(add().attributes('disabled')).toBeDefined();
    await input.setValue('openmeets.eu');
    await input.trigger('keydown', { key: 'Enter' });
    expect(value()).toBe('[site](https://openmeets.eu)');
  });
});
