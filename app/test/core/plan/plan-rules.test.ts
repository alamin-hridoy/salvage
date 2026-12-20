import { describe, expect, it } from 'vitest';
import type { FieldKind, FieldSnapshot } from '../../../src/core/fields/field';
import type { Json } from '../../../src/core/json';
import type { Mapping, MappingTarget } from '../../../src/core/mapping/schema';
import { displayField, displayJson, displayText, normalizeField, valueKey } from '../../../src/core/plan/normalize';
import { planRows } from '../../../src/core/plan/plan';
import { getPath, propertyAfter, propertyBefore } from '../../../src/core/plan/property';

const none = new Map<string, string>();
const plan = (
  target: MappingTarget,
  cell: string,
  state: { field?: Json; property?: Json },
  kind: FieldKind = 'text',
  emptyCell: Mapping['emptyCell'] = 'skip',
  contexts: FieldSnapshot['contexts'] = null,
) => {
  const snapshot: FieldSnapshot = { id: 'f', name: 'F', kind, contexts };
  const [planned] = planRows(
    {
      header: ['key', 'v'],
      mapping: { version: 1, locator: { mode: 'issueKey', column: 'key' }, emptyCell, targets: [target] },
      fields: new Map([['f', snapshot]]),
    },
    [{ rowNo: 1, cells: ['A1-1', cell] }],
    { issueIdMap: none, userMap: none },
    {
      issue: () => ({
        id: '1',
        key: 'A1-1',
        projectId: '1',
        issueTypeId: '1',
        fields: state.field === undefined ? {} : { f: state.field },
        properties: state.property === undefined ? {} : { p: state.property },
      }),
      user: () => ({ kind: 'unknown' }),
    },
  );
  return planned;
};
const fieldTarget = (transform: MappingTarget['transform']): MappingTarget => ({ column: 'v', target: { kind: 'field', fieldId: 'f' }, transform });
const propTarget = (path?: string, mode?: 'merge' | 'replace'): MappingTarget => ({
  column: 'v',
  target: { kind: 'property', propertyKey: 'p', ...(path === undefined ? {} : { path }), ...(mode === undefined ? {} : { mode }) },
  transform: { type: 'json' },
});

describe('field contexts', () => {
  const options = [{ id: '1', value: 'High', disabled: false }];
  const otherProject = [{ id: 'c', global: false, projectIds: ['2'], anyIssueType: true, issueTypeIds: [], options }];
  const target = fieldTarget({ type: 'option', caseInsensitive: true });

  it('refuses a field that doesn’t apply to the issue, after checking the value', () => {
    expect(plan(target, 'High', {}, 'option', 'skip', otherProject)).toMatchObject({ status: 'ERROR', code: 'FIELD_NOT_IN_CONTEXT' });
    expect(plan(target, 'Low', {}, 'option', 'skip', otherProject)).toMatchObject({ status: 'ERROR', code: 'UNKNOWN_OPTION' });
  });

  it('falls back to the global context when the project’s own one covers other issue types', () => {
    const contexts = [
      { id: 'g', global: true, projectIds: [], anyIssueType: true, issueTypeIds: [], options },
      { id: 'p', global: false, projectIds: ['1'], anyIssueType: false, issueTypeIds: ['9'], options: [] },
    ];
    expect(plan(target, 'High', {}, 'option', 'skip', contexts)).toMatchObject({ status: 'OK', code: null });
  });
});

describe('emptyCell', () => {
  it('leaves the field alone by default', () => {
    expect(plan(fieldTarget({ type: 'text' }), ' ', { field: 'x' })).toMatchObject({ status: 'SKIP', code: null, after: undefined });
  });

  it('clears only when asked, and only if there is something to clear', () => {
    expect(plan(fieldTarget({ type: 'text' }), '', { field: 'x' }, 'text', 'clear')).toMatchObject({ status: 'OK', before: 'x', after: null, beforeText: 'x', afterText: '' });
    expect(plan(fieldTarget({ type: 'text' }), '', {}, 'text', 'clear')).toMatchObject({ status: 'NOOP', code: 'ALREADY_EQUAL' });
    expect(plan(propTarget('a'), '', { property: { a: 1, b: 2 } }, 'text', 'clear')).toMatchObject({ status: 'OK', before: 1, after: undefined });
  });
});

