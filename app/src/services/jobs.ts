import { randomUUID } from 'node:crypto';
import { getJob, insertAudit, type AuditAction, type AuditDetails, type JobRecord } from '../adapters/store/repos';
import { ResolverFailure } from './failure';

/** Where a change came from, for the audit log. */
export type Source = 'ui' | 'rovo';

/** Who is asking. `accountId` comes from the Forge context, never from an input. */
export interface Caller {
  accountId: string;
  source: Source;
}

export async function requireJob(jobId: string): Promise<JobRecord> {
  const job = await getJob(jobId);
  if (job === null) throw new ResolverFailure('NOT_FOUND');
  return job;
}

export async function writeAudit(accountId: string, action: AuditAction, jobId: string, details: AuditDetails, runId: string | null = null): Promise<void> {
  await insertAudit({ id: randomUUID(), at: new Date(), actor: accountId, action, jobId, runId, details });
}
