import type { Locator } from '../mapping/schema';
import type { ErrorCode } from '../plan/codes';

export const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9_]+-[1-9]\d*$/;

export type Located = { ok: true; issueKey: string } | { ok: false; code: ErrorCode; detail: string };

/** Row → Cloud issue key (SPEC §2 item 3). Whether the issue exists is checked later, in bulk. */
export function locate(locator: Locator, cell: string, issueIdMap: ReadonlyMap<string, string>): Located {
  const value = cell.trim();
  if (locator.mode === 'issueKey') {
    if (value === '') return { ok: false, code: 'ISSUE_NOT_FOUND', detail: 'The issue key cell is empty.' };
    if (!ISSUE_KEY_RE.test(value)) return { ok: false, code: 'ISSUE_NOT_FOUND', detail: 'The cell isn’t an issue key.' };
    return { ok: true, issueKey: value.toUpperCase() };
  }
  if (value === '') return { ok: false, code: 'NOT_IN_ID_MAP', detail: 'The issue ID cell is empty.' };
  const key = issueIdMap.get(value);
  if (key === undefined) return { ok: false, code: 'NOT_IN_ID_MAP', detail: 'This Data Center issue ID isn’t in the issue ID map.' };
  return { ok: true, issueKey: key.trim().toUpperCase() };
}
