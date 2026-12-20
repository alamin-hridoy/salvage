import { getMappingVersion } from '../adapters/store/mapping-repo';
import { getJob } from '../adapters/store/repos';
import { getRunFields, type RunRecord } from '../adapters/store/run-repo';
import { parseSnapshots } from '../core/fields/snapshot-schema';
import { parseMapping } from '../core/mapping/validate';
import type { RunCounts } from '../core/plan/counts';
import type { PlanContext } from '../core/plan/plan';

/** One kind of run, as the shared loop in run.ts drives it. Every step must be safe to repeat. */
export interface Work {
  /** Does the next batch after `cursor` and stores its cells. Null when nothing is left. */
  step: (cursor: number) => Promise<{ cursor: number; count: number } | null>;
  finish: () => Promise<RunCounts>;
}

/** A run whose stored inputs are missing or damaged. Retrying can't help. */
export class RunDataError extends Error {
  readonly code = 'RUN_DATA_MISSING';
}

export async function loadContext(run: RunRecord): Promise<PlanContext> {
  const [job, version, fieldsJson] = await Promise.all([getJob(run.jobId), getMappingVersion(run.jobId, run.mappingHash), getRunFields(run.id)]);
  if (job === null || version === null || fieldsJson === null) throw new RunDataError('run inputs missing');
  const parsed = parseMapping(JSON.parse(version.json));
  if (!parsed.ok) throw new RunDataError('mapping unreadable');
  return { header: job.header, mapping: parsed.mapping, fields: parseSnapshots(fieldsJson) };
}
