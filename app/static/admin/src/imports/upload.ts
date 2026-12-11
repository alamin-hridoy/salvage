import { chunkRows } from '../../../../src/core/csv/chunk';
import { LIMITS } from '../../../../src/core/csv/limits';
import { profileColumns } from '../../../../src/core/csv/profile';
import { validateLookup, type LookupIssue } from '../../../../src/core/lookups/lookup';
import { ApiError, appendRows, createJob, finishUpload, uploadLookup, type JobDetail, type LookupKind } from '../api';
import type { ParsedCsv } from './read-file';

export type UploadError =
  | { code: 'ROW_TOO_LARGE'; rowNo: number }
  | { code: 'LOOKUP_INVALID'; issues: LookupIssue[]; issueCount: number }
  | { code: 'API'; error: ApiError };

export class UploadFailure extends Error {
  constructor(readonly failure: UploadError) {
    super(failure.code);
    this.name = 'UploadFailure';
  }
}

const RETRIES = 3;

/** Retries network failures and INTERNAL errors (a chunk is safe to resend); everything else stops. */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      const retryable = error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'INTERNAL');
      if (!retryable || attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

function apiFailure(error: unknown): never {
  if (error instanceof ApiError) throw new UploadFailure({ code: 'API', error });
  throw error;
}

export interface UploadProgress {
  done: number;
  total: number;
}

/**
 * The whole upload (SPEC §2 items 1–2): chunk, profile in the browser (ADR-009), create the job,
 * send every chunk, then finish (the server checks the row count and the profile).
 */
export async function uploadImport(
  csv: ParsedCsv,
  name: string,
  source: 'ui' | 'demo',
  onProgress: (progress: UploadProgress) => void,
): Promise<JobDetail> {
  const chunks = chunkRows(csv.rows);
  if (!chunks.ok) throw new UploadFailure({ code: 'ROW_TOO_LARGE', rowNo: chunks.rowNo });
  const profile = profileColumns(csv.header, csv.rows);
  const total = csv.rows.length;
  onProgress({ done: 0, total });
  try {
    const { jobId } = await createJob({
      name,
      fileName: csv.fileName,
      fileSha256: csv.sha256,
      fileBytes: csv.fileBytes,
      header: csv.header,
      rowCount: total,
      source,
    });
    let done = 0;
    for (const chunk of chunks.chunks) {
      await withRetry(() => appendRows(jobId, chunk.startRowNo, chunk.rows));
      done += chunk.rows.length;
      onProgress({ done, total });
    }
    return await withRetry(() => finishUpload(jobId, profile));
  } catch (error) {
    return apiFailure(error);
  }
}

/** Uploads a lookup map for a job after checking its fixed header and duplicates locally. */
export async function uploadLookupFile(jobId: string, kind: LookupKind, csv: ParsedCsv): Promise<number> {
  const checked = validateLookup(kind, csv.header, csv.rows);
  if (!checked.ok) throw new UploadFailure({ code: 'LOOKUP_INVALID', issues: checked.issues, issueCount: checked.issueCount });
  const pairs = checked.entries.map((e) => [e.from, e.to]);
  const chunks = chunkRows(pairs, { maxRowBytes: LIMITS.maxLookupValueLength * 8 });
  if (!chunks.ok) throw new UploadFailure({ code: 'ROW_TOO_LARGE', rowNo: chunks.rowNo });
  try {
    let count = 0;
    for (const [index, chunk] of chunks.chunks.entries()) {
      const result = await withRetry(() =>
        uploadLookup({
          jobId,
          kind,
          chunkIndex: index,
          final: index === chunks.chunks.length - 1,
          fileSha256: csv.sha256,
          totalEntries: pairs.length,
          entries: chunk.rows,
        }),
      );
      count = result.count;
    }
    return count;
  } catch (error) {
    return apiFailure(error);
  }
}
