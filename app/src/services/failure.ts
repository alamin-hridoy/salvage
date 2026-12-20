import type { ErrorDetail, ResolverError } from '../shared/resolver-types';

/** A specific, value-free refusal. The admin page gets the code; the agent gets a sentence. */
export class ResolverFailure extends Error {
  constructor(
    readonly error: Exclude<ResolverError, 'FORBIDDEN' | 'INTERNAL'>,
    readonly detail?: ErrorDetail,
  ) {
    super(error);
    this.name = 'ResolverFailure';
  }
}
