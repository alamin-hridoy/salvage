import { describe, expect, it } from 'vitest';
import { chunkRows } from '../../../src/core/csv/chunk';
import { validateHeader } from '../../../src/core/csv/header';
import { LIMITS, truncate, utf8Length } from '../../../src/core/csv/limits';
import { readFixture } from '../../helpers/csv';

describe('utf8Length', () => {
  it('matches TextEncoder for ASCII, accents, CJK, emoji and lone surrogates', () => {
    for (const s of ['', 'abc', 'é', 'Ω€', '日本語', '😀x', '\uD800', 'a\uD800b', '\uDC00']) {
      expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length);
    }
  });
});

describe('truncate', () => {
  it('keeps short values and cuts long ones by code point', () => {
    expect(truncate('short')).toBe('short');
    expect(truncate('x'.repeat(50))).toBe('x'.repeat(50));
    expect(truncate('😀'.repeat(60))).toBe(`${'😀'.repeat(49)}…`);
    expect(truncate('abcdef', 4)).toBe('abc…');
  });
});

describe('validateHeader', () => {
  it('accepts and trims a normal header', () => {
    expect(validateHeader([' issue_id ', 'owner'])).toEqual({ ok: true, header: ['issue_id', 'owner'] });
  });

  it('rejects an empty header', () => {
    expect(validateHeader([])).toEqual({ ok: false, issues: [{ code: 'EMPTY_HEADER' }] });
    expect(validateHeader(['', ' '])).toEqual({ ok: false, issues: [{ code: 'EMPTY_HEADER' }] });
  });

  it('reports blank, duplicate and over-long names with 1-based column numbers', () => {
    const result = validateHeader(['a', '', 'a', 'x'.repeat(101)]);
    expect(result).toEqual({
      ok: false,
      issues: [
        { code: 'BLANK_COLUMN_NAME', column: 2 },
        { code: 'DUPLICATE_COLUMN_NAME', column: 3, firstColumn: 1 },
        { code: 'COLUMN_NAME_TOO_LONG', column: 4, max: 100 },
      ],
    });
  });

  it('rejects more than 50 columns', () => {
    const header = Array.from({ length: 51 }, (_, i) => `c${i}`);
    expect(validateHeader(header)).toEqual({ ok: false, issues: [{ code: 'TOO_MANY_COLUMNS', count: 51, max: 50 }] });
    expect(validateHeader(header.slice(0, 50)).ok).toBe(true);
  });
});

describe('chunkRows', () => {
  it('puts the whole fixture in one chunk starting at row 1', () => {
    const { rows } = readFixture('risk-register-export.csv');
    const result = chunkRows(rows);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chunks).toHaveLength(1);
    expect(result.chunks[0]?.startRowNo).toBe(1);
    expect(result.chunks[0]?.rows).toHaveLength(35);
    expect(result.chunks[0]?.bytes).toBe(utf8Length(JSON.stringify(rows)));
  });

  it('splits so every chunk fits the budget, with contiguous row numbers', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => [String(i), 'é'.repeat(i % 97)]);
    const result = chunkRows(rows, { maxChunkBytes: 2_000, envelopeBytes: 100 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    let next = 1;
    for (const chunk of result.chunks) {
      expect(chunk.startRowNo).toBe(next);
      expect(chunk.bytes).toBe(utf8Length(JSON.stringify(chunk.rows)));
      expect(chunk.bytes).toBeLessThanOrEqual(1_900);
      next += chunk.rows.length;
    }
    expect(next).toBe(1001);
  });

  it('fails on a row bigger than one stored row, naming the row', () => {
    const rows = [['ok'], ['x'.repeat(LIMITS.maxRowJsonBytes)]];
    expect(chunkRows(rows)).toMatchObject({ ok: false, code: 'ROW_TOO_LARGE', rowNo: 2, max: LIMITS.maxRowJsonBytes });
  });

  it('fails on a row bigger than the request budget', () => {
    expect(chunkRows([['x'.repeat(300)]], { maxChunkBytes: 200, envelopeBytes: 0 })).toMatchObject({
      ok: false,
      rowNo: 1,
      max: 198,
    });
  });

  it('returns no chunks for no rows', () => {
    expect(chunkRows([])).toEqual({ ok: true, chunks: [] });
  });
});
