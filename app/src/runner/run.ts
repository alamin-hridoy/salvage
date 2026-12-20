import { randomUUID } from 'node:crypto';
import { insertAudit } from '../adapters/store/repos';
import { advanceRun, deleteCells, finishRun, getRun, type RunRecord } from '../adapters/store/run-repo';
import { log } from '../core/log';
import { dryRunWork } from './dry-run';
import { pushRun } from './queue';
import { RunDataError, type Work } from './work';
import { writeWork } from './write-run';

/** Hands over to a new event well before the 900 s function limit. */
export const TIME_BUDGET_MS = 600_000;

const isActive = (run: RunRecord): boolean => run.status === 'QUEUED' || run.status === 'RUNNING';

function workFor(run: RunRecord): Promise<Work> {
  switch (run.kind) {
    case 'DRY_RUN':
      return dryRunWork(run);
    case 'APPLY':
    case 'ROLLBACK':
      return writeWork(run, run.kind);
    default:
      throw new RunDataError('unsupported run kind');
  }
}

async function finalize(run: RunRecord, work: Work): Promise<void> {
  const counts = await work.finish();
  const finished = await finishRun(run.id, { status: 'DONE', countsJson: JSON.stringify(counts), errorCode: null, at: new Date() });
  if (!finished) return;
  await insertAudit({
    id: randomUUID(),
    at: new Date(),
    actor: 'salvage',
    action: 'RUN_FINISHED',
    jobId: run.jobId,
    runId: run.id,
    details: { kind: run.kind, status: 'DONE', cells: counts.cells, ...counts.byStatus },
  });
  log('run_finished', { runId: run.id, jobId: run.jobId, kind: run.kind, count: counts.cells });
}

/**
 * The run, if there's still something to do. If its import was deleted while a batch was being written,
 * that batch stored its cells after the delete, so they're cleared here (05-SECURITY T10).
 */
async function activeRun(runId: string): Promise<RunRecord | null> {
  const run = await getRun(runId);
  if (run === null) log('run_deleted', { runId, count: await deleteCells(runId) });
  return run !== null && isActive(run) ? run : null;
}

/**
 * Runs or resumes a run of any kind. Every step can be repeated safely, and the position only moves
 * after a batch is stored.
 */
export async function processRun(runId: string, now: () => number = Date.now): Promise<void> {
  const started = now();
  const run = await activeRun(runId);
  if (run === null) {
    log('run_skipped', { runId });
    return;
  }
  const work = await workFor(run);
  // Shows the run as RUNNING while its first batch is still being worked on.
  await advanceRun(runId, run.cursorRow);
  for (let cursor = run.cursorRow; ; ) {
    const done = await work.step(cursor);
    if (done === null) break;
    cursor = done.cursor;
    await advanceRun(runId, cursor);
    log('run_batch', { runId, count: done.count });
    if ((await activeRun(runId)) === null) {
      log('run_stopped', { runId });
      return;
    }
    if (now() - started > TIME_BUDGET_MS) {
      await pushRun(runId);
      log('run_handed_over', { runId, count: cursor });
      return;
    }
  }
  await finalize(run, work);
}

export async function failRun(runId: string, code: string): Promise<void> {
  const run = await activeRun(runId);
  if (run === null) return;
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
