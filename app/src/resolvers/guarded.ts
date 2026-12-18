import type { Request } from '@forge/resolver';
import { JiraError, RateLimitedError } from '../adapters/jira/client';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import { guard } from '../guard';
import type { ErrorDetail, ResolverError, ResolverResult } from '../shared/resolver-types';

export type Handler<T> = (request: Request) => Promise<ResolverResult<T>>;

/** Thrown by a resolver body to return a specific, value-free error to the UI. */
export class ResolverFailure extends Error {
  constructor(
    readonly error: Exclude<ResolverError, 'FORBIDDEN' | 'INTERNAL'>,
    readonly detail?: ErrorDetail,
  ) {
    super(error);
    this.name = 'ResolverFailure';
  }
}

/** Wraps a resolver body so it only runs for admins, on a migrated schema (rule 5, ADR-007). */
export function guarded<T>(entry: string, body: (request: Request) => Promise<T>): Handler<T> {
  return async (request) => {
    const outcome = await guard(entry);
    if (outcome === 'forbidden') return { ok: false, error: 'FORBIDDEN' };
    if (outcome === 'not_ready') return { ok: true, schemaReady: false };
    try {
      return { ok: true, schemaReady: true, data: await body(request) };
    } catch (error) {
      if (error instanceof ResolverFailure) {
        log('resolver_refused', { entry, code: error.error });
        return error.detail === undefined ? { ok: false, error: error.error } : { ok: false, error: error.error, detail: error.detail };
      }
      log('resolver_failed', { entry, code: errorCode(error) });
      if (error instanceof JiraError) return { ok: false, error: 'JIRA_UNAVAILABLE', detail: { received: error.status } };
      if (error instanceof RateLimitedError) return { ok: false, error: 'JIRA_UNAVAILABLE', detail: { received: 429 } };
      return { ok: false, error: 'INTERNAL' };
    }
  };
}
