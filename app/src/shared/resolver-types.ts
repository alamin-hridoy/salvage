/**
 * Types shared by the resolvers and the Custom UI (type-only imports; no runtime code).
 * Every resolver returns a ResolverResult. `schemaReady: false` means Forge SQL migrations
 * are still running (ADR-007): the UI shows "Setting up storage…" and retries.
 */
export type ResolverError = 'FORBIDDEN' | 'INTERNAL';

export type ResolverResult<T> =
  | { ok: true; schemaReady: true; data: T }
  | { ok: true; schemaReady: false }
  | { ok: false; error: ResolverError };

export interface HelloData {
  message: string;
}

export interface PingData {
  auditRows: number;
  runId: string;
}
