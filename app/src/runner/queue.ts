import { Queue } from '@forge/events';
import type { RunnerEvent } from '../core/runner/events';

export const RUNS_QUEUE_KEY = 'salvage-runs';

/** One migration at a time per install (ADR-007). Same limit on every event with this key. */
export const MIGRATE_CONCURRENCY = { key: 'salvage-migrate', limit: 1 } as const;

/** One run at a time per install, so runs share the Jira rate limit and never overlap (ADR-010). */
export const RUN_CONCURRENCY = { key: 'salvage-run', limit: 1 } as const;

const queue = new Queue<RunnerEvent>({ key: RUNS_QUEUE_KEY });

export async function pushMigrate(): Promise<string> {
  const { jobId } = await queue.push({ body: { kind: 'migrate' }, concurrency: { ...MIGRATE_CONCURRENCY } });
  return jobId;
}

/** Shares the key with runs, because it changes the cells they read. */
export async function pushPrivacyCheck(): Promise<string> {
  const { jobId } = await queue.push({ body: { kind: 'privacy' }, concurrency: { ...RUN_CONCURRENCY } });
  return jobId;
}

export async function pushRun(runId: string): Promise<string> {
  const { jobId } = await queue.push({ body: { kind: 'run', runId }, concurrency: { ...RUN_CONCURRENCY } });
  return jobId;
}
