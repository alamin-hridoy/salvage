import { sql, type UpdateQueryResponse } from '@forge/sql';
import { z } from 'zod';
import type { LookupEntry, LookupKind } from '../../core/lookups/lookup';
import { fromSqlDateTime, toSqlDateTime } from '../../core/time';

/**
 * Forge SQL repositories (03-DATA-MODEL). Thin: parameterised SQL in, typed rows out, no business
 * rules (05-SECURITY T8: every value goes through bindParams, never into the SQL text).
 */

export type AuditAction = 'PING' | 'JOB_CREATED' | 'LOOKUP_UPLOADED' | 'JOB_DELETED';
export type AuditDetails = Record<string, string | number | boolean | null>;

export interface AuditEntry {
  id: string;
  at: Date;
  actor: string;
  action: AuditAction;
  jobId: string | null;
  runId: string | null;
  /** Counts, hashes and sources only: never cell values (05-SECURITY T6). */
  details: AuditDetails | null;
}

export async function insertAudit(entry: AuditEntry): Promise<void> {
  await sql
    .prepare('INSERT INTO audit (id, at, actor, action, job_id, run_id, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bindParams(
      entry.id,
      toSqlDateTime(entry.at),
      entry.actor,
      entry.action,
      entry.jobId,
      entry.runId,
      entry.details === null ? null : JSON.stringify(entry.details),
    )
    .execute();
}

/** COUNT(*) is a BIGINT, which Forge SQL returns as a string (FORGE-NOTES V3d). */
function toCount(value: number | string | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function countAudit(): Promise<number> {
  const result = await sql.prepare<{ n: number | string }>('SELECT COUNT(*) AS n FROM audit').execute();
  return toCount(result.rows[0]?.n);
}

export async function countAuditForJob(jobId: string): Promise<number> {
  const result = await sql
    .prepare<{ n: number | string }>('SELECT COUNT(*) AS n FROM audit WHERE job_id = ?')
    .bindParams(jobId)
    .execute();
  return toCount(result.rows[0]?.n);
}

// ---------------------------------------------------------------------------------------------
// Jobs

export type JobStatus = 'NEW' | 'PROFILED';

export interface NewJob {
  id: string;
  name: string;
  fileName: string;
  fileSha256: string;
  header: string[];
  rowCount: number;
  createdBy: string;
  at: Date;
}

export interface JobRecord {
  id: string;
  name: string;
  status: string;
  fileName: string;
  fileSha256: string;
  header: string[];
  rowCount: number;
  /** Stored JSON text; parsing and checking it is the caller's job. */
  profileJson: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type JobSummaryRecord = Pick<JobRecord, 'id' | 'name' | 'status' | 'fileName' | 'rowCount' | 'createdAt' | 'updatedAt'>;

interface JobRow {
  id: string;
  name: string;
  status: string;
  file_name: string;
  file_sha256: string;
  header_json: string;
  row_count: number | string;
  profile_json: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const HeaderJson = z.array(z.string());

export async function insertJob(job: NewJob): Promise<void> {
  const at = toSqlDateTime(job.at);
  await sql
    .prepare(
      'INSERT INTO jobs (id, name, status, file_name, file_sha256, header_json, row_count, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bindParams(job.id, job.name, 'NEW', job.fileName, job.fileSha256, JSON.stringify(job.header), job.rowCount, job.createdBy, at, at)
    .execute();
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  const result = await sql
    .prepare<JobRow>(
      'SELECT id, name, status, file_name, file_sha256, header_json, row_count, profile_json, created_by, created_at, updated_at FROM jobs WHERE id = ?',
    )
    .bindParams(jobId)
    .execute();
  const row = result.rows[0];
  if (row === undefined) return null;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    fileName: row.file_name,
    fileSha256: row.file_sha256,
    header: HeaderJson.parse(JSON.parse(row.header_json)),
    rowCount: toCount(row.row_count),
    profileJson: row.profile_json,
    createdBy: row.created_by,
    createdAt: fromSqlDateTime(row.created_at),
    updatedAt: fromSqlDateTime(row.updated_at),
  };
}

export const LIST_JOBS_LIMIT = 50;

/** Newest first. Leaves out the large columns (header, profile, mapping). */
export async function listJobs(): Promise<JobSummaryRecord[]> {
  const result = await sql
    .prepare<Pick<JobRow, 'id' | 'name' | 'status' | 'file_name' | 'row_count' | 'created_at' | 'updated_at'>>(
      `SELECT id, name, status, file_name, row_count, created_at, updated_at FROM jobs ORDER BY created_at DESC, id LIMIT ${LIST_JOBS_LIMIT}`,
    )
    .execute();
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    fileName: row.file_name,
    rowCount: toCount(row.row_count),
    createdAt: fromSqlDateTime(row.created_at),
    updatedAt: fromSqlDateTime(row.updated_at),
  }));
}

