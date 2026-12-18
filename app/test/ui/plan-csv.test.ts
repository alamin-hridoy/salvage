import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunCell } from '../../src/shared/resolver-types';

const bridge = vi.hoisted(() => ({ pages: [] as unknown[], calls: [] as unknown[] }));
vi.mock('../../static/admin/node_modules/@forge/bridge', () => ({
  invoke: (_key: string, payload: unknown) => {
    bridge.calls.push(payload);
    return Promise.resolve({ ok: true, schemaReady: true, data: bridge.pages.shift() });
  },
}));

import { fetchCells, planCsv } from '../../static/admin/src/runs/plan-csv';

const cell = (patch: Partial<RunCell>): RunCell => ({ rowNo: 1, targetIdx: 0, issueKey: 'ACME-1', status: 'OK', code: null, detail: null, beforeText: null, afterText: 'x', ...patch });
const targets = [{ column: 'notes', label: 'Mitigation notes' }, { column: null, label: 'salvage.risk.from' }];

beforeEach(() => {
  bridge.pages.length = 0;
  bridge.calls.length = 0;
});

describe('plan CSV', () => {
  it('has a byte order mark, one header and one line per cell', () => {
    const lines = planCsv([cell({ beforeText: 'a, "b"' }), cell({ rowNo: 2, targetIdx: 1, issueKey: null, status: 'ERROR', code: 'NOT_IN_ID_MAP', detail: 'why', afterText: null })], targets).split('\r\n');
    expect(lines).toEqual([
      '\uFEFFrow,issue,column,target,status,code,reason,before,after',
      '1,ACME-1,notes,Mitigation notes,OK,,,"a, ""b""",x',
      '2,,,salvage.risk.from,ERROR,NOT_IN_ID_MAP,why,,',
    ]);
  });

  it('stops spreadsheets from running cell values as formulas', () => {
    for (const value of ['=HYPERLINK("http://x")', '+1', '-1', '@SUM(A1)']) {
      const line = planCsv([cell({ afterText: value })], targets).split('\r\n')[1] ?? '';
      expect(line).toContain(`"'${value.replaceAll('"', '""')}"`);
    }
  });

  it('reads every page, from where the last one ended', async () => {
    bridge.pages.push({ cells: [cell({})], next: { afterRow: 1, afterTarget: 0 } }, { cells: [cell({ rowNo: 2 })], next: null });
    const progress: number[] = [];
    expect((await fetchCells('run', (n) => progress.push(n))).map((c) => c.rowNo)).toEqual([1, 2]);
    expect(progress).toEqual([1, 2]);
    expect(bridge.calls).toMatchObject([{ afterRow: 0, afterTarget: -1, limit: 500 }, { afterRow: 1, afterTarget: 0, limit: 500 }]);
  });
});
