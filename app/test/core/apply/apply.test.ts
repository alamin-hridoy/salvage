import { describe, expect, it } from 'vitest';
import { judge, type Values } from '../../../src/core/apply/drift';
import { planIssue, writingCells, type StoredCell } from '../../../src/core/apply/issue-writes';
import { composeProperty, pathBlocked } from '../../../src/core/apply/property-write';
import type { Json } from '../../../src/core/json';
import type { Mapping, PropertyTarget } from '../../../src/core/mapping/schema';
import { redact } from '../../../src/core/redact';
import { textToAdf } from '../../../src/core/transform/adf';
import { DEMO_MAPPING, demoIssues, FIELD, PROPERTY_KEY, SNAPSHOTS } from '../../helpers/demo-site';

describe('judge', () => {
  const values = (current: Json | undefined): Values => ({ current, expected: 1, wanted: 2 });
  it.each([
    ['APPLY', 1, false, 'WRITE'],
    ['APPLY', 1, true, 'WRITE'],
    ['APPLY', 2, true, 'ALREADY_WRITTEN'],
    // Someone else typed the same value first: it's theirs, so a rollback must not touch it.
    ['APPLY', 2, false, 'DRIFT'],
    ['APPLY', 3, true, 'DRIFT'],
    ['ROLLBACK', 1, false, 'WRITE'],
    ['ROLLBACK', 2, true, 'ALREADY_WRITTEN'],
    ['ROLLBACK', 2, false, 'ALREADY_EQUAL'],
    ['ROLLBACK', 3, false, 'DRIFT'],
    ['ROLLBACK', undefined, false, 'DRIFT'],
  ] as const)('%s, now %s, resumed %s → %s', (mode, current, resumed, verdict) => {
    expect(judge(mode, 'number', values(current), resumed)).toBe(verdict);
  });

  it('ignores what Jira adds to a document and the order of labels', () => {
    const doc = textToAdf('a') as { content: Record<string, Json>[] } & Record<string, Json>;
    const stored = { ...doc, content: doc.content.map((p) => ({ ...p, attrs: { localId: 'x' } })) };
    expect(judge('ROLLBACK', 'paragraph', { current: stored, expected: doc, wanted: null }, false)).toBe('WRITE');
    expect(judge('APPLY', 'labels', { current: ['b', 'a'], expected: ['a', 'b'], wanted: ['c'] }, false)).toBe('WRITE');
  });

  it('tells an absent property from null', () => {
    expect(judge('APPLY', 'property', { current: null, expected: undefined, wanted: 1 }, false)).toBe('DRIFT');
  });
});

