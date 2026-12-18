/**
 * Types shared by the resolvers and the Custom UI (type-only imports; no runtime code).
 * Every resolver returns a ResolverResult. `schemaReady: false` means Forge SQL migrations
 * are still running (ADR-007): the UI shows "Setting up storage…" and retries.
 */
import type { FieldOption, SiteField } from '../core/fields/field';
import type { Mapping } from '../core/mapping/schema';
import type { MappingIssue } from '../core/mapping/validate';
import type { RunCounts } from '../core/plan/counts';
import type { HeaderIssue } from '../core/csv/header';
import type { Profile } from '../core/csv/profile';
import type { LookupKind } from '../core/lookups/lookup';

export type { FieldOption, HeaderIssue, LookupKind, Mapping, MappingIssue, Profile, RunCounts, SiteField };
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
  | 'LOOKUP_INCOMPLETE'
  /** Jira refused or failed a call Salvage needs; `detail.received` is the HTTP status. */
  | 'JIRA_UNAVAILABLE'
  | 'NOT_APPROVED'
  | 'STALE_MAPPING'
  | 'MAPPING_INVALID'
  | 'RUN_ACTIVE';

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
  mappingState: 'DRAFT' | 'APPROVED' | null;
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

export interface FieldsData {
  fields: SiteField[];
}

export interface FieldOptionsData {
  options: FieldOption[];
}

export interface SuggestData {
  locator: Mapping['locator'] | null;
  targets: Mapping['targets'];
}

export interface MappingData {
  mapping: Mapping | null;
  hash: string | null;
  state: 'DRAFT' | 'APPROVED' | null;
  source: string | null;
  /** The last approved mapping, for the diff on the approve screen. */
  approved: { mapping: Mapping; hash: string; approvedAt: string } | null;
}

export type SaveMappingData = { saved: true; hash: string } | { saved: false; issues: MappingIssue[] };
export type ApproveMappingData = { approved: true; hash: string } | { approved: false; issues: MappingIssue[] };

export interface RunSummary {
  id: string;
  jobId: string;
  /** Null when the import was deleted meanwhile. */
  jobName: string | null;
  kind: string;
  status: string;
  rowCount: number;
  /** Rows done so far. */
  cursorRow: number;
  counts: RunCounts | null;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunCell {
  rowNo: number;
  targetIdx: number;
  issueKey: string | null;
  status: string;
  code: string | null;
  detail: string | null;
  beforeText: string | null;
  afterText: string | null;
}

export interface ProblemGroup {
  status: string;
  code: string;
  count: number;
  /** What to do about it. */
  hint: string;
  examples: Pick<RunCell, 'rowNo' | 'issueKey' | 'targetIdx' | 'detail'>[];
}

export interface RunReport {
  run: RunSummary;
  /** Target names in mapping order; `targetIdx` points into it. */
  targets: { column: string | null; label: string }[];
  problems: ProblemGroup[];
}

export interface RunCellsData {
  cells: RunCell[];
  /** Pass to the next call; null on the last page. */
  next: { afterRow: number; afterTarget: number } | null;
}

export interface StartRunData {
  runId: string;
}
