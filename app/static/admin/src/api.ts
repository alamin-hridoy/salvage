import { invoke } from '@forge/bridge';
import type {
  AdminEmailData,
  AppendRowsData,
  ApproveMappingData,
  AuditData,
  CreateJobData,
  DeleteJobData,
  ErrorDetail,
  FieldOptionsData,
  FieldsData,
  JobDetail,
  JobSummary,
  LookupKind,
  Mapping,
  MappingData,
  PingData,
  Profile,
  ResolverError,
  ResolverResult,
  RunCellsData,
  RunReport,
  RunSummary,
  SaveMappingData,
  StartRunData,
  SuggestData,
  UploadLookupData,
} from '../../../src/shared/resolver-types';

export type * from '../../../src/shared/resolver-types';

/** Why a call didn't return data. `NOT_READY` = storage still being set up (ADR-007). */
export type ApiErrorCode = ResolverError | 'NOT_READY' | 'NETWORK';

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly detail?: ErrorDetail,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/**
 * `invoke` is typed `T | { body: T; metadata }`; the wrapped form only comes back when invoke
 * metadata is requested, which we never do. ResolverResult always has `ok` and never `body`.
 */
async function raw<T>(key: string, payload?: Record<string, unknown>): Promise<ResolverResult<T>> {
  let response: unknown;
  try {
    response = await invoke<ResolverResult<T>>(key, payload);
  } catch {
    throw new ApiError('NETWORK');
  }
  if (typeof response === 'object' && response !== null && !('ok' in response) && 'body' in response) {
    return (response as { body: ResolverResult<T> }).body;
  }
  return response as ResolverResult<T>;
}

/** Calls a resolver and returns its data, or throws ApiError. */
async function call<T>(key: string, payload?: Record<string, unknown>): Promise<T> {
  const result = await raw<T>(key, payload);
  if (!result.ok) throw new ApiError(result.error, result.detail);
  if (!result.schemaReady) throw new ApiError('NOT_READY');
  return result.data;
}

export const ping = (): Promise<PingData> => call<PingData>('ping');

export const listJobs = (): Promise<JobSummary[]> => call<JobSummary[]>('listJobs');
export const getJob = (jobId: string): Promise<JobDetail> => call<JobDetail>('getJob', { jobId });
export const deleteJob = (jobId: string): Promise<DeleteJobData> => call<DeleteJobData>('deleteJob', { jobId });
export const adminEmail = (): Promise<AdminEmailData> => call<AdminEmailData>('adminEmail');

export interface CreateJobRequest {
  name: string;
  fileName: string;
  fileSha256: string;
  fileBytes: number;
  header: string[];
  rowCount: number;
  source: 'ui' | 'demo';
}

export const createJob = (request: CreateJobRequest): Promise<CreateJobData> =>
  call<CreateJobData>('createJob', { ...request });

export const appendRows = (jobId: string, startRowNo: number, rows: string[][]): Promise<AppendRowsData> =>
  call<AppendRowsData>('appendRows', { jobId, startRowNo, rows });

export const finishUpload = (jobId: string, profile: Profile): Promise<JobDetail> =>
  call<JobDetail>('finishUpload', { jobId, profile });

export interface UploadLookupRequest {
  jobId: string;
  kind: LookupKind;
  chunkIndex: number;
  final: boolean;
  fileSha256: string;
  totalEntries: number;
  entries: string[][];
}

export const uploadLookup = (request: UploadLookupRequest): Promise<UploadLookupData> =>
  call<UploadLookupData>('uploadLookup', { ...request });

export const listFields = (): Promise<FieldsData> => call<FieldsData>('listFields');
export const getFieldOptions = (fieldId: string): Promise<FieldOptionsData> => call<FieldOptionsData>('getFieldOptions', { fieldId });
export const suggestMapping = (jobId: string): Promise<SuggestData> => call<SuggestData>('suggestMapping', { jobId });
export const getMapping = (jobId: string): Promise<MappingData> => call<MappingData>('getMapping', { jobId });
export const saveDraftMapping = (jobId: string, mapping: Mapping): Promise<SaveMappingData> =>
  call<SaveMappingData>('saveDraftMapping', { jobId, mapping });
/** `hash` names the mapping on screen, so an admin can't approve one that changed meanwhile. */
export const approveMapping = (jobId: string, hash: string): Promise<ApproveMappingData> =>
  call<ApproveMappingData>('approveMapping', { jobId, hash });

export const startDryRun = (jobId: string): Promise<StartRunData> => call<StartRunData>('startRun', { jobId, kind: 'DRY_RUN' });
/** Only called from a confirm dialog. `confirmed` is its checkbox; the server refuses without it. */
export const startWrite = (kind: 'APPLY' | 'ROLLBACK', jobId: string, parentRunId: string, confirmed: boolean): Promise<StartRunData> =>
  call<StartRunData>('startRun', { kind, jobId, parentRunId, confirmed });
export const listAudit = (after: AuditData['next'], limit: number): Promise<AuditData> => call<AuditData>('listAudit', { after, limit });
export const listRuns = (): Promise<RunSummary[]> => call<RunSummary[]>('listRuns');
export const getRun = (runId: string): Promise<RunSummary> => call<RunSummary>('getRun', { runId });
export const getRunReport = (runId: string): Promise<RunReport> => call<RunReport>('getRunReport', { runId });
export const cancelRun = (runId: string): Promise<RunSummary> => call<RunSummary>('cancelRun', { runId });

export interface RunCellsRequest {
  runId: string;
  status: string | null;
  code: string | null;
  afterRow: number;
  afterTarget: number;
  limit: number;
}

export const getRunCells = (request: RunCellsRequest): Promise<RunCellsData> => call<RunCellsData>('getRunCells', { ...request });