export async function setProfile(jobId: string, profileJson: string, at: Date): Promise<void> {
  await sql
    .prepare("UPDATE jobs SET profile_json = ?, status = 'PROFILED', updated_at = ? WHERE id = ?")
    .bindParams(profileJson, toSqlDateTime(at), jobId)
    .execute();
}

// ---------------------------------------------------------------------------------------------
// Bulk writes

/**
 * Rows per INSERT statement. A statement can bind at most 65,535 values (MySQL protocol), and a
 * 400 KB chunk of tiny rows could hold ~40,000 rows; 1,000 rows × 4 values stays far below both
 * that and the 1 MiB request limit (FORGE-NOTES V24).
 */
export const INSERT_BATCH_ROWS = 1_000;

/**
 * One multi-row INSERT per batch (FORGE-NOTES V24). `ON DUPLICATE KEY UPDATE` makes a retried
 * chunk overwrite instead of failing, so uploads are safe to retry.
 */
async function insertMany(
  table: 'source_rows' | 'lookups',
  columns: readonly string[],
  updateColumn: string,
  values: readonly (readonly (string | number)[])[],
): Promise<void> {
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  for (let start = 0; start < values.length; start += INSERT_BATCH_ROWS) {
    const batch = values.slice(start, start + INSERT_BATCH_ROWS);
    const query = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${batch.map(() => placeholder).join(', ')} ON DUPLICATE KEY UPDATE ${updateColumn} = VALUES(${updateColumn})`;
    await sql.prepare<UpdateQueryResponse>(query).bindParams(...batch.flat()).execute();
  }
}

export const DELETE_BATCH_ROWS = 5_000;

/** Deletes in batches so no single DELETE runs into the 10 s DML timeout (FORGE-NOTES V3f). */
async function deleteInBatches(table: 'source_rows' | 'lookups', where: string, params: readonly string[]): Promise<number> {
  let total = 0;
  for (;;) {
    const result = await sql
      .prepare<UpdateQueryResponse>(`DELETE FROM ${table} WHERE ${where} LIMIT ${DELETE_BATCH_ROWS}`)
      .bindParams(...params)
      .execute();
    const affected = result.rows.affectedRows;
    total += affected;
    if (affected < DELETE_BATCH_ROWS) return total;
  }
}

// ---------------------------------------------------------------------------------------------
// Source rows

/** Stores rows `startRowNo…` of a job; each row is a JSON array of cells in header order. */
export async function insertRows(jobId: string, startRowNo: number, rows: readonly (readonly string[])[]): Promise<void> {
  await insertMany(
    'source_rows',
    ['job_id', 'row_no', 'data_json'],
    'data_json',
    rows.map((row, i) => [jobId, startRowNo + i, JSON.stringify(row)]),
  );
}

export async function countRows(jobId: string): Promise<number> {
  const result = await sql
    .prepare<{ n: number | string }>('SELECT COUNT(*) AS n FROM source_rows WHERE job_id = ?')
    .bindParams(jobId)
    .execute();
  return toCount(result.rows[0]?.n);
}

// ---------------------------------------------------------------------------------------------
// Lookups

export async function clearLookup(jobId: string, kind: LookupKind): Promise<number> {
  return deleteInBatches('lookups', 'job_id = ? AND kind = ?', [jobId, kind]);
}

export async function insertLookups(jobId: string, kind: LookupKind, entries: readonly LookupEntry[]): Promise<void> {
  await insertMany(
    'lookups',
    ['job_id', 'kind', 'from_value', 'to_value'],
    'to_value',
    entries.map((e) => [jobId, kind, e.from, e.to]),
  );
}

export async function countLookups(jobId: string): Promise<Record<LookupKind, number>> {
  const result = await sql
    .prepare<{ kind: string; n: number | string }>('SELECT kind, COUNT(*) AS n FROM lookups WHERE job_id = ? GROUP BY kind')
    .bindParams(jobId)
    .execute();
  const counts: Record<LookupKind, number> = { issueIdMap: 0, userMap: 0 };
  for (const row of result.rows) {
    if (row.kind === 'issueIdMap' || row.kind === 'userMap') counts[row.kind] = toCount(row.n);
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------
// Delete

/** SPEC §2 item 8: removes the rows, lookups and the job itself. The audit table is untouched. */
export async function deleteJobData(jobId: string): Promise<{ rows: number; lookups: number }> {
  const rows = await deleteInBatches('source_rows', 'job_id = ?', [jobId]);
  const lookups = await deleteInBatches('lookups', 'job_id = ?', [jobId]);
  await sql.prepare<UpdateQueryResponse>('DELETE FROM jobs WHERE id = ?').bindParams(jobId).execute();
  return { rows, lookups };
}
