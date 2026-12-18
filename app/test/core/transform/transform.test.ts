import { describe, expect, it } from 'vitest';
import type { Transform } from '../../../src/core/mapping/schema';
import type { ValueKind } from '../../../src/core/plan/normalize';
import { emailFor, parseNumber, transformCell, type TransformContext } from '../../../src/core/transform/transform';

const ctx = (patch: Partial<TransformContext> = {}): TransformContext => ({
  kind: 'text',
  options: [
    { id: '1', value: 'Low', disabled: false },
    { id: '2', value: 'Severe', disabled: false },
    { id: '3', value: 'Retired', disabled: true },
  ],
  issueIdMap: new Map([['10001', 'ACME-1']]),
  userMap: new Map([['jdoe', 'jdoe@example.com'], ['twin', 'twin@example.com'], ['gone', 'gone@example.com']]),
  user: (email) =>
    email === 'jdoe@example.com'
      ? { kind: 'found', accountId: 'acc-1', displayName: 'J Doe' }
      : { kind: email === 'twin@example.com' ? 'ambiguous' : 'unknown' },
  ...patch,
});
const run = (transform: Transform, raw: string, kind: ValueKind = 'text') => transformCell(transform, raw, ctx({ kind }));
const ok = (value: unknown) => expect.objectContaining({ ok: true, value }) as unknown;
const bad = (code: string) => expect.objectContaining({ ok: false, code }) as unknown;

