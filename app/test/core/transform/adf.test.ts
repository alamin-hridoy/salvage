import { describe, expect, it } from 'vitest';
import { adfToText, normalizeAdf, textToAdf } from '../../../src/core/transform/adf';

const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string) => ({ type: 'text', text });

describe('textToAdf', () => {
  it('makes one paragraph per blank-line block and keeps single line breaks', () => {
    expect(textToAdf('one\r\ntwo\n \n\nthree\n')).toEqual({
      type: 'doc',
      version: 1,
      content: [p(t('one'), { type: 'hardBreak' }, t('two')), p(t('three'))],
    });
  });

  it('never makes an empty text node', () => {
    expect(JSON.stringify(textToAdf('\n\n a \n\n\n'))).not.toContain('"text":""');
    expect(textToAdf('  ')).toEqual({ type: 'doc', version: 1, content: [] });
  });
});

describe('normalizeAdf', () => {
  it('drops what Jira adds and keeps real attributes', () => {
    const stored = {
      version: 1,
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { localId: 'abc' }, content: [{ type: 'text', text: 'x', marks: [] }] },
        { type: 'heading', attrs: { level: 2, localId: null }, content: [t('h')] },
      ],
    };
    expect(normalizeAdf(stored)).toEqual({ type: 'doc', version: 1, content: [p(t('x')), { type: 'heading', attrs: { level: 2 }, content: [t('h')] }] });
  });
});

describe('adfToText', () => {
  it('reads nested text', () => {
    expect(adfToText(textToAdf('a\nb\n\nc'))).toBe('a b c');
    expect(adfToText({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('x'))] }] }] } as never)).toBe('x');
    expect(adfToText(null)).toBe('');
  });
});
