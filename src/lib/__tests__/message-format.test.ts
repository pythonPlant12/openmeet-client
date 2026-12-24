import { describe, expect, it } from 'vitest';

import {
  type FormatNode,
  editorSource,
  linkSearchText,
  messageBody,
  messageText,
  parseMessage,
  plainDocument,
  serializeMessage,
} from '@/lib/message-format';

const text = (value: string, ...marks: string[]): FormatNode =>
  marks.length ? { type: 'text', text: value, marks: marks.map((type) => ({ type })) } : { type: 'text', text: value };
const line = (...content: FormatNode[]): FormatNode => ({ type: 'paragraph', content });

describe('message format', () => {
  it.each([
    '2*3*4 `x` _a_ snake_case',
    '# not a heading',
    '- not a list',
    '1. not a list',
    '> not a quote',
    '```',
    '<b>bold</b> <img src=x onerror=alert(1)>',
    '[a](https://a.eu)',
    'C++ ~~ ++ \\ \\*',
    '&lt; & <',
    'first\n\nthird',
    '    indented',
  ])('keeps typed text exactly: %j', (typed) => {
    const source = serializeMessage(plainDocument(typed));
    expect(parseMessage(source)).toEqual(plainDocument(typed));
    expect(messageBody(source)).toEqual({ content: typed.trim(), formatted: false });
  });

  it('round-trips every inline mark, nested and side by side', () => {
    const doc: FormatNode = {
      type: 'doc',
      content: [
        line(
          text('b', 'bold'),
          text('bi', 'bold', 'italic'),
          text('i', 'italic'),
          text(' plain+'),
          text('u', 'underline'),
          text('s', 'strike'),
          text(' '),
          text('a`b*c', 'code'),
        ),
      ],
    };
    expect(parseMessage(serializeMessage(doc))).toEqual(doc);
  });

  it('round-trips links and refuses unsafe addresses', () => {
    const source = '[**site** \\[1\\]](https://a.eu/x)';
    expect(serializeMessage(parseMessage(source))).toBe(source);
    const unsafe = parseMessage('[x](javascript:alert)');
    expect(JSON.stringify(unsafe)).not.toContain('"link"');
    expect(messageText('[x](javascript:alert)')).toBe('[x](javascript:alert)');
  });

  it.each([
    '- one\n  - nested\n- two',
    '3. three\n4. four',
    '- [ ] open\n- [x] done',
    '> quoted\n> again',
    '```rust\nlet a = *b;\n\n// `x`\n```',
    '````\n```\n````',
    'before\n```js\n1\n```\nafter',
  ])('round-trips the block %j', (source) => {
    expect(serializeMessage(parseMessage(source))).toBe(source);
    expect(messageBody(source).formatted).toBe(true);
  });

  it('keeps malformed text instead of failing', () => {
    for (const source of ['```js\nunfinished', '**open', '`', '[', '[a](', '\\', '_']) {
      expect(() => parseMessage(source)).not.toThrow();
    }
    expect(messageText('```js\nunfinished')).toBe('unfinished');
  });

  it('opens a stored message in the editor and saves it back unchanged', () => {
    for (const message of [
      { content: 'old *literal* message', formatted: false },
      { content: '**new** message', formatted: true },
    ]) {
      expect(messageBody(editorSource(message))).toEqual(message);
    }
  });

  it('looks for links in text and link addresses, but not in code', () => {
    const search = linkSearchText(parseMessage('see [here](https://a.eu) `https://b.eu` https://c.eu/x\\_y'));
    expect(search).toContain('https://a.eu');
    expect(search).toContain('https://c.eu/x_y');
    expect(search).not.toContain('https://b.eu');
  });

  it.each(['[', '[a', '`a``b', '[a](x', '**_', '\\['])('reads a long line of unfinished %s quickly', (piece) => {
    const source = piece.repeat(Math.floor(200_000 / piece.length));
    const started = performance.now();
    parseMessage(source);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it('still finds a link or code after an unfinished one', () => {
    expect(messageText('[a [b](https://b.eu) ``x `y`')).toBe('a [b ``x y');
    expect(messageText('[x](javascript:1) [b](https://b.eu)')).toBe('[x](javascript:1) b');
  });
});

describe('headings', () => {
  it('keeps three levels, and reads anything else as text', () => {
    const stored = '# One\n## **Two**\n### Three';
    expect(serializeMessage(parseMessage(stored))).toBe(stored);
    expect(messageText(stored)).toBe('One\nTwo\nThree');
    expect(parseMessage('#tag\n#### four').content?.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('keeps a typed hash as text', () => {
    const stored = serializeMessage(plainDocument('# typed\n## too'));
    expect(parseMessage(stored).content?.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    expect(messageText(stored)).toBe('# typed\n## too');
  });
});
