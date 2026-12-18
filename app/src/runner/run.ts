import { randomUUID } from 'node:crypto';
import { appClient } from '../adapters/jira/client';
import { fetchIssues } from '../adapters/jira/issues';
import { findUser } from '../adapters/jira/users';
import { getMappingVersion } from '../adapters/store/mapping-repo';
import { getJob, insertAudit } from '../adapters/store/repos';
import {
  advanceRun,
  countCells,
  countIssuesToChange,
  duplicateGroups,
  finishRun,
  getRun,
  getRunFields,
  markGroup,
  readLookups,
  readRows,
  writeCells,
  type RunRecord,
} from '../adapters/store/run-repo';
import { parseSnapshots } from '../core/fields/snapshot-schema';
import { log } from '../core/log';
import { mappedFieldIds, parseMapping, propertyKeys } from '../core/mapping/validate';
import { summarize } from '../core/plan/counts';
import { duplicateVerdict } from '../core/plan/duplicates';
import { jiraRefsNeeded, lookupKeysNeeded, planRows, type PlanContext, type SourceRow } from '../core/plan/plan';
import type { UserLookup } from '../core/transform/transform';
import { pushRun } from './queue';

export const BATCH_ROWS = 500;
/** Hands over to a new event well before the 900 s function limit. */
export const TIME_BUDGET_MS = 600_000;

/** A run whose stored inputs are missing or damaged. Retrying can't help. */
class RunDataError extends Error {
  readonly code = 'RUN_DATA_MISSING';
}

const isActive = (run: RunRecord): boolean => run.status === 'QUEUED' || run.status === 'RUNNING';

async function loadContext(run: RunRecord): Promise<PlanContext> {
  const [job, version, fieldsJson] = await Promise.all([getJob(run.jobId), getMappingVersion(run.jobId, run.mappingHash), getRunFields(run.id)]);
  if (job === null || version === null || fieldsJson === null) throw new RunDataError('run inputs missing');
  const parsed = parseMapping(JSON.parse(version.json));
  if (!parsed.ok) throw new RunDataError('mapping unreadable');
  return { header: job.header, mapping: parsed.mapping, fields: parseSnapshots(fieldsJson) };
}

type UserCache = Map<string, UserLookup>;

async function planBatch(run: RunRecord, ctx: PlanContext, rows: readonly SourceRow[], users: UserCache): Promise<void> {
  const keys = lookupKeysNeeded(ctx, rows);
  const [issueIdMap, userMap] = await Promise.all([
    readLookups(run.jobId, 'issueIdMap', keys.issueIdMap),
    readLookups(run.jobId, 'userMap', keys.userMap),
  ]);
  const lookups = { issueIdMap, userMap };
  const refs = jiraRefsNeeded(ctx, rows, lookups);
  const newEmails = refs.emails.filter((email) => !users.has(email));
  const [issues] = await Promise.all([
    fetchIssues(appClient, refs.issueKeys, mappedFieldIds(ctx.mapping), propertyKeys(ctx.mapping)),
    ...newEmails.map(async (email) => users.set(email, await findUser(appClient, email))),
  ]);
  const cells = planRows(ctx, rows, lookups, {
    issue: (key) => issues.get(key) ?? null,
    user: (email) => users.get(email) ?? { kind: 'unknown' },
  });
  await writeCells(run.id, cells);
}

/** SPEC §5 step 2, over the whole run: duplicate rows can sit in different batches. */
async function markDuplicates(runId: string): Promise<number> {
  let marked = 0;
  for (;;) {
    const groups = await duplicateGroups(runId);
    if (groups.length === 0) return marked;
    for (const group of groups) await markGroup(runId, group, duplicateVerdict(group));
    marked += groups.length;
  }
}

async function finalize(run: RunRecord): Promise<void> {
  const duplicates = await markDuplicates(run.id);
  const counts = summarize(await countCells(run.id), await countIssuesToChange(run.id));
  const finished = await finishRun(run.id, { status: 'DONE', countsJson: JSON.stringify(counts), errorCode: null, at: new Date() });
  if (!finished) return;
  await insertAudit({
    id: randomUUID(),
    at: new Date(),
    actor: 'salvage',
    action: 'RUN_FINISHED',
    jobId: run.jobId,
    runId: run.id,
    details: { kind: run.kind, status: 'DONE', cells: counts.cells, duplicates, ...counts.byStatus },
  });
  log('run_finished', { runId: run.id, jobId: run.jobId, kind: run.kind, count: counts.cells });
}

/**
 * Runs or resumes a dry run. Every step can be repeated safely: a batch overwrites its own cells, and
 * the position only moves after the batch is stored. Only reads from Jira.
 */
export async function processRun(runId: string, now: () => number = Date.now): Promise<void> {
  const started = now();
  const run = await getRun(runId);
  if (run === null || !isActive(run)) {
    log('run_skipped', { runId, status: run?.status ?? 'MISSING' });
    return;
  }
  if (run.kind !== 'DRY_RUN') throw new RunDataError('unsupported run kind');
  // Shows the run as RUNNING while its first batch is still being worked on.
  await advanceRun(runId, run.cursorRow);
  const ctx = await loadContext(run);
  const users: UserCache = new Map();
  let cursor = run.cursorRow;
  for (;;) {
    const rows = await readRows(run.jobId, cursor, BATCH_ROWS);
    const last = rows.at(-1);
    if (last === undefined) break;
    await planBatch(run, ctx, rows, users);
    cursor = last.rowNo;
    await advanceRun(runId, cursor);
    log('run_batch', { runId, count: rows.length });
    const current = await getRun(runId);
    if (current === null || !isActive(current)) {
      log('run_stopped', { runId });
      return;
    }
    if (now() - started > TIME_BUDGET_MS) {
      await pushRun(runId);
      log('run_handed_over', { runId, count: cursor });
      return;
    }
  }
  await finalize(run);
}

export async function failRun(runId: string, code: string): Promise<void> {
  const run = await getRun(runId);
  if (run === null || !isActive(run)) return;
  if (!(await finishRun(runId, { status: 'FAILED', countsJson: null, errorCode: code, at: new Date() }))) return;
  await insertAudit({
    id: randomUUID(),
    at: new Date(),
    actor: 'salvage',
    action: 'RUN_FINISHED',
    jobId: run.jobId,
    runId,
    details: { kind: run.kind, status: 'FAILED', code, rowsDone: run.cursorRow },
  });
  log('run_failed', { runId, code });
}
