import { describe, expect, it } from 'vitest';
import { inferType, isValidDate, parseDate, profileColumns, type ColumnProfile } from '../../../src/core/csv/profile';
import { readFixture } from '../../helpers/csv';

describe('profileColumns on the risk-register fixture', () => {
  const { header, rows } = readFixture('risk-register-export.csv');
  const profile = profileColumns(header, rows);
  const col = (name: string): ColumnProfile => {
    const found = profile.columns.find((c) => c.name === name);
    if (!found) throw new Error(`no column ${name}`);
    return found;
  };

  it('counts 35 rows and 7 columns', () => {
    expect(profile).toMatchObject({ version: 1, rowCount: 35, columnCount: 7 });
    expect(profile.columns.map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('issue_id is a Data Center issue ID with no bad values', () => {
    expect(col('issue_id')).toMatchObject({ type: 'dcIssueId', badCount: 0, emptyCount: 0, distinctCount: 33 });
  });

  it('review_date is a dd/MM/yyyy date with one impossible day (31/02)', () => {
    expect(col('review_date')).toMatchObject({
      type: 'date',
      dateFormat: 'dd/MM/yyyy',
      dateFormatAmbiguous: false,
      badCount: 1,
    });
  });

  it('score is a decimal with one bad value (n/a)', () => {
    expect(col('score')).toMatchObject({ type: 'decimal', badCount: 1, dateFormat: null });
  });

  it('owner is username-like', () => {
    expect(col('owner')).toMatchObject({ type: 'username-like', badCount: 0 });
  });

  it('risk_level stays text, with Critical among the top values', () => {
    const riskLevel = col('risk_level');
    expect(riskLevel.type).toBe('text');
    expect(riskLevel.top).toHaveLength(5);
    expect(riskLevel.top.map((t) => t.value)).toContain('Critical');
    const counts = riskLevel.top.map((t) => t.count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it('notes is text with one empty cell', () => {
    expect(col('notes')).toMatchObject({ type: 'text', emptyCount: 1, nullRate: 0.0286 });
  });

  it('parent_risk_id is a sparse Data Center issue ID column', () => {
    expect(col('parent_risk_id')).toMatchObject({ type: 'dcIssueId', emptyCount: 27, badCount: 0 });
  });

  it('keeps every sample and top value within 50 characters', () => {
    for (const c of profile.columns) {
      expect(c.samples.length).toBeLessThanOrEqual(5);
      for (const v of [...c.samples, ...c.top.map((t) => t.value)]) expect(Array.from(v).length).toBeLessThanOrEqual(50);
    }
  });
});

describe('profileColumns details', () => {
  it('truncates long values to 50 characters ending in an ellipsis', () => {
    const long = 'x'.repeat(80);
    const [column] = profileColumns(['notes'], [[long]]).columns;
    expect(column?.samples[0]).toBe(`${'x'.repeat(49)}…`);
    expect(column?.top[0]).toEqual({ value: `${'x'.repeat(49)}…`, count: 1 });
  });

  it('treats missing and whitespace-only cells as empty and trims values', () => {
    const { columns } = profileColumns(['a', 'b'], [['  x '], [' ', 'y'], ['x', '']]);
    expect(columns[0]).toMatchObject({ emptyCount: 1, distinctCount: 1, top: [{ value: 'x', count: 2 }] });
    expect(columns[1]).toMatchObject({ emptyCount: 2, distinctCount: 1, nullRate: 0.6667 });
  });

  it('handles a file with a header but no rows', () => {
    const profile = profileColumns(['a'], []);
    expect(profile.rowCount).toBe(0);
    expect(profile.columns[0]).toMatchObject({ type: 'empty', nullRate: 0, emptyCount: 0, top: [], samples: [] });
  });

  it('keeps first-seen order for samples and for tied top values', () => {
    const { columns } = profileColumns(['c'], [['b'], ['a'], ['b'], ['c'], ['a']]);
    expect(columns[0]?.samples).toEqual(['b', 'a', 'c']);
    expect(columns[0]?.top).toEqual([
      { value: 'b', count: 2 },
      { value: 'a', count: 2 },
      { value: 'c', count: 1 },
    ]);
  });
});

describe('inferType', () => {
  const t = (name: string, values: string[]) => inferType(name, values).type;

  it('recognises each type', () => {
    expect(t('x', [])).toBe('empty');
    expect(t('done', ['true', 'False', 'YES', 'no'])).toBe('boolean');
    expect(t('count', ['1', '-2', '+3'])).toBe('integer');
    expect(t('ratio', ['1', '2.5', '.5'])).toBe('decimal');
    expect(t('when', ['2025-01-15T10:00:00Z', '2025-01-16 09:30', '2025-02-01 23:59:59.123+05:30'])).toBe('datetime');
    expect(t('key', ['ACME-1', 'OPS_2-10'])).toBe('issueKey');
    expect(t('mail', ['a@example.com', 'b.c@example.org'])).toBe('email');
    expect(t('notes', ['hello world', 'two words'])).toBe('text');
  });

  it('uses the header to tell Data Center issue IDs from plain integers', () => {
    expect(t('issue_id', ['10001', '10002'])).toBe('dcIssueId');
    expect(t('ID', ['5'])).toBe('dcIssueId');
    expect(t('issueId', ['5'])).toBe('dcIssueId');
    expect(t('parent risk id', ['5'])).toBe('dcIssueId');
    expect(t('paid', ['5'])).toBe('integer');
    expect(t('issue_id', ['10001', '-3'])).toBe('integer');
    expect(t('issue_id', ['0'])).toBe('integer');
  });

  it('needs 90% of non-empty values to fit a type', () => {
    const nine = Array.from({ length: 9 }, (_, i) => String(i + 1));
    expect(inferType('n', [...nine, 'n/a'])).toMatchObject({ type: 'integer', badCount: 1 });
    expect(t('n', [...nine.slice(0, 8), 'n/a', 'x'])).toBe('text');
  });

  it('detects date formats and flags day/month ambiguity', () => {
    expect(inferType('d', ['2025-01-15', '2025-1-5'])).toMatchObject({ type: 'date', dateFormat: 'yyyy-MM-dd', badCount: 0 });
    expect(inferType('d', ['15/01/2025', '03/04/2025'])).toMatchObject({ dateFormat: 'dd/MM/yyyy', dateFormatAmbiguous: false });
    expect(inferType('d', ['01/15/2025', '03/04/2025'])).toMatchObject({ dateFormat: 'MM/dd/yyyy', dateFormatAmbiguous: false });
    expect(inferType('d', ['03/04/2025', '05/06/2025'])).toMatchObject({ dateFormat: 'dd/MM/yyyy', dateFormatAmbiguous: true });
    expect(inferType('d', ['15.01.2025'])).toMatchObject({ dateFormat: 'dd.MM.yyyy', dateFormatAmbiguous: false });
  });

  it('tells usernames from capitalised option values', () => {
    expect(t('owner', ['JDoe', 'ASmith'])).toBe('username-like');
    expect(t('login', ['jdoe', 'asmith', 'b.wayne'])).toBe('username-like');
    expect(t('handle', ['jdoe', 'asmith', 'bwayne', 'Ghost', 'kent'])).toBe('username-like');
    expect(t('level', ['Low', 'High', 'Medium'])).toBe('text');
  });

  it('rejects impossible datetimes', () => {
    expect(t('when', ['2025-02-30 10:00'])).toBe('text');
    expect(t('when', ['2025-01-15 24:00'])).toBe('text');
    expect(t('when', ['2025-01-15 10:60'])).toBe('text');
    expect(t('when', ['2025-01-15 10:00:60'])).toBe('text');
  });
});

describe('dates', () => {
  it('knows leap years and month lengths', () => {
    expect(isValidDate(2024, 2, 29)).toBe(true);
    expect(isValidDate(2025, 2, 29)).toBe(false);
    expect(isValidDate(1900, 2, 29)).toBe(false);
    expect(isValidDate(2000, 2, 29)).toBe(true);
    expect(isValidDate(2025, 4, 31)).toBe(false);
    expect(isValidDate(2025, 13, 1)).toBe(false);
    expect(isValidDate(2025, 0, 1)).toBe(false);
    expect(isValidDate(0, 1, 1)).toBe(false);
    expect(isValidDate(2025, 1, 0)).toBe(false);
  });

  it('parses each supported format', () => {
    expect(parseDate('2025-01-15', 'yyyy-MM-dd')).toEqual({ year: 2025, month: 1, day: 15 });
    expect(parseDate('15/01/2025', 'dd/MM/yyyy')).toEqual({ year: 2025, month: 1, day: 15 });
    expect(parseDate('01/15/2025', 'MM/dd/yyyy')).toEqual({ year: 2025, month: 1, day: 15 });
    expect(parseDate('15.01.2025', 'dd.MM.yyyy')).toEqual({ year: 2025, month: 1, day: 15 });
    expect(parseDate('31/02/2025', 'dd/MM/yyyy')).toBeNull();
    expect(parseDate('15-01-2025', 'dd/MM/yyyy')).toBeNull();
  });
});
