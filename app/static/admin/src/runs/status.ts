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
const DRY_RUN = ['OK', 'NOOP', 'SKIP', 'ERROR', 'CONFLICT'];

export const cellLook = (status: string): CellLook => CELLS[status] ?? { label: status, help: '', look: 'default' };

/** The dry-run statuses (even at zero), then any others that occur. */
export const statusesOf = (counts: Readonly<Record<string, number>>): string[] => [...DRY_RUN, ...Object.keys(CELLS).filter((s) => !DRY_RUN.includes(s) && (counts[s] ?? 0) > 0)];

export const statusChoices = (counts: Readonly<Record<string, number>>): ChoiceOption<string>[] => [
  { value: '', label: 'All cells' },
  ...statusesOf(counts).map((value) => ({ value, label: `${cellLook(value).label} (${counts[value] ?? 0})` })),
];

/** Reasons for cells that need no fixing; problems carry their own text in `detail`. */
const REASONS: Readonly<Record<string, string>> = {
  ALREADY_EQUAL: 'Jira already has this value',
  DUPLICATE_SAME: 'Same as an earlier row',
  DUPLICATE_DIFFERENT: 'Another row has a different value',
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
export function runFailure(code: string | null): string {
  if (code === 'RATE_LIMITED_GAVE_UP') return 'Jira kept limiting requests. Wait an hour, then start the dry run again.';
  if (code === 'JIRA_401' || code === 'JIRA_403') return 'Jira didn’t let Salvage read the issues. Ask a site admin to approve the app’s latest permissions, then start the dry run again.';
  if (code?.startsWith('JIRA_') === true) return `Jira kept failing (HTTP ${code.slice('JIRA_'.length)}). Wait a few minutes, then start the dry run again.`;
  if (code === 'RUN_DATA_MISSING') return 'The import or its mapping was deleted while the run was going.';
  if (code === 'QUEUE_FAILED') return 'The run could not be queued. Start it again.';
  return `Something went wrong in Salvage (${code ?? 'no code'}). Check the app logs, then start the dry run again.`;
}
