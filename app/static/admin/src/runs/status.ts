import type { ChoiceOption } from '../ui/Choice';

type Look = 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';

interface CellLook {
  label: string;
  help: string;
  look: Look;
}

/** Cell statuses in the order people read them (03-DATA-MODEL "Status codes"). */
const CELLS: Readonly<Record<string, CellLook>> = {
  OK: { label: 'OK', help: 'will change', look: 'success' },
  NOOP: { label: 'No change', help: 'already correct, or a repeated row', look: 'default' },
  SKIP: { label: 'Skipped', help: 'empty cell', look: 'default' },
  ERROR: { label: 'Error', help: 'can’t be written', look: 'removed' },
  CONFLICT: { label: 'Conflict', help: 'rows disagree', look: 'moved' },
  DRIFT: { label: 'Drift', help: 'changed in Jira meanwhile', look: 'moved' },
  APPLIED: { label: 'Applied', help: 'written to Jira', look: 'success' },
  FAILED: { label: 'Failed', help: 'Jira refused it', look: 'removed' },
  ROLLED_BACK: { label: 'Rolled back', help: 'old value restored', look: 'new' },
};
/** A cell an apply or rollback has sent to Jira without an answer yet (code WRITING). */
const WRITING: CellLook = { label: 'Unconfirmed', help: 'sent, no answer yet', look: 'inprogress' };
/** Shown even at zero. */
const ALWAYS: Readonly<Record<string, readonly string[]>> = {
  DRY_RUN: ['OK', 'NOOP', 'SKIP', 'ERROR', 'CONFLICT'],
  APPLY: ['APPLIED', 'DRIFT', 'FAILED'],
  ROLLBACK: ['ROLLED_BACK', 'DRIFT', 'FAILED'],
};

export const cellLook = (status: string, kind: string): CellLook =>
  status === 'OK' && kind !== 'DRY_RUN' ? WRITING : (CELLS[status] ?? { label: status, help: '', look: 'default' });

/** The usual statuses for this kind of run, then any others that occur. */
export function statusesOf(counts: Readonly<Record<string, number>>, kind: string): string[] {
  const always = ALWAYS[kind] ?? [];
  return [...always, ...Object.keys(CELLS).filter((s) => !always.includes(s) && (counts[s] ?? 0) > 0)];
}

export const statusChoices = (counts: Readonly<Record<string, number>>, kind: string): ChoiceOption<string>[] => [
  { value: '', label: 'All cells' },
  ...statusesOf(counts, kind).map((value) => ({ value, label: `${cellLook(value, kind).label} (${counts[value] ?? 0})` })),
];

/** Reasons for cells that need no fixing; problems carry their own text in `detail`. */
const REASONS: Readonly<Record<string, string>> = {
  ALREADY_EQUAL: 'Jira already has this value',
  DUPLICATE_SAME: 'Same as an earlier row',
  DUPLICATE_DIFFERENT: 'Another row has a different value',
  CHANGED_AFTER_DRY_RUN: 'Changed in Jira after the dry run',
  CHANGED_AFTER_APPLY: 'Changed in Jira after the import',
  ISSUE_NOT_FOUND: 'The issue is gone, or Salvage can’t see it',
  PROPERTY_NOT_OBJECT: 'The property holds a plain value',
  ACCOUNT_CLOSED: 'This person’s account was closed',
  WRITING: 'Salvage stopped before Jira confirmed this change',
};
export const reasonText = (code: string | null, detail: string | null): string => detail ?? (code === null ? '' : (REASONS[code] ?? code));

const RUNS: Readonly<Record<string, { label: string; look: Look }>> = {
  QUEUED: { label: 'Waiting', look: 'default' },
  RUNNING: { label: 'Running', look: 'inprogress' },
  DONE: { label: 'Done', look: 'success' },
  FAILED: { label: 'Failed', look: 'removed' },
  CANCELLED: { label: 'Cancelled', look: 'default' },
};
export const runLook = (status: string) => RUNS[status] ?? { label: status, look: 'default' as const };

const KINDS: Readonly<Record<string, string>> = { DRY_RUN: 'Dry run', APPLY: 'Apply', ROLLBACK: 'Rollback' };
export const kindName = (kind: string): string => KINDS[kind] ?? kind;

export const isActive = (status: string): boolean => status === 'QUEUED' || status === 'RUNNING';

/** Why a run FAILED, from its stored error code (`JIRA_<http status>`, or one of Salvage's own). */
export function runFailure(code: string | null, kind: string): string {
  const retry = kind === 'DRY_RUN' ? 'start the dry run again' : kind === 'APPLY' ? 'start a new dry run and apply what is left, or roll this run back' : 'start the rollback again';
  if (code === 'RATE_LIMITED_GAVE_UP') return `Jira kept limiting requests. Wait an hour, then ${retry}.`;
  if (code === 'JIRA_401' || code === 'JIRA_403') return `Jira didn’t give Salvage access to the issues. Ask a site admin to approve the app’s latest permissions, then ${retry}.`;
  if (code?.startsWith('JIRA_') === true) return `Jira kept failing (HTTP ${code.slice('JIRA_'.length)}). Wait a few minutes, then ${retry}.`;
  if (code === 'RUN_DATA_MISSING') return 'The import or its mapping was deleted while the run was going.';
  if (code === 'QUEUE_FAILED') return 'The run could not be queued. Start it again.';
  return `Something went wrong in Salvage (${code ?? 'no code'}). Check the app logs, then ${retry}.`;
}

/** “about 3 min left”, from the time used so far; empty until there's enough to go on. */
export function timeLeft(startedAt: string, done: number, now: number): string {
  if (done < 0.05 || done >= 1) return '';
  const seconds = ((now - Date.parse(startedAt)) / 1000) * ((1 - done) / done);
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  return seconds < 60 ? 'less than a minute left' : `about ${Math.ceil(seconds / 60)} min left`;
}
