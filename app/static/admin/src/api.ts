import { invoke } from '@forge/bridge';
import type {
  AdminEmailData,
  AppendRowsData,
  CreateJobData,
  DeleteJobData,
  ErrorDetail,
  JobDetail,
  JobSummary,
  LookupKind,
  PingData,
  Profile,
  ResolverError,
  ResolverResult,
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
