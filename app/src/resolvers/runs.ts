import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { userClient } from '../adapters/jira/client';
import { listFields, readSnapshots } from '../adapters/jira/fields';
import { getMapping, getMappingVersion } from '../adapters/store/mapping-repo';
import { listJobs } from '../adapters/store/repos';
import {
  countCells,
  finishRun,
  getRun,
  getRunFields,
  hasActiveRun,
  insertRun,
  listCells,
  listRuns,
  type RunRecord,
} from '../adapters/store/run-repo';
import { errorCode } from '../core/errors';
import { parseSnapshots } from '../core/fields/snapshot-schema';
import { log } from '../core/log';
import { mappedFieldIds } from '../core/mapping/validate';
import { CELL_STATUSES, HINTS } from '../core/plan/codes';
import { isProblem, parseCounts } from '../core/plan/counts';
import { pushRun } from '../runner/queue';
import type { ProblemGroup, RunCellsData, RunReport, RunSummary, StartRunData } from '../shared/resolver-types';
import { actor, audit, parse, requireJob } from './common';
import { guarded, ResolverFailure, type Handler } from './guarded';
import { checkMapping, readStored } from './mapping';

const StartInput = z.strictObject({ jobId: z.uuid(), kind: z.literal('DRY_RUN') });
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

async function requireRun(runId: string): Promise<RunRecord> {
  const run = await getRun(runId);
  if (run === null) throw new ResolverFailure('NOT_FOUND');
  return run;
}

const summary = (run: RunRecord, jobName: string | null): RunSummary => ({
  id: run.id,
  jobId: run.jobId,
  jobName,
  kind: run.kind,
  status: run.status,
  rowCount: run.rowCount,
  cursorRow: run.cursorRow,
  counts: parseCounts(run.countsJson),
  errorCode: run.errorCode,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString() ?? null,
});

/**
 * Starts a dry run of the approved mapping (SPEC §5). Reads the mapped fields as the admin and stores
 * them with the run, because the background job has no user (ADR-010). Writes nothing to Jira.
 */
const startRun = guarded<StartRunData>('startRun', async (request) => {
  const { jobId, kind } = parse(StartInput, request.payload);
  const job = await requireJob(jobId);
  const stored = await getMapping(job.id);
  if (stored?.state !== 'APPROVED') throw new ResolverFailure('NOT_APPROVED');
  const version = await getMappingVersion(job.id, stored.hash);
  if (version === null) throw new ResolverFailure('NOT_APPROVED');
  if (await hasActiveRun(job.id)) throw new ResolverFailure('RUN_ACTIVE');

  const mapping = readStored(version.json);
  const fields = await listFields(userClient);
  // Fields or lookup maps may have changed since the approval.
  if ((await checkMapping(job, mapping, fields)).length > 0) throw new ResolverFailure('MAPPING_INVALID');
  const used = new Set(mappedFieldIds(mapping));
  const snapshots = await readSnapshots(userClient, fields.filter((f) => used.has(f.id)));

  const runId = randomUUID();
  await insertRun({
    id: runId,
    jobId: job.id,
    kind,
    mappingHash: version.hash,
    fileSha256: job.fileSha256,
    fieldsJson: JSON.stringify(snapshots),
    rowCount: job.rowCount,
    startedBy: actor(request),
    at: new Date(),
  });
  try {
    await pushRun(runId);
  } catch (error) {
    await finishRun(runId, { status: 'FAILED', countsJson: null, errorCode: 'QUEUE_FAILED', at: new Date() });
    log('run_queue_failed', { runId, code: errorCode(error) });
    throw error;
  }
  await audit(request, 'RUN_STARTED', job.id, { kind, mappingHash: version.hash, rowCount: job.rowCount, source: 'ui' }, runId);
  log('run_started', { jobId: job.id, runId, kind, count: job.rowCount });
  return { runId };
});

const listRunsResolver = guarded<RunSummary[]>('listRuns', async () => {
  const [runs, jobs] = await Promise.all([listRuns(), listJobs()]);
  const names = new Map(jobs.map((j) => [j.id, j.name]));
  return runs.map((run) => summary(run, names.get(run.jobId) ?? null));
});

const getRunResolver = guarded<RunSummary>('getRun', async (request) => summary(await requireRun(parse(RunIdInput, request.payload).runId), null));

export const MAX_PROBLEM_GROUPS = 20;
export const EXAMPLES_PER_GROUP = 3;

/** Problems by code with examples and a hint (SPEC §5). Only for a finished run: the counts move until then. */
const getRunReport = guarded<RunReport>('getRunReport', async (request) => {
  const run = await requireRun(parse(RunIdInput, request.payload).runId);
  const job = await requireJob(run.jobId);
  const [version, fieldsJson, groups] = await Promise.all([getMappingVersion(run.jobId, run.mappingHash), getRunFields(run.id), countCells(run.id)]);
  const fields = parseSnapshots(fieldsJson ?? '[]');
  const top = groups
    .flatMap((g) => (isProblem(g.status) && g.code !== null ? [{ ...g, code: g.code }] : []))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
    .slice(0, MAX_PROBLEM_GROUPS);
  const problems = await Promise.all(
    top.map(async (g): Promise<ProblemGroup> => {
      const cells = await listCells(run.id, { status: g.status, code: g.code, afterRow: 0, afterTarget: -1, limit: EXAMPLES_PER_GROUP });
      return {
        status: g.status,
        code: g.code,
        count: g.count,
        hint: Object.hasOwn(HINTS, g.code) ? HINTS[g.code as keyof typeof HINTS] : '',
        examples: cells.map(({ rowNo, issueKey, targetIdx, detail }) => ({ rowNo, issueKey, targetIdx, detail })),
      };
    }),
  );
  return {
    run: summary(run, job.name),
    targets:
      version === null
        ? []
        : readStored(version.json).targets.map(({ column, target }) => ({
            column,
            label:
              target.kind === 'field'
                ? (fields.get(target.fieldId)?.name ?? target.fieldId)
                : `${target.propertyKey}${target.path === undefined ? '' : `.${target.path}`}`,
          })),
    problems,
  };
});

const getRunCells = guarded<RunCellsData>('getRunCells', async (request) => {
  const { runId, ...query } = parse(CellsInput, request.payload);
  const run = await requireRun(runId);
  const cells = await listCells(run.id, query);
  const last = cells.at(-1);
  return { cells, next: last === undefined || cells.length < query.limit ? null : { afterRow: last.rowNo, afterTarget: last.targetIdx } };
});

/** Stops a run after its current batch. A dry run has changed nothing, so there is nothing to undo. */
const cancelRun = guarded<RunSummary>('cancelRun', async (request) => {
  const run = await requireRun(parse(RunIdInput, request.payload).runId);
  if (await finishRun(run.id, { status: 'CANCELLED', countsJson: null, errorCode: null, at: new Date() })) {
    await audit(request, 'RUN_CANCELLED', run.jobId, { kind: run.kind, rowsDone: run.cursorRow }, run.id);
    log('run_cancelled', { runId: run.id, count: run.cursorRow });
  }
  return summary(await requireRun(run.id), null);
});

export const runResolvers: Readonly<Record<string, Handler<unknown>>> = {
  startRun,
  listRuns: listRunsResolver,
  getRun: getRunResolver,
  getRunReport,
  getRunCells,
  cancelRun,
};
