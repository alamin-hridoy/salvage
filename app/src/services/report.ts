import { getMappingVersion } from '../adapters/store/mapping-repo';
import { listJobs, type JobSummaryRecord } from '../adapters/store/repos';
import { countCells, countIssues, getRun, getRunFields, listCells, listRuns, type RunRecord } from '../adapters/store/run-repo';
import { DONE_STATUS } from '../core/apply/issue-writes';
import { parseSnapshots } from '../core/fields/snapshot-schema';
import { HINTS } from '../core/plan/codes';
import { isProblem, parseCounts, summarize } from '../core/plan/counts';
import type { ProblemGroup, RunReport, RunSummary } from '../shared/resolver-types';
import { ResolverFailure } from './failure';
import { requireJob } from './jobs';
import { readStored } from './mapping';

/** Run results for the admin page and the Rovo agent. Read-only. */

export async function requireRun(runId: string): Promise<RunRecord> {
  const run = await getRun(runId);
  if (run === null) throw new ResolverFailure('NOT_FOUND');
  return run;
}

export const summary = (run: RunRecord, jobName: string | null): RunSummary => ({
  id: run.id,
  jobId: run.jobId,
  jobName,
  kind: run.kind,
  parentRunId: run.parentRunId,
  status: run.status,
  rowCount: run.rowCount,
  cursorRow: run.cursorRow,
  counts: parseCounts(run.countsJson),
  errorCode: run.errorCode,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString() ?? null,
});

/** Apply and rollback have counts while they run, and keep them if they stop halfway. */
export async function liveSummary(run: RunRecord, jobName: string | null): Promise<RunSummary> {
  const base = summary(run, jobName);
  if (base.counts !== null || (run.kind !== 'APPLY' && run.kind !== 'ROLLBACK')) return base;
  return { ...base, counts: summarize(await countCells(run.id), await countIssues(run.id, DONE_STATUS[run.kind])) };
}

export const MAX_PROBLEM_GROUPS = 20;
export const EXAMPLES_PER_GROUP = 3;

/** Problems by code with examples and a hint (SPEC §5). For a run that has ended: the counts move until then. */
export async function buildReport(run: RunRecord): Promise<RunReport> {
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
    run: await liveSummary(run, job.name),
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
}

/** Every import with its latest run, newest import first. */
export async function importsWithRuns(): Promise<{ job: JobSummaryRecord; lastRun: RunSummary | null }[]> {
  const [jobs, runs] = await Promise.all([listJobs(), listRuns()]);
  return jobs.map((job) => {
    const last = runs.find((run) => run.jobId === job.id);
    return { job, lastRun: last === undefined ? null : summary(last, job.name) };
  });
}

/** The newest dry run, of one import or of all. */
export async function latestDryRun(jobId: string | null): Promise<RunRecord | null> {
  return (await listRuns()).find((run) => run.kind === 'DRY_RUN' && (jobId === null || run.jobId === jobId)) ?? null;
}
