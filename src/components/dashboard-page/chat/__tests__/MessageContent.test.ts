import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import MessageContent from '@/components/dashboard-page/chat/MessageContent.vue';
import { i18n } from '@/i18n';

vi.mock('@/components/ui/toast', () => ({ toast: vi.fn() }));

function render(content: string, formatted = true) {
  return mount(MessageContent, {
    props: { content, formatted },
    global: { plugins: [i18n], stubs: { LinkPreviewCard: true, MeetingLinkCard: true } },
  });
}

describe('MessageContent', () => {
  it('shows an unformatted message exactly as typed', () => {
    const wrapper = render('**not bold** `x`', false);
    expect(wrapper.text()).toBe('**not bold** `x`');
    expect(wrapper.find('strong, code').exists()).toBe(false);
  });

  it('builds the formatting, nested marks included', () => {
    const wrapper = render('**bold _both_** ++u++ ~~s~~ `a*b`\n> quote\n- one\n  - two\n1. first\n- [x] done');
    expect(wrapper.get('strong em').text()).toBe('both');
    expect(wrapper.get('u').text()).toBe('u');
    expect(wrapper.get('s').text()).toBe('s');
    expect(wrapper.get('p code').text()).toBe('a*b');
    expect(wrapper.get('blockquote').text()).toBe('quote');
    expect(wrapper.get('ul ul li').text()).toBe('two');
    expect(wrapper.get('ol li').text()).toBe('first');
    expect(wrapper.get<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true);
    expect(wrapper.get('input[type="checkbox"]').attributes('disabled')).toBeDefined();
  });

  it('never reads message text as HTML or follows an unsafe link', () => {
    const wrapper = render('**x** <img src=x onerror=alert(1)> [y](javascript:alert) `<script>1</script>`');
    expect(wrapper.find('img, script, a').exists()).toBe(false);
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
  });

  it('links addresses in the text but not in code', () => {
    const wrapper = render('**see** https://a.eu/x\\_y [here](https://b.eu) `https://c.eu`');
    expect(wrapper.findAll('a').map((link) => link.attributes('href'))).toEqual(['https://a.eu/x_y', 'https://b.eu']);
  });

  it('shows code with its language and copies it unchanged', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const wrapper = render('```rust\nlet a = *b; // **\n```');
    expect(wrapper.get('[data-code-block]').text()).toContain('Rust');
    expect(wrapper.get('pre').text()).toBe('let a = *b; // **');
    expect(wrapper.find('.hljs-keyword').exists()).toBe(true);
    await wrapper.get('[aria-label="Copy code"]').trigger('click');
    expect(writeText).toHaveBeenCalledWith('let a = *b; // **');
  });

  it('shows the start of long code, and all of it when expanded', async () => {
    const code = Array.from({ length: 2000 }, (_, index) => `x${index} = ${index}`).join('\n');
    const wrapper = render(`\`\`\`python\n${code}\n\`\`\``);
    expect(wrapper.get('pre').text().split('\n')).toHaveLength(30);
    const showAll = wrapper.get('[data-show-all-code]');
    expect(showAll.text()).toBe('Show all 2000 lines');
    await showAll.trigger('click');
    await nextTick();
    expect(document.querySelector('[data-expanded-code] pre')!.textContent).toBe(code);
    wrapper.unmount();
    expect(render('```python\na = 1\n```').find('[data-show-all-code]').exists()).toBe(false);
  });

  it('expands one block of code alone, and copies it from there', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const wrapper = render('intro\n```rust\nlet a = 1;\n```\n```python\nb = 2\n```');
    expect(document.querySelector('[data-expanded-code]')).toBeNull();
    await wrapper.findAll('[aria-label="Expand code"]')[1]!.trigger('click');
    await nextTick();
    const dialog = document.querySelector('[data-expanded-code]')!;
    expect(dialog.querySelector('pre')!.textContent).toBe('b = 2');
    expect(dialog.textContent).toContain('Python');
    expect(dialog.textContent).not.toContain('intro');
    dialog.querySelector<HTMLElement>('[aria-label="Copy code"]')!.click();
    expect(writeText).toHaveBeenCalledWith('b = 2');
    wrapper.unmount();
  });
});