describe('labels', () => {
  it('adds to the current labels by default and ignores order', () => {
    expect(plan(fieldTarget({ type: 'labels' }), 'b;c', { field: ['a', 'b'] }, 'labels')).toMatchObject({ status: 'OK', after: ['a', 'b', 'c'], afterText: 'a, b, c' });
    expect(plan(fieldTarget({ type: 'labels' }), 'b', { field: ['a', 'b'] }, 'labels')).toMatchObject({ status: 'NOOP' });
    expect(plan(fieldTarget({ type: 'labels', labelsMode: 'replace' }), 'b;a', { field: ['a', 'b'] }, 'labels')).toMatchObject({ status: 'NOOP' });
    expect(plan(fieldTarget({ type: 'labels', labelsMode: 'replace' }), 'c', { field: ['a'] }, 'labels')).toMatchObject({ after: ['c'] });
  });
});

describe('issue properties', () => {
  it('writes one path and leaves the rest', () => {
    expect(plan(propTarget('a.b'), '1', { property: { a: { b: 1, c: 2 } } })).toMatchObject({ status: 'NOOP' });
    expect(plan(propTarget('a.b'), '3', { property: { a: { b: 1 } } })).toMatchObject({ status: 'OK', before: 1, after: 3 });
    expect(plan(propTarget('a.b'), '3', {})).toMatchObject({ status: 'OK', before: undefined, after: 3, beforeText: '' });
  });

  it('merges or replaces a whole property', () => {
    const p = { propertyKey: 'p', kind: 'property' as const };
    expect(propertyAfter(p, { a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
    expect(propertyAfter({ ...p, mode: 'replace' }, { a: 1 }, { b: 2 })).toEqual({ b: 2 });
    expect(propertyAfter({ ...p, mode: 'replace', path: 'x.y' }, { a: 1 }, 5)).toEqual({ x: { y: 5 } });
    expect(propertyAfter(p, { a: 1 }, 'text')).toBe('text');
    expect(propertyBefore({ ...p, mode: 'replace', path: 'x' }, { x: 1 })).toEqual({ x: 1 });
    expect(getPath({ a: [1] }, 'a.b')).toBeUndefined();
    expect(getPath({}, 'constructor')).toBeUndefined();
  });
});

describe('normalizeField: Jira read form → write form', () => {
  const person = { self: 'https://x', accountId: 'a1', displayName: 'Ada', active: true };
  it.each<[FieldKind, Json | undefined, Json]>([
    ['option', { self: 'https://x', id: '3', value: 'High' }, { id: '3' }],
    ['user', person, { accountId: 'a1' }],
    ['number', 7, 7],
    ['date', '2025-01-15', '2025-01-15'],
    ['datetime', '2025-01-15T10:00:00.000+0600', '2025-01-15T04:00:00.000+0000'],
    ['labels', null, []],
    ['labels', ['b'], ['b']],
    ['paragraph', { type: 'doc', version: 1, content: [] }, null],
    ['text', '', null],
    ['text', undefined, null],
  ])('%s', (kind, raw, expected) => {
    expect(normalizeField(kind, raw)).toEqual(expected);
  });

  it('keeps ADF but ignores the IDs Jira adds when comparing', () => {
    const doc = (attrs: Record<string, Json>): Json => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', attrs, content: [{ type: 'text', text: 'x' }] }] });
    expect(valueKey('paragraph', doc({ localId: 'q' }))).toBe(valueKey('paragraph', doc({})));
    expect(valueKey('property', undefined)).not.toBe(valueKey('property', null));
  });

  it('shows names, not IDs', () => {
    expect(displayField('option', { id: '3', value: 'High' })).toBe('High');
    expect(displayField('user', person)).toBe('Ada');
    expect(displayField('user', { accountId: 'a1' })).toBe('user');
    expect(displayField('number', null)).toBe('');
    expect(displayJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(displayText('x'.repeat(500))).toHaveLength(200);
  });
});
