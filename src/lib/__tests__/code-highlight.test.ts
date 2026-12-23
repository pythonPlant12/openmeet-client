import { describe, expect, it } from 'vitest';

import { composeMessage, detectLanguage, findLanguage, highlightCode } from '@/lib/code-highlight';

describe('code in messages', () => {
  it.each([
    ['rust', 'fn main() {\n    let mut total: u32 = 0;\n    println!("{}", total);\n}'],
    ['python', 'def add(a, b):\n    """Adds."""\n    return a + b\n\nif __name__ == "__main__":\n    print(add(1, 2))'],
    ['typescript', 'interface User {\n  name: string;\n  age?: number;\n}\nexport const user: User = { name: "a" };'],
    ['json', '{"a": [1, 2], "b": null}'],
    ['sql', 'SELECT id, name FROM users WHERE id = 1 ORDER BY name;'],
    ['xml', '<!DOCTYPE html>\n<div class="a"><p>Hi</p></div>'],
  ])('detects %s', (language, code) => {
    expect(detectLanguage(code)).toBe(language);
  });

  it.each(['hello there', 'Meet at 5 for lunch?', 'a = b', ''])('has no guess for %j', (code) => {
    expect(detectLanguage(code)).toBeNull();
  });

  it('knows the names editors and pages use', () => {
    expect(findLanguage('typescriptreact')?.id).toBe('typescript');
    expect(findLanguage('py')?.id).toBe('python');
    expect(findLanguage('klingon')).toBeNull();
  });

  it('colours code without changing a character, and leaves unknown languages plain', () => {
    const code = 'const a = `<b>${1}</b>`;\n';
    const tokens = highlightCode(code, 'javascript');
    expect(tokens.map((token) => token.text).join('')).toBe(code);
    expect(tokens.some((token) => token.className.includes('hljs-keyword'))).toBe(true);
    expect(highlightCode(code, 'klingon')).toEqual([{ text: code, className: '' }]);
  });

  it('sends the detected language, and keeps the one the sender chose', () => {
    expect(composeMessage('```\nSELECT id FROM users WHERE id = 1;\n```').content).toMatch(/^```sql\n/);
    expect(composeMessage('```\nhello\n```').content).toMatch(/^```plaintext\n/);
    expect(composeMessage('```python\nSELECT id FROM users;\n```').content).toMatch(/^```python\n/);
  });
});