describe('composeProperty', () => {
  const at = (path: string | undefined, mode?: 'merge' | 'replace'): PropertyTarget => ({
    kind: 'property',
    propertyKey: 'k',
    ...(path === undefined ? {} : { path }),
    ...(mode === undefined ? {} : { mode }),
  });
  it('merges several paths and keeps everything else', () => {
    expect(composeProperty({ keep: 1, a: { x: 1 } }, [{ target: at('a.b'), value: 2 }, { target: at('c'), value: 3 }])).toEqual({ keep: 1, a: { x: 1, b: 2 }, c: 3 });
    expect(composeProperty(undefined, [{ target: at('a.b.c'), value: 1 }])).toEqual({ a: { b: { c: 1 } } });
  });
  it('writes the whole value without a path or with replace', () => {
    expect(composeProperty({ old: 1 }, [{ target: at(undefined), value: [1] }])).toEqual([1]);
    expect(composeProperty({ old: 1 }, [{ target: at('a', 'replace'), value: { a: 1 } }])).toEqual({ a: 1 });
    expect(composeProperty({ old: 1 }, [{ target: at(undefined), value: undefined }])).toBeUndefined();
  });
  it('removes a path with the objects it leaves empty, and the property when nothing is left', () => {
    expect(composeProperty({ a: { b: { c: 1 } }, keep: 1 }, [{ target: at('a.b.c'), value: undefined }])).toEqual({ keep: 1 });
    expect(composeProperty({ a: { b: 1 } }, [{ target: at('a.b'), value: undefined }])).toBeUndefined();
    expect(composeProperty({ a: 1 }, [{ target: at('a.b'), value: undefined }, { target: at('z'), value: undefined }])).toEqual({ a: 1 });
  });
  it('treats __proto__ as an ordinary name', () => {
    const value = composeProperty({}, [{ target: at('__proto__.x'), value: 1 }]);
    expect(Object.hasOwn(value as object, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
  it.each([
    [undefined, false],
    [{}, false],
    [{ a: { b: 1 } }, false],
    [{ a: 'text' }, true],
    [{ a: null }, true],
    ['text', true],
    [[1], true],
  ] as [Json | undefined, boolean][])('pathBlocked(%j) is %s', (root, blocked) => {
    expect(pathBlocked(root, 'a.b')).toBe(blocked);
  });
});

describe('planIssue', () => {
  const fields = new Map(SNAPSHOTS.map((f) => [f.id, f]));
  const ctx = { mapping: DEMO_MAPPING, fields };
  const issue = demoIssues().get('ACME-2') ?? null;
  const cell = (targetIdx: number, before: Json | undefined, after: Json | undefined): StoredCell => ({ rowNo: 2, targetIdx, issueId: '50002', issueKey: 'ACME-2', before, after, beforeText: 'was', afterText: 'new' });
  const never = () => false;

  it('puts all fields in one edit and all paths of a property in one value', () => {
    const plan = planIssue('APPLY', ctx, '50002', [cell(0, null, { id: '4' }), cell(3, 7, 9), cell(5, undefined, 'ACME-1'), cell(6, undefined, 'x')], issue, never);
    expect(plan.fields.map((f) => [f.fieldId, f.value])).toEqual([[FIELD.riskLevel, { id: '4' }], [FIELD.riskScore, 9]]);
    expect(plan.properties).toMatchObject([{ key: PROPERTY_KEY, value: { parentRisk: 'ACME-1', migratedFrom: 'x' } }]);
    expect(writingCells(plan).map((c) => [c.targetIdx, c.status, c.code])).toEqual([[0, 'OK', 'WRITING'], [3, 'OK', 'WRITING'], [5, 'OK', 'WRITING'], [6, 'OK', 'WRITING']]);
  });

  it('leaves drifted cells out and still writes the rest', () => {
    const plan = planIssue('APPLY', ctx, '50002', [cell(0, null, { id: '4' }), cell(3, 1, 9)], issue, never);
    expect(plan.settled).toMatchObject([{ targetIdx: 3, status: 'DRIFT', code: 'CHANGED_AFTER_DRY_RUN' }]);
    expect(plan.fields).toHaveLength(1);
  });

  it('reverses the stored change for a rollback', () => {
    const plan = planIssue('ROLLBACK', ctx, '50002', [cell(3, null, 7)], issue, never);
    expect(plan.fields).toMatchObject([{ value: null, cell: { before: 7, after: null, beforeText: 'new', afterText: 'was' } }]);
  });

  it('fails every cell of an issue that is gone', () => {
    const plan = planIssue('APPLY', ctx, '50002', [cell(0, null, { id: '4' }), cell(5, undefined, 'x')], null, never);
    expect(plan.settled.map((c) => [c.status, c.code])).toEqual([['FAILED', 'ISSUE_NOT_FOUND'], ['FAILED', 'ISSUE_NOT_FOUND']]);
    expect(writingCells(plan)).toEqual([]);
  });

  it('refuses to replace a plain property value with an object', () => {
    const odd = issue === null ? null : { ...issue, properties: { [PROPERTY_KEY]: 'text' } };
    const plan = planIssue('APPLY', ctx, '50002', [cell(5, undefined, 'ACME-1')], odd, never);
    expect(plan.settled).toMatchObject([{ status: 'FAILED', code: 'PROPERTY_NOT_OBJECT' }]);
    expect(plan.properties).toEqual([]);
  });

  it('stops on a mapping or field that no longer matches the run', () => {
    const none: Mapping = { ...DEMO_MAPPING, targets: [] };
    expect(() => planIssue('APPLY', { mapping: none, fields }, '50002', [cell(0, null, 1)], issue, never)).toThrow('TARGET_MISSING');
    expect(() => planIssue('APPLY', { mapping: DEMO_MAPPING, fields: new Map() }, '50002', [cell(0, null, 1)], issue, never)).toThrow('FIELD_SNAPSHOT_MISSING');
  });
});

describe('redact', () => {
  it('masks emails, keeps one line and cuts long text', () => {
    expect(redact('User  "a.b@x.io"\nis (c@y.co) unknown')).toBe('User "[email]" is ([email]) unknown');
    expect(redact('x'.repeat(300))).toHaveLength(200);
    expect(redact('abcdef', 4)).toBe('abc…');
  });
});
