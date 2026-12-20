import Papa from 'papaparse';
import type { AuditLine } from '../api';
import { cellLook, kindName } from '../runs/status';

const ACTIONS: Readonly<Record<string, string>> = {
  PING: 'Diagnostics ping',
  JOB_CREATED: 'Import created',
  LOOKUP_UPLOADED: 'Lookup map uploaded',
  JOB_DELETED: 'Import deleted',
  MAPPING_SAVED: 'Mapping saved as draft',
  MAPPING_APPROVED: 'Mapping approved',
  ACCOUNTS_ERASED: 'Closed accounts erased',
};
const CELL_STATUSES = ['OK', 'APPLIED', 'ROLLED_BACK', 'NOOP', 'SKIP', 'DRIFT', 'FAILED', 'ERROR', 'CONFLICT'];
const RUN_VERBS: Readonly<Record<string, string>> = { RUN_STARTED: 'started', RUN_CANCELLED: 'cancelled', RUN_WARNING: 'warning' };

/** `Apply finished`, `Dry run started`, … */
export function actionText({ action, details }: AuditLine): string {
  const run = typeof details.kind === 'string' ? kindName(details.kind) : 'Run';
  if (action === 'RUN_FINISHED') return `${run} ${details.status === 'FAILED' ? 'failed' : 'finished'}`;
  const verb = RUN_VERBS[action];
  return verb === undefined ? (ACTIONS[action] ?? action) : `${run} ${verb}`;
}

/** The counts people look for: cells per status, or rows. */
export function detailText({ action, details }: AuditLine): string {
  if (details.code === 'WATCHERS_NOTIFIED') return 'The app may not turn notifications off in this project, so watchers were emailed';
  if (action === 'RUN_FINISHED') {
    const kind = String(details.kind ?? '');
    const counts = CELL_STATUSES.flatMap((s) => (typeof details[s] === 'number' ? [`${cellLook(s, kind).label}: ${details[s]}`] : []));
    if (counts.length > 0) return counts.join(' · ');
    if (typeof details.code === 'string') return details.code;
  }
  if (typeof details.accounts === 'number') return `${details.accounts} ${details.accounts === 1 ? 'person' : 'people'}`;
  if (typeof details.rowsDone === 'number') return `After ${details.rowsDone} rows`;
  if (typeof details.rowCount === 'number') return `${details.rowCount} rows`;
  return '';
}

export const actorText = (line: AuditLine): string => (line.actorId === 'salvage' ? 'Salvage' : (line.actorName ?? 'Unknown user'));

/** The trail as CSV, with the raw details for anyone who needs the hashes and IDs. */
export function auditCsv(lines: readonly AuditLine[]): string {
  const fields = ['at', 'who', 'account_id', 'action', 'import', 'import_id', 'run_id', 'summary', 'details'];
  const data = lines.map((l) => [l.at, actorText(l), l.actorId, l.action, l.jobName ?? '', l.jobId ?? '', l.runId ?? '', detailText(l), JSON.stringify(l.details)]);
  return `\uFEFF${Papa.unparse({ fields, data }, { escapeFormulae: true })}`;
}
