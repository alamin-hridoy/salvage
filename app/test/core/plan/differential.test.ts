import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { markDuplicates } from '../../../src/core/plan/duplicates';
import { jiraRefsNeeded, lookupKeysNeeded, planRows, type PlanContext, type PlannedCell } from '../../../src/core/plan/plan';
import { readFixture } from '../../helpers/csv';
import { ADMIN, DEMO_MAPPING, demoJira, demoLookups, FIELD, SNAPSHOTS } from '../../helpers/demo-site';

const source = readFixture('risk-register-export.csv');
const expected = readFixture('expected-cells.csv').rows;
const totals = JSON.parse(readFileSync(new URL('../../../../fixtures/expected-dry-run.json', import.meta.url), 'utf8')) as {
  cells: number;
  byStatus: Record<string, number>;
  problemsByCode: Record<string, number>;
  issuesWithChanges: number;
};

const ctx: PlanContext = { header: source.header, mapping: DEMO_MAPPING, fields: new Map(SNAPSHOTS.map((f) => [f.id, f])) };
const rows = source.rows.map((cells, i) => ({ rowNo: i + 1, cells }));
const plan = (batch: number): PlannedCell[] => {
  const cells: PlannedCell[] = [];
  for (let i = 0; i < rows.length; i += batch) cells.push(...planRows(ctx, rows.slice(i, i + batch), demoLookups(), demoJira()));
  return markDuplicates(cells);
};
const count = (values: string[]) => {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};

describe('differential test: planner vs fixtures/oracle.py', () => {
  // A batch of 1 puts every duplicate pair in different batches.
  it.each([500, 5, 1])('matches every expected cell with batches of %i rows', (batch) => {
    const actual = plan(batch).map((c) => [String(c.rowNo), String(c.targetIdx), c.issueKey ?? '', c.status, c.code ?? '']);
    expect(actual).toEqual(expected.map(([rowNo, idx, , key, status, code]) => [rowNo, idx, key, status, code]));
  });

  it('matches the expected totals', () => {
    const cells = plan(500);
    expect(cells).toHaveLength(totals.cells);
    expect(count(cells.map((c) => c.status))).toEqual(totals.byStatus);
    expect(count(cells.filter((c) => c.status === 'ERROR' || c.status === 'CONFLICT').map((c) => c.code ?? ''))).toEqual(totals.problemsByCode);
    expect(new Set(cells.filter((c) => c.status === 'OK').map((c) => c.issueId)).size).toBe(totals.issuesWithChanges);
  });

  it('plans the right values', () => {
    const cells = plan(500);
    const cell = (rowNo: number, targetIdx: number) => cells.find((c) => c.rowNo === rowNo && c.targetIdx === targetIdx);
    expect(cell(1, 0)).toMatchObject({ status: 'NOOP', code: 'ALREADY_EQUAL', beforeText: 'Low', afterText: 'Low' });
    expect(cell(4, 0)).toMatchObject({ status: 'OK', before: null, after: { id: '4' }, afterText: 'Severe' });
    expect(cell(4, 1)).toMatchObject({ after: { accountId: ADMIN.accountId }, afterText: ADMIN.displayName });
    expect(cell(1, 2)?.after).toBe('2025-01-15');
    expect(cell(18, 3)?.after).toBe(9.5);
    expect(cell(21, 4)?.after).toMatchObject({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph' }] });
    expect(cell(2, 5)).toMatchObject({ before: undefined, after: 'ACME-1', beforeText: '' });
    expect(cell(2, 6)?.after).toBe('Risk Register DC 4.2');
  });

  it('says in advance exactly which lookups, issues and people it needs', () => {
    const keys = lookupKeysNeeded(ctx, rows);
    expect(keys.userMap.sort()).toEqual(['asmith', 'bwayne', 'ghost', 'jdoe']);
    expect(keys.issueIdMap).toContain('10031');
    expect(keys.issueIdMap).not.toContain('');
    const refs = jiraRefsNeeded(ctx, rows, demoLookups());
    expect(refs.issueKeys).toHaveLength(32);
    expect(refs.emails.sort()).toEqual([ADMIN.email, 'nobody@example.invalid']);
  });

  it('refuses to plan a field it has no snapshot for', () => {
    expect(() => planRows({ ...ctx, fields: new Map() }, rows, demoLookups(), demoJira())).toThrow('FIELD_SNAPSHOT_MISSING');
    expect(FIELD.riskLevel).toBe(SNAPSHOTS[0]?.id);
  });
});
