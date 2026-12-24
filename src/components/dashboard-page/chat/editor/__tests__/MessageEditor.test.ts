import { EditorContent } from '@tiptap/vue-3';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import { MAX_MESSAGE_LENGTH, MAX_MESSAGE_LINES, MAX_PASTED_LINES } from '@/lib/message-format';

import FormatMenu from '../FormatMenu.vue';
import MessageEditor from '../MessageEditor.vue';
import { BLOCK_COMMANDS, commandGroups } from '../commands';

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
  const value = () => (wrapper.emitted('update:modelValue') ?? []).slice(-1)[0]?.[0] as string;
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
    const { wrapper, paste } = mountEditor('', { takesFiles: true });
    const image = new File(['x'], 'image.png', { type: 'image/png' });
    paste({}, [image]);
    paste({ 'text/plain': 'x = 1\n'.repeat(2001), 'vscode-editor-data': '{"mode":"python"}' });
    const files = (wrapper.emitted('files') ?? []).map(([list]) => (list as File[])[0]!);
    expect(files[0]).toBe(image);
    expect(files[1]!.name).toBe('code.py');
    expect(files[1]!.size).toBe(12005);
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
    paste({ 'text/plain': 'a'.repeat(MAX_MESSAGE_LENGTH + 500) });
    expect(value()).toHaveLength(MAX_MESSAGE_LENGTH);
    editor.commands.insertContent('b');
    expect(value()).toHaveLength(MAX_MESSAGE_LENGTH);
  });

  it('takes 2000 lines of code full of markers, and turns one more into a file', () => {
    const marks = { 'vscode-editor-data': '{"mode":"typescript"}' };
    const line = 'const value = first * second; // [note]\n';
    const fits = mountEditor('', { takesFiles: true });
    fits.paste({ ...marks, 'text/plain': line.repeat(MAX_PASTED_LINES) });
    expect(fits.wrapper.emitted('files')).toBeUndefined();
    expect(fits.value()).toMatch(/^```typescript\n/);
    expect(
      fits
        .value()
        .split('\n')
        .filter((text) => `${text}\n` === line),
    ).toHaveLength(MAX_PASTED_LINES);

    const long = mountEditor('', { takesFiles: true });
    long.paste({ ...marks, 'text/plain': line.repeat(MAX_PASTED_LINES + 1) });
    expect(long.value()).toBeUndefined();
    expect((long.wrapper.emitted('files')![0]![0] as File[])[0]!.name).toBe('code.ts');
  });

  it('takes 2000 lines of text, and what fits of more where files are not taken', () => {
    const fits = mountEditor('', { takesFiles: true });
    fits.paste({ 'text/plain': 'some words\n'.repeat(MAX_PASTED_LINES) });
    expect(fits.wrapper.emitted('files')).toBeUndefined();
    expect(fits.value().split('some words')).toHaveLength(MAX_PASTED_LINES + 1);

    const cut = mountEditor();
    cut.paste({ 'text/plain': 'some words\n'.repeat(3000) });
    expect(cut.value().split('\n').length).toBeLessThanOrEqual(MAX_MESSAGE_LINES);
    expect(cut.value().split('some words').length).toBeGreaterThan(MAX_PASTED_LINES);
  });

  it('turns a long paste into a file inside a code block and as plain text, rather than cutting it off', () => {
    const inCode = mountEditor('```python\na = 1\n```', { takesFiles: true });
    inCode.editor.commands.setTextSelection(3);
    inCode.paste({ 'text/plain': 'b = 2\n'.repeat(2001) });
    const plain = mountEditor('', { takesFiles: true });
    plain.paste({ 'text/plain': 'word\n'.repeat(2001) });
    const file = ({ wrapper }: ReturnType<typeof mountEditor>) => (wrapper.emitted('files')![0]![0] as File[])[0]!;
    expect(file(inCode).name).toBe('code.py');
    expect(file(inCode).size).toBe(12006);
    expect(file(plain).size).toBe(10005);
  });

  it('takes no input while locked, but still follows its value', async () => {
    const { wrapper, editor } = mountEditor('kept', { locked: true });
    editor.commands.insertContent('x');
    expect(editor.getText()).toBe('kept');
    await wrapper.setProps({ modelValue: '' });
    expect(editor.getText()).toBe('');
  });

  it.each([{ shiftKey: false }, { shiftKey: true }])('adds a line on Enter, with Shift or without: %o', (modifiers) => {
    const { editor, value, key } = mountEditor('- one');
    editor.commands.focus('end');
    key({ key: 'Enter', ...modifiers });
    editor.commands.insertContent('two');
    expect(value()).toBe('- one\n- two');
  });

  it('leaves code to the system menu, and reports no line to find mentions in', async () => {
    vi.useFakeTimers();
    try {
      const { wrapper, editor } = mountEditor('text\n```\n@bo\n```');
      await nextTick();
      const code = editor.view.dom.querySelector('.harbor-code')!;
      const rightClick = (target: Element) =>
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(rightClick(code)).toBe(true);
      expect(rightClick(editor.view.dom.querySelector('p')!)).toBe(false);

      const press = Object.assign(new Event('pointerdown', { bubbles: true }), { clientX: 5, clientY: 5 });
      code.dispatchEvent(Object.assign(press, { pointerType: 'touch' }));
      vi.advanceTimersByTime(600);
      expect(wrapper.vm.touchMenuOpen).toBe(false);

      const lastLine = () => wrapper.emitted('caret')!.slice(-1)[0];
      editor.commands.setTextSelection(3);
      expect(lastLine()).toEqual(['text', 2]);
      editor.commands.setTextSelection(10);
      expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock');
      expect(lastLine()).toEqual(['', 0]);
    } finally {
      vi.useRealTimers();
    }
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
    ['heading2', '## a\n## b'],
    ['taskList', '- [ ] a\n- [ ] b'],
    ['bulletList', '- a\n- b'],
    ['orderedList', '1. a\n2. b'],
    ['blockquote', '> a\n> b'],
    ['codeBlock', '```\na\nb\n```'],
  ])('turns the selected lines into a %s and back to text', async (block, stored) => {
    const { editor, menu, value } = mountMenu('a\nb');
    await menu.get('[data-format-block]').trigger('click');
    await menu.get(`#chat-command-option-${BLOCK_COMMANDS.find(({ id }) => id === block)!.name}`).trigger('click');
    expect(String(value()).trim()).toBe(stored);
    editor.commands.selectAll();
    await menu.get('[data-format-block]').trigger('click');
    await menu.get('#chat-command-option-text').trigger('click');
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

  it('searches the types of text, and all commands from the same menu', async () => {
    const { menu, value } = mountMenu('word');
    await menu.get('[data-format-block]').trigger('click');
    await menu.get('input[type="search"]').setValue('heading 3');
    expect(menu.findAll('[role="option"]').map((option) => option.attributes('data-command'))).toEqual(['h3']);
    await menu.get('input[type="search"]').trigger('keydown', { key: 'Enter' });
    expect(value()).toBe('### word');

    await menu.get('[data-all-commands]').trigger('click');
    await menu.get('input[type="search"]').setValue('bold');
    await menu.get('[data-command="bold"]').trigger('click');
    expect(value()).toBe('### **word**');
  });
});

describe('slash commands', () => {
  const ACTIONS = ['giphy', 'file', 'media'];
  const menu = () => document.querySelector('[data-slash-menu]');
  const names = () =>
    [...document.querySelectorAll('[data-command]')].map((option) => option.getAttribute('data-command'));

  /** Types at the caret, or at the end of the line `at`. */
  async function mountTyped(source: string, text: string, at?: string) {
    const field = mountEditor(source, { actions: ACTIONS });
    const { editor } = field;
    let caret = editor.state.doc.content.size - 1;
    if (at) editor.state.doc.descendants((node, pos) => void (node.isText && node.text === at && (caret = pos)));
    editor.commands.setTextSelection(caret);
    editor.view.dispatch(editor.view.state.tr.insertText(text));
    await nextTick();
    await nextTick();
    return field;
  }

  it('lists every command after a slash at the start of any line, and none inside a line or code', async () => {
    await mountTyped('first\n', '/');
    expect(names()).toEqual(commandGroups(['giphy', 'file', 'media']).flatMap((g) => g.commands.map((c) => c.name)));
  });

  it.each([
    ['a word before it', 'and', '/'],
    ['a path', '', '/usr/bin'],
    ['code', '```\n\n```', '/'],
    ['inline code', '`a`', '/'],
  ])('shows nothing for %s', async (_name, source, text) => {
    const { editor } = await mountTyped('', '');
    editor.destroy();
    document.body.innerHTML = '';
    await mountTyped(source, text);
    expect(menu()).toBeNull();
  });

  it.each([
    ['/h1', '# Title'],
    ['/h2', '## Title'],
    ['/h3', '### Title'],
    ['/heading 2', '## Title'],
    ['/todo', '- [ ] Title'],
    ['/list', '- Title'],
    ['/numbered', '1. Title'],
    ['/quote', '> Title'],
    ['/code', '```\nTitle\n```'],
    ['/text', 'Title'],
    ['/bold', '**Title**'],
    ['/italic', '_Title_'],
    ['/underline', '++Title++'],
    ['/strike', '~~Title~~'],
    ['/inline', '`Title`'],
    ['/clear', 'Title'],
  ])('%s and Enter format what is typed next', async (typed, stored) => {
    const { editor, key, value } = await mountTyped('', typed);
    key({ key: 'Enter' });
    editor.view.dispatch(editor.view.state.tr.insertText('Title'));
    // Code has an empty line after it.
    expect(value().trimEnd()).toBe(stored);
    await nextTick();
    expect(menu()).toBeNull();
  });

  it('changes only its own line of a list', async () => {
    const { key, value } = await mountTyped('- a\n- b\n- c', '/h1', 'b');
    key({ key: 'Enter' });
    expect(value()).toBe('- a\n# b\n- c');
  });

  it('takes a nested item out of its lists, and leaves an item alone that is in the wanted list', async () => {
    const nested = await mountTyped('- a\n  - b\n- c', '/quote', 'b');
    nested.key({ key: 'Enter' });
    expect(nested.value()).toBe('- a\n> b\n- c');
    const same = await mountTyped('- a\n- b', '/list', 'b');
    same.key({ key: 'Enter' });
    expect(same.value()).toBe('- a\n- b');
  });

  it('starts a GIF search on a line of its own', async () => {
    const { wrapper, key, value } = await mountTyped('hello\nthere', '/gi', 'there');
    key({ key: 'Enter' });
    expect(value()).toBe('hello\nthere\n/giphy ');
    expect(wrapper.emitted('action')).toEqual([['giphy']]);
  });

  it('hands files to the owner, without the typed command', async () => {
    const { wrapper, key, value } = await mountTyped('hello\n', '/file');
    key({ key: 'Enter' });
    expect(String(value()).trim()).toBe('hello');
    expect(wrapper.emitted('action')).toEqual([['file']]);
  });

  it('asks for the address of a link in the same place', async () => {
    const { key, value } = await mountTyped('', '/link');
    key({ key: 'Enter' });
    await nextTick();
    await nextTick();
    const input = menu()!.querySelector<HTMLInputElement>('[aria-label="Link address"]')!;
    input.value = 'openmeets.eu';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(value()).toBe('[openmeets.eu](https://openmeets.eu)');
  });

  it('searches from its own field, which is the text after the slash', async () => {
    const { wrapper, value } = await mountTyped('', '/');
    const search = menu()!.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.focus();
    search.value = 'numbered';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    await nextTick();
    expect(value()).toBe('/numbered');
    expect(names()).toEqual(['numbered']);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(value()).toBe('1. ');
    expect(wrapper.emitted('keydown')).toBeUndefined();
  });

  it('closes on Escape, keeps the text, and stays closed while the line goes on', async () => {
    const { wrapper, editor, key, value } = await mountTyped('', '/');
    key({ key: 'Escape' });
    editor.view.dispatch(editor.view.state.tr.insertText('h'));
    await nextTick();
    expect(menu()).toBeNull();
    expect(value()).toBe('/h');
    expect(wrapper.emitted('keydown')).toBeUndefined();
  });
});
