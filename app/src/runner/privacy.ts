import { randomUUID } from 'node:crypto';
import { reportAccounts } from '../adapters/atlassian/privacy';
import { appClient } from '../adapters/jira/client';
import { displayNames, MAX_NAMES } from '../adapters/jira/users';
import { getMappingVersion } from '../adapters/store/mapping-repo';
import {
  cellsNaming,
  eraseFromUserMap,
  eraseInCells,
  eraseInRecords,
  listAllRuns,
  peopleInCells,
  peopleInRecords,
  renameInCells,
  replaceProfile,
  replaceRows,
  type RunRef,
} from '../adapters/store/privacy-repo';
import { getJob, insertAudit } from '../adapters/store/repos';
import { readRows } from '../adapters/store/run-repo';
import type { Profile } from '../core/csv/profile';
import { log } from '../core/log';
import { lookupKey } from '../core/lookups/lookup';
import { parseMapping } from '../core/mapping/validate';
import { displayText } from '../core/plan/normalize';
import type { SourceRow } from '../core/plan/plan';
import { eraseFromColumn, eraseFromRow, reportFor, userColumn } from '../core/privacy/accounts';

const READ_ROWS = 500;

async function* rowsOf(jobId: string): AsyncGenerator<SourceRow[]> {
  for (let after = 0; ; ) {
    const rows = await readRows(jobId, after, READ_ROWS);
    if (rows.length === 0) return;
    yield rows;
    after = rows.at(-1)?.rowNo ?? after;
  }
}

/**
 * The uploaded file names people its own way. The dry run's cells say which of those names led to this
 * account, so those names go, with their emails in the user map. Cells erased here were mapped to
 * people; a name inside other text can't be recognised and stays until the import is deleted.
 */
async function eraseFromFile(run: RunRef, accountId: string): Promise<void> {
  const [job, version] = await Promise.all([getJob(run.jobId), getMappingVersion(run.jobId, run.mappingHash)]);
  const parsed = version === null ? null : parseMapping(JSON.parse(version.json));
  if (job === null || !parsed?.ok) return;

  const columns = new Set<number>();
  const columnsByRow = new Map<number, number[]>();
  for (const { rowNo, targetIdx } of await cellsNaming(run, accountId)) {
    const column = userColumn(parsed.mapping, job.header, targetIdx);
    if (column === null) continue;
    columns.add(column);
    columnsByRow.set(rowNo, [...(columnsByRow.get(rowNo) ?? []), column]);
  }
  if (columns.size === 0) return;

  const keys = new Set<string>();
  for await (const rows of rowsOf(run.jobId)) {
    for (const row of rows) for (const column of columnsByRow.get(row.rowNo) ?? []) keys.add(lookupKey('userMap', row.cells[column] ?? ''));
  }
  keys.delete('');
  if (keys.size === 0) return;

  for (const key of keys) await eraseFromUserMap(run.jobId, key);
  if (job.profileJson !== null) {
    const profile = JSON.parse(job.profileJson) as Profile;
    await replaceProfile(run.jobId, JSON.stringify({ ...profile, columns: profile.columns.map((c) => (columns.has(c.index) ? eraseFromColumn(c, keys) : c)) }));
  }
  for await (const rows of rowsOf(run.jobId)) {
    const changed = rows.flatMap(({ rowNo, cells }) => {
      const erased = eraseFromRow(cells, columns, keys);
      return erased === null ? [] : [{ rowNo, cells: erased }];
    });
    await replaceRows(run.jobId, changed);
  }
}

/** The names Salvage shows are copies, so they're read again for people who changed something. */
async function refreshNames(accountIds: readonly string[], runsWith: (id: string) => readonly RunRef[]): Promise<void> {
  const shown = accountIds.filter((id) => runsWith(id).length > 0);
  for (let i = 0; i < shown.length; i += MAX_NAMES) {
    const batch = shown.slice(i, i + MAX_NAMES);
    const names = await displayNames(appClient, batch);
    for (const id of batch) for (const run of runsWith(id)) await renameInCells(run, id, displayText(names.get(id) ?? 'Unknown user'));
  }
}

/**
 * The weekly duty of every app that stores personal data (ADR-014): report whose data this installation
 * holds, refresh what changed, and erase people whose account was closed. Never touches Jira issues.
 * Safe to repeat: cells are erased last for each run, so an interrupted check finds the person again.
 */
export async function checkPeople(): Promise<void> {
  const sightings = await peopleInRecords();
  const runs = new Map<string, RunRef[]>();
  for (const run of await listAllRuns()) {
    for (const accountId of await peopleInCells(run)) {
      sightings.push({ accountId, at: run.startedAt });
      runs.set(accountId, [...(runs.get(accountId) ?? []), run]);
    }
  }
  const runsWith = (id: string) => runs.get(id) ?? [];
  const report = reportFor(sightings);
  const asked = new Set(report.map((r) => r.accountId));
  const updates = (await reportAccounts(report)).filter((u) => asked.has(u.accountId));
  const idsWith = (status: string) => updates.filter((u) => u.status === status).map((u) => u.accountId);
  const [updated, closed] = [idsWith('updated'), idsWith('closed')];
  log('accounts_reported', { count: report.length });

  for (const accountId of closed) {
    for (const run of runsWith(accountId)) {
      if (run.kind === 'DRY_RUN') await eraseFromFile(run, accountId);
      await eraseInCells(run, accountId);
    }
    await eraseInRecords(accountId);
  }
  if (closed.length > 0) {
    await insertAudit({ id: randomUUID(), at: new Date(), actor: 'salvage', action: 'ACCOUNTS_ERASED', jobId: null, runId: null, details: { accounts: closed.length } });
    log('accounts_erased', { count: closed.length });
  }
  await refreshNames(updated, runsWith);
  log('accounts_refreshed', { count: updated.length });
}
