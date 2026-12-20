import type { Request } from '@forge/resolver';
import type { z } from 'zod';
import type { AuditAction, AuditDetails } from '../adapters/store/repos';
import { actorAccountId } from '../core/auth/context';
import { ResolverFailure } from '../services/failure';
import { writeAudit, type Caller } from '../services/jobs';

export function parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload);
  if (!result.success) throw new ResolverFailure('INVALID_INPUT');
  return result.data;
}

export function actor(request: Request): string {
  return actorAccountId(request.context) ?? 'unknown';
}

export const caller = (request: Request): Caller => ({ accountId: actor(request), source: 'ui' });

export const audit = (request: Request, action: AuditAction, jobId: string, details: AuditDetails, runId: string | null = null): Promise<void> =>
  writeAudit(actor(request), action, jobId, details, runId);
