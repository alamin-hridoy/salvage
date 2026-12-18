import { randomUUID } from 'node:crypto';
import type { Request } from '@forge/resolver';
import type { z } from 'zod';
import { getJob, insertAudit, type AuditAction, type AuditDetails, type JobRecord } from '../adapters/store/repos';
import { actorAccountId } from '../core/auth/context';
import { ResolverFailure } from './guarded';

export function parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload);
  if (!result.success) throw new ResolverFailure('INVALID_INPUT');
  return result.data;
}

export async function requireJob(jobId: string): Promise<JobRecord> {
  const job = await getJob(jobId);
  if (job === null) throw new ResolverFailure('NOT_FOUND');
  return job;
}

export function actor(request: Request): string {
  return actorAccountId(request.context) ?? 'unknown';
}

export async function audit(
  request: Request,
  action: AuditAction,
  jobId: string,
  details: AuditDetails,
  runId: string | null = null,
): Promise<void> {
  await insertAudit({ id: randomUUID(), at: new Date(), actor: actor(request), action, jobId, runId, details });
}