describe('transformCell', () => {
  it.each<[string, Transform, string, ValueKind, unknown]>([
    ['text trims', { type: 'text' }, '  a b ', 'text', ok('a b')],
    ['text keeps spaces with trim: false', { type: 'text', trim: false }, ' a ', 'text', ok(' a ')],
    ['text at the limit', { type: 'text', maxLength: 3 }, 'abc', 'text', ok('abc')],
    ['text over the limit', { type: 'text', maxLength: 3 }, 'abcd', 'text', bad('TOO_LONG')],
    ['number', { type: 'number' }, '9.5', 'number', ok(9.5)],
    ['bad number', { type: 'number' }, 'n/a', 'number', bad('BAD_NUMBER')],
    ['decimal comma', { type: 'number', decimal: ',', thousands: '.' }, '1.234,5', 'number', ok(1234.5)],
    ['date', { type: 'date', format: 'dd/MM/yyyy' }, '15/01/2025', 'date', ok('2025-01-15')],
    ['31 February', { type: 'date', format: 'dd/MM/yyyy' }, '31/02/2025', 'date', bad('BAD_DATE')],
    ['datetime', { type: 'datetime', format: 'yyyy-MM-dd HH:mm', timezone: 'Asia/Dhaka' }, '2025-01-15 10:00', 'datetime', ok('2025-01-15T04:00:00.000+0000')],
    ['bad datetime', { type: 'datetime', format: 'yyyy-MM-dd HH:mm', timezone: 'UTC' }, '2025-01-15', 'datetime', bad('BAD_DATE')],
    ['option ignores case by default', { type: 'option' }, 'low', 'option', ok({ id: '1' })],
    ['option with case', { type: 'option', caseInsensitive: false }, 'low', 'option', bad('UNKNOWN_OPTION')],
    ['option map first', { type: 'option', optionMap: { Critical: 'Severe' } }, 'critical', 'option', ok({ id: '2' })],
    ['unknown option', { type: 'option' }, 'Extreme', 'option', bad('UNKNOWN_OPTION')],
    ['disabled option', { type: 'option' }, 'Retired', 'option', bad('OPTION_DISABLED')],
    ['labels split and dedupe', { type: 'labels' }, 'a; b;a;', 'labels', ok(['a', 'b'])],
    ['label with a space', { type: 'labels', delimiter: ',' }, 'a,b c', 'labels', bad('BAD_LABEL')],
    ['user through the map', { type: 'user', lookup: 'userMap' }, ' JDOE ', 'user', ok({ accountId: 'acc-1' })],
    ['user given as an email', { type: 'user', lookup: 'userMap' }, 'jdoe@example.com', 'user', ok({ accountId: 'acc-1' })],
    ['user not in the map', { type: 'user', lookup: 'userMap' }, 'ghost', 'user', bad('UNKNOWN_USER')],
    ['user without an account', { type: 'user', lookup: 'userMap' }, 'gone', 'user', bad('UNKNOWN_USER')],
    ['ambiguous user', { type: 'user', lookup: 'userMap' }, 'twin', 'user', bad('AMBIGUOUS_USER')],
    ['url', { type: 'url' }, 'https://example.com/a', 'url', ok('https://example.com/a')],
    ['not http', { type: 'url' }, 'javascript:alert(1)', 'url', bad('BAD_URL')],
    ['no scheme', { type: 'url' }, 'example.com', 'url', bad('BAD_URL')],
    ['issue ID through the map', { type: 'issueRef', lookup: 'issueIdMap' }, '10001', 'property', ok('ACME-1')],
    ['issue key as is', { type: 'issueRef', lookup: 'issueIdMap' }, 'acme-9', 'property', ok('ACME-9')],
    ['unmapped issue ID', { type: 'issueRef', lookup: 'issueIdMap' }, '10031', 'property', bad('NOT_IN_ID_MAP')],
    ['not a reference', { type: 'issueRef', lookup: 'issueIdMap' }, 'the big one', 'property', bad('NOT_IN_ID_MAP')],
    ['yes', { type: 'boolean' }, 'Yes', 'property', ok(true)],
    ['0', { type: 'boolean' }, '0', 'property', ok(false)],
    ['maybe', { type: 'boolean' }, 'maybe', 'property', bad('BAD_BOOLEAN')],
    ['json', { type: 'json' }, '{"a":[1]}', 'property', ok({ a: [1] })],
    ['bad json', { type: 'json' }, '{a}', 'property', bad('BAD_JSON')],
    ['constant number', { type: 'constant', value: 4 }, '', 'number', ok(4)],
  ])('%s', (_name, transform, raw, kind, expected) => {
    expect(run(transform, raw, kind)).toEqual(expected);
  });

  it('writes rich text as ADF, for cells and constants', () => {
    const doc = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] };
    expect(run({ type: 'text' }, 'x', 'paragraph')).toEqual({ ok: true, value: doc, text: 'x' });
    expect(run({ type: 'constant', value: 'x' }, '', 'paragraph')).toEqual({ ok: true, value: doc, text: 'x' });
  });

  it('never puts more than 50 characters of a cell in an error', () => {
    const result = run({ type: 'number' }, 'z'.repeat(400), 'number');
    expect(result.ok ? '' : result.detail.match(/z+/)?.[0]).toHaveLength(49);
  });
});

describe('parseNumber', () => {
  it.each([
    ['1,234,567.8', '.', ',', 1234567.8],
    ['1,23', '.', ',', null],
    ['1,234', '.', undefined, null],
    ['1.5', ',', undefined, null],
    ['-1 234,5', ',', ' ', -1234.5],
    ['1234', '.', ',', 1234],
    ['1e3', '.', undefined, null],
    ['', '.', undefined, null],
  ] as const)('%s with decimal "%s" and thousands "%s" → %s', (text, decimal, thousands, expected) => {
    expect(parseNumber(text, decimal, thousands)).toBe(expected);
  });
});

describe('emailFor', () => {
  it('prefers the map, accepts an email, and otherwise gives up', () => {
    const map = new Map([['a@old.example', 'a@new.example']]);
    expect(emailFor('A@old.example', map)).toBe('a@new.example');
    expect(emailFor('b@old.example', map)).toBe('b@old.example');
    expect(emailFor('bob', map)).toBeNull();
  });
});
