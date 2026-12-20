import { z } from 'zod';
import { getMapping } from '../adapters/store/mapping-repo';
import { listJobs, type JobRecord } from '../adapters/store/repos';
import { countCells, finishRun, getRun, getRunFields, hasActiveRun, listCells, listRuns } from '../adapters/store/run-repo';
import { log } from '../core/log';
import { CELL_STATUSES } from '../core/plan/codes';
import { startDryRun } from '../services/dry-run';
import { ResolverFailure } from '../services/failure';
import { requireJob } from '../services/jobs';
import { launchRun, type RunInputs } from '../services/launch';
import { buildReport, liveSummary, requireRun, summary } from '../services/report';
import type { RunCellsData, RunReport, RunSummary, StartRunData } from '../shared/resolver-types';
import { audit, caller, parse } from './common';
import { guarded, type Handler } from './guarded';

/** `confirmed` is the checkbox in the confirm dialog: no write starts without it (ADR-003). */
const WriteInput = { jobId: z.uuid(), parentRunId: z.uuid(), confirmed: z.literal(true) };
const StartInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('DRY_RUN'), jobId: z.uuid() }),
  z.strictObject({ kind: z.literal('APPLY'), ...WriteInput }),
  z.strictObject({ kind: z.literal('ROLLBACK'), ...WriteInput }),
]);
const RunIdInput = z.strictObject({ runId: z.uuid() });
export const CELL_PAGE = 500;
const CellsInput = z.strictObject({
  runId: z.uuid(),
  status: z.enum(CELL_STATUSES).nullable(),
  code: z.string().regex(/^[A-Z_]{1,48}$/).nullable(),
  afterRow: z.int().min(0),
  afterTarget: z.int().min(-1),
  limit: z.int().min(1).max(CELL_PAGE),
});

/**
 * An apply (SPEC §6) or rollback (§7). Both work from the stored cells of the earlier run, so they use
 * that run's mapping and field details, whatever happened to the draft since.
 */
async function writeInputs(job: JobRecord, kind: 'APPLY' | 'ROLLBACK', parentRunId: string): Promise<RunInputs> {
  const parent = await getRun(parentRunId);
  if (parent?.jobId !== job.id) throw new ResolverFailure('RUN_NOT_USABLE');
  if (kind === 'APPLY') {
    if (parent.kind !== 'DRY_RUN' || parent.status !== 'DONE') throw new ResolverFailure('RUN_NOT_USABLE');
    const stored = await getMapping(job.id);
    if (stored?.state !== 'APPROVED' || stored.hash !== parent.mappingHash || job.fileSha256 !== parent.fileSha256) throw new ResolverFailure('RUN_OUTDATED');
  } else if (parent.kind !== 'APPLY' || parent.status === 'QUEUED' || parent.status === 'RUNNING') {
    // A failed or cancelled apply can be rolled back too: part of it may be in Jira.
    throw new ResolverFailure('RUN_NOT_USABLE');
  }
  const usable = kind === 'APPLY' ? ['OK'] : ['APPLIED', 'OK'];
  if (!(await countCells(parent.id)).some((c) => usable.includes(c.status))) throw new ResolverFailure('NOTHING_TO_WRITE');
  const fieldsJson = await getRunFields(parent.id);
  if (fieldsJson === null) throw new ResolverFailure('RUN_NOT_USABLE');
  return { kind, parentRunId: parent.id, mappingHash: parent.mappingHash, fileSha256: parent.fileSha256, fieldsJson, rowCount: parent.rowCount };
}

/** Starts a run. Writes nothing to Jira itself: the background runner does the work. */
const startRun = guarded<StartRunData>('startRun', async (request) => {
  const input = parse(StartInput, request.payload);
  const job = await requireJob(input.jobId);
  if (input.kind === 'DRY_RUN') return startDryRun(job, caller(request));
  if (await hasActiveRun(job.id)) throw new ResolverFailure('RUN_ACTIVE');
  return launchRun(job, await writeInputs(job, input.kind, input.parentRunId), caller(request));
});

const listRunsResolver = guarded<RunSummary[]>('listRuns', async () => {
  const [runs, jobs] = await Promise.all([listRuns(), listJobs()]);
  const names = new Map(jobs.map((j) => [j.id, j.name]));
  return runs.map((run) => summary(run, names.get(run.jobId) ?? null));
});

const getRunResolver = guarded<RunSummary>('getRun', async (request) => liveSummary(await requireRun(parse(RunIdInput, request.payload).runId), null));

const getRunReport = guarded<RunReport>('getRunReport', async (request) => buildReport(await requireRun(parse(RunIdInput, request.payload).runId)));

const getRunCells = guarded<RunCellsData>('getRunCells', async (request) => {
  const { runId, ...query } = parse(CellsInput, request.payload);
  const run = await requireRun(runId);
  const cells = await listCells(run.id, query);
  const last = cells.at(-1);
  return { cells, next: last === undefined || cells.length < query.limit ? null : { afterRow: last.rowNo, afterTarget: last.targetIdx } };
});

/** Stops a run after its current batch. What an apply already wrote stays in Jira until it's rolled back. */
const cancelRun = guarded<RunSummary>('cancelRun', async (request) => {
  const run = await requireRun(parse(RunIdInput, request.payload).runId);
  if (await finishRun(run.id, { status: 'CANCELLED', countsJson: null, errorCode: null, at: new Date() })) {
    await audit(request, 'RUN_CANCELLED', run.jobId, { kind: run.kind, rowsDone: run.cursorRow }, run.id);
    log('run_cancelled', { runId: run.id, count: run.cursorRow });
  }
  return liveSummary(await requireRun(run.id), null);
});

export const runResolvers: Readonly<Record<string, Handler<unknown>>> = {
  startRun,
  listRuns: listRunsResolver,
  getRun: getRunResolver,
  getRunReport,
  getRunCells,
  cancelRun,
};
