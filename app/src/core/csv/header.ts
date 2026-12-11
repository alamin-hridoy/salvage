import { LIMITS } from './limits';

export type HeaderIssue =
  | { code: 'EMPTY_HEADER' }
  | { code: 'TOO_MANY_COLUMNS'; count: number; max: number }
  | { code: 'BLANK_COLUMN_NAME'; column: number }
  | { code: 'COLUMN_NAME_TOO_LONG'; column: number; max: number }
  | { code: 'DUPLICATE_COLUMN_NAME'; column: number; firstColumn: number };

export type HeaderResult = { ok: true; header: string[] } | { ok: false; issues: HeaderIssue[] };

/**
 * Checks a CSV header row. Names are trimmed. Column numbers in issues are 1-based, as a
 * spreadsheet shows them.
 */
export function validateHeader(raw: readonly string[]): HeaderResult {
  const header = raw.map((name) => name.trim());
  if (header.length === 0 || header.every((name) => name === '')) {
    return { ok: false, issues: [{ code: 'EMPTY_HEADER' }] };
  }
  const issues: HeaderIssue[] = [];
  if (header.length > LIMITS.maxColumns) {
    issues.push({ code: 'TOO_MANY_COLUMNS', count: header.length, max: LIMITS.maxColumns });
  }
  const firstSeen = new Map<string, number>();
  header.forEach((name, i) => {
    const column = i + 1;
    if (name === '') {
      issues.push({ code: 'BLANK_COLUMN_NAME', column });
      return;
    }
    if (name.length > LIMITS.maxColumnNameLength) {
      issues.push({ code: 'COLUMN_NAME_TOO_LONG', column, max: LIMITS.maxColumnNameLength });
    }
    const first = firstSeen.get(name);
    if (first === undefined) firstSeen.set(name, column);
    else issues.push({ code: 'DUPLICATE_COLUMN_NAME', column, firstColumn: first });
  });
  return issues.length === 0 ? { ok: true, header } : { ok: false, issues };
}
