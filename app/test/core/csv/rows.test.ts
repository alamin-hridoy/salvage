import { describe, expect, it } from 'vitest';
import { alignRows } from '../../../src/core/csv/rows';

describe('alignRows', () => {
  it('keeps rows that already fit', () => {
    expect(alignRows(2, [['a', 'b']])).toEqual({ ok: true, rows: [['a', 'b']] });
  });

  it('pads short rows with empty cells', () => {
    expect(alignRows(3, [['a'], []])).toEqual({ ok: true, rows: [['a', '', ''], ['', '', '']] });
  });

  it('drops extra cells that are empty or blank', () => {
    expect(alignRows(2, [['a', 'b', '', ' ']])).toEqual({ ok: true, rows: [['a', 'b']] });
  });

  it('refuses a row with a non-empty extra cell, naming the row', () => {
    expect(alignRows(2, [['a', 'b'], ['c', 'd', 'e']])).toEqual({ ok: false, code: 'TOO_MANY_CELLS', rowNo: 2, cells: 3, expected: 2 });
  });

  it('does not change its input', () => {
    const rows = [['a']];
    alignRows(2, rows);
    expect(rows).toEqual([['a']]);
  });
});
