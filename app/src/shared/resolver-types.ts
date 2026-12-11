/**
 * Types shared by the resolvers and the Custom UI (type-only imports; no runtime code).
 * Every resolver returns a ResolverResult. `schemaReady: false` means Forge SQL migrations
 * are still running (ADR-007): the UI shows "Setting up storage…" and retries.
 */
import type { HeaderIssue } from '../core/csv/header';
import type { Profile } from '../core/csv/profile';
import type { LookupKind } from '../core/lookups/lookup';

export type { HeaderIssue, LookupKind, Profile };
export type { ColumnProfile, ColumnType } from '../core/csv/profile';

export type ResolverError =
  | 'FORBIDDEN'
  | 'INTERNAL'
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'WRONG_STATE'
  | 'BAD_HEADER'
  | 'ROW_MISMATCH'
  | 'UPLOAD_INCOMPLETE'
  | 'PROFILE_MISMATCH'
  | 'LOOKUP_INCOMPLETE';

/** Value-free context for an error: counts, row numbers and header issues only. */
export interface ErrorDetail {
  expected?: number;
  received?: number;
  rowNo?: number;
  issues?: HeaderIssue[];
}

export type ResolverResult<T> =
  | { ok: true; schemaReady: true; data: T }
  | { ok: true; schemaReady: false }
  | { ok: false; error: ResolverError; detail?: ErrorDetail };

export interface HelloData {
  message: string;
}

export interface PingData {
  auditRows: number;
  runId: string;
}

export interface JobSummary {
  id: string;
  name: string;
  /** NEW while uploading, PROFILED once every row arrived and the profile is stored. */
  status: string;
  fileName: string;
  rowCount: number;
  /** ISO 8601, UTC. */
  createdAt: string;
  updatedAt: string;
}

export interface JobDetail extends JobSummary {
  fileSha256: string;
  header: string[];
  profile: Profile | null;
  lookups: Record<LookupKind, number>;
}

export interface CreateJobData {
  jobId: string;
}

export interface AppendRowsData {
  stored: number;
}

export interface UploadLookupData {
  kind: LookupKind;
  /** Entries stored so far for this kind (the whole map once `final`). */
  count: number;
  final: boolean;
}

export interface DeleteJobData {
  deleted: true;
}

export interface AdminEmailData {
  /** Null when the admin's profile hides it; the UI then asks for it. */
  email: string | null;
}
