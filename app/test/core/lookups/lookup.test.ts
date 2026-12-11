import { describe, expect, it } from 'vitest';
import {
  detectLookupKind,
  fillAdminEmail,
  headerMatches,
  lookupKey,
  MAX_REPORTED_ISSUES,
  validateLookup,
} from '../../../src/core/lookups/lookup';
import { LIMITS } from '../../../src/core/csv/limits';
import { readFixture } from '../../helpers/csv';

describe('validateLookup on the fixtures', () => {
  it('accepts the issue ID map', () => {
    const { header, rows } = readFixture('issue-id-map.csv');
    const result = validateLookup('issueIdMap', header, rows);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(rows.length);
    expect(result.entries[0]).toEqual({ from: '10001', to: 'ACME-1' });
    expect(result.entries.some((e) => e.from === '10031')).toBe(false);
    expect(result.entries.find((e) => e.from === '10040')?.to).toBe('ACME-999');
  });

  it('accepts the user map once the admin email is filled in', () => {
    const { header, rows } = readFixture('user-map.csv');
    const filled = rows.map((r) => r.map((cell) => fillAdminEmail(cell, 'admin@example.com')));
    const result = validateLookup('userMap', header, filled);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.find((e) => e.from === 'jdoe')?.to).toBe('admin@example.com');
    expect(result.entries.some((e) => e.from === 'ghost')).toBe(false);
  });

  it('rejects the user map when it is uploaded as the issue ID map', () => {
    const { header, rows } = readFixture('user-map.csv');
    expect(validateLookup('issueIdMap', header, rows)).toEqual({
      ok: false,
      issues: [{ code: 'BAD_HEADER', expected: 'dc_issue_id,issue_key' }],
      issueCount: 1,
    });
  });
});

describe('validateLookup rules', () => {
  const header = ['dc_user', 'email'];

  it('matches headers ignoring case and spaces, but not extra columns', () => {
    expect(headerMatches('userMap', [' DC_User ', 'Email'])).toBe(true);
    expect(headerMatches('userMap', ['dc_user', 'email', 'x'])).toBe(false);
  });

  it('detects which lookup map a header belongs to', () => {
    expect(detectLookupKind(readFixture('issue-id-map.csv').header)).toBe('issueIdMap');
    expect(detectLookupKind(readFixture('user-map.csv').header)).toBe('userMap');
    expect(detectLookupKind([' Email ', 'DC_USER'])).toBeNull();
    expect(detectLookupKind(readFixture('risk-register-export.csv').header)).toBeNull();
  });

  it('compares user-map keys ignoring case, issue-ID keys exactly', () => {
    expect(lookupKey('userMap', ' JDoe ')).toBe('jdoe');
    expect(lookupKey('issueIdMap', ' 10001 ')).toBe('10001');
  });

  it('drops exact duplicates (after case folding) and keeps the first', () => {
    const result = validateLookup('userMap', header, [
      ['jdoe', 'a@example.com'],
      ['JDOE', 'a@example.com'],
    ]);
    expect(result).toEqual({ ok: true, entries: [{ from: 'jdoe', to: 'a@example.com' }], duplicatesDropped: 1 });
  });

  it('rejects a key mapped to two different values', () => {
    const result = validateLookup('userMap', header, [
      ['jdoe', 'a@example.com'],
      ['JDoe', 'b@example.com'],
    ]);
    expect(result).toEqual({ ok: false, issues: [{ code: 'CONFLICTING_DUPLICATE', rowNo: 2, firstRowNo: 1 }], issueCount: 1 });
  });

  it('reports empty values, wrong cell counts and over-long values by row', () => {
    const result = validateLookup('userMap', header, [
      ['', 'a@example.com'],
      ['x'],
      ['y', 'z'.repeat(256)],
    ]);
    expect(result).toEqual({
      ok: false,
      issues: [
        { code: 'EMPTY_VALUE', rowNo: 1 },
        { code: 'WRONG_CELL_COUNT', rowNo: 2 },
        { code: 'VALUE_TOO_LONG', rowNo: 3, max: 255 },
      ],
      issueCount: 3,
    });
  });

  it('caps the reported issues', () => {
    const rows = Array.from({ length: 30 }, () => ['', '']);
    const result = validateLookup('userMap', header, rows);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toHaveLength(MAX_REPORTED_ISSUES);
    expect(result.issueCount).toBe(30);
  });

  it('rejects too many entries up front', () => {
    const rows = Array.from({ length: LIMITS.maxLookupEntries + 1 }, (_, i) => [String(i), 'x']);
    expect(validateLookup('issueIdMap', ['dc_issue_id', 'issue_key'], rows)).toMatchObject({
      ok: false,
      issues: [{ code: 'TOO_MANY_ENTRIES', count: LIMITS.maxLookupEntries + 1 }],
    });
  });
});

describe('fillAdminEmail', () => {
  it('replaces every placeholder', () => {
    expect(fillAdminEmail('a,{{ADMIN_EMAIL}}\nb,{{ADMIN_EMAIL}}', 'me@example.com')).toBe('a,me@example.com\nb,me@example.com');
  });
});
