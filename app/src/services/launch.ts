import { randomUUID } from 'node:crypto';
import type { JobRecord } from '../adapters/store/repos';
import { finishRun, insertRun, type NewRun } from '../adapters/store/run-repo';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import { pushRun } from '../runner/queue';
import type { StartRunData } from '../shared/resolver-types';
import { writeAudit, type Caller } from './jobs';

export type RunInputs = Pick<NewRun, 'kind' | 'parentRunId' | 'mappingHash' | 'fileSha256' | 'fieldsJson' | 'rowCount'>;

/**
 * Stores and queues a run of any kind. Rovo code may not import this file: it goes through
 * dry-run.ts, which can only start dry runs (test/write-access.test.ts).
 */
export async function launchRun(job: JobRecord, inputs: RunInputs, caller: Caller): Promise<StartRunData> {
  const runId = randomUUID();
  await insertRun({ id: runId, jobId: job.id, ...inputs, startedBy: caller.accountId, at: new Date() });
  try {
    await pushRun(runId);
  } catch (error) {
    await finishRun(runId, { status: 'FAILED', countsJson: null, errorCode: 'QUEUE_FAILED', at: new Date() });
    log('run_queue_failed', { runId, code: errorCode(error) });
    throw error;
  }
  const { kind, parentRunId, mappingHash, rowCount } = inputs;
  await writeAudit(caller.accountId, 'RUN_STARTED', job.id, { kind, mappingHash, rowCount, source: caller.source, ...(parentRunId === null ? {} : { parentRunId }) }, runId);
  log('run_started', { jobId: job.id, runId, kind, count: rowCount });
  return { runId };
}
