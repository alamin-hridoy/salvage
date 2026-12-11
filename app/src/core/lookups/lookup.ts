import { LIMITS } from '../csv/limits';

export type LookupKind = 'issueIdMap' | 'userMap';
export const LOOKUP_KINDS: readonly LookupKind[] = ['issueIdMap', 'userMap'];

/** Fixed headers (03-DATA-MODEL "Lookup maps"). */
export const LOOKUP_HEADERS: Readonly<Record<LookupKind, readonly [string, string]>> = {
  issueIdMap: ['dc_issue_id', 'issue_key'],
  userMap: ['dc_user', 'email'],
};

/** Placeholder in the bundled demo user map (fixtures/README.md). */
export const ADMIN_EMAIL_PLACEHOLDER = '{{ADMIN_EMAIL}}';

export interface LookupEntry {
  from: string;
  to: string;
}

export type LookupIssue =
  | { code: 'BAD_HEADER'; expected: string }
  | { code: 'TOO_MANY_ENTRIES'; count: number; max: number }
  | { code: 'WRONG_CELL_COUNT'; rowNo: number }
  | { code: 'EMPTY_VALUE'; rowNo: number }
  | { code: 'VALUE_TOO_LONG'; rowNo: number; max: number }
  | { code: 'CONFLICTING_DUPLICATE'; rowNo: number; firstRowNo: number };

export type LookupResult =
  | { ok: true; entries: LookupEntry[]; duplicatesDropped: number }
  | { ok: false; issues: LookupIssue[]; issueCount: number };

/** At most this many issues come back, so one bad file can't produce a huge response. */
export const MAX_REPORTED_ISSUES = 20;

/**
 * The key a lookup is stored and matched under. User-map keys ignore case: Data Center
 * usernames are case-insensitive, and the M3 user transform lowercases before looking up.
 */
export function lookupKey(kind: LookupKind, value: string): string {
  const trimmed = value.trim();
  return kind === 'userMap' ? trimmed.toLowerCase() : trimmed;
}

export function headerMatches(kind: LookupKind, header: readonly string[]): boolean {
  const expected = LOOKUP_HEADERS[kind];
  return (
    header.length === expected.length &&
    header.every((name, i) => name.trim().toLowerCase() === expected[i])
  );
}

/** Which lookup map this header belongs to, if any. Stops a map being uploaded as an import. */
export function detectLookupKind(header: readonly string[]): LookupKind | null {
  return LOOKUP_KINDS.find((kind) => headerMatches(kind, header)) ?? null;
}

/**
 * Validates a lookup map CSV (header plus rows of two cells). Exact duplicates are dropped; a key
 * mapped to two different values rejects the file, because the dry run couldn't pick one.
 */
export function validateLookup(kind: LookupKind, header: readonly string[], rows: readonly (readonly string[])[]): LookupResult {
  if (!headerMatches(kind, header)) {
    return { ok: false, issues: [{ code: 'BAD_HEADER', expected: LOOKUP_HEADERS[kind].join(',') }], issueCount: 1 };
  }
  if (rows.length > LIMITS.maxLookupEntries) {
    return {
      ok: false,
      issues: [{ code: 'TOO_MANY_ENTRIES', count: rows.length, max: LIMITS.maxLookupEntries }],
      issueCount: 1,
    };
  }
  const issues: LookupIssue[] = [];
  const seen = new Map<string, { to: string; rowNo: number }>();
  const entries: LookupEntry[] = [];
  let duplicatesDropped = 0;

  rows.forEach((row, i) => {
    const rowNo = i + 1;
    if (row.length !== 2) {
      issues.push({ code: 'WRONG_CELL_COUNT', rowNo });
      return;
    }
    const from = lookupKey(kind, row[0] ?? '');
    const to = (row[1] ?? '').trim();
    if (from === '' || to === '') {
      issues.push({ code: 'EMPTY_VALUE', rowNo });
      return;
    }
    if (from.length > LIMITS.maxLookupValueLength || to.length > LIMITS.maxLookupValueLength) {
      issues.push({ code: 'VALUE_TOO_LONG', rowNo, max: LIMITS.maxLookupValueLength });
      return;
    }
    const previous = seen.get(from);
    if (previous === undefined) {
      seen.set(from, { to, rowNo });
      entries.push({ from, to });
    } else if (previous.to === to) {
      duplicatesDropped += 1;
    } else {
      issues.push({ code: 'CONFLICTING_DUPLICATE', rowNo, firstRowNo: previous.rowNo });
    }
  });

  if (issues.length > 0) {
    return { ok: false, issues: issues.slice(0, MAX_REPORTED_ISSUES), issueCount: issues.length };
  }
  return { ok: true, entries, duplicatesDropped };
}

/** Fills the demo user map's placeholder with the admin's own email (SPEC §2 item 9). */
export function fillAdminEmail(csvText: string, email: string): string {
  return csvText.split(ADMIN_EMAIL_PLACEHOLDER).join(email);
}
