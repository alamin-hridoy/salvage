import { sql, type UpdateQueryResponse } from '@forge/sql';
import { z } from 'zod';
import type { LookupEntry, LookupKind } from '../../core/lookups/lookup';
import { fromSqlDateTime, toSqlDateTime } from '../../core/time';
import { deleteInBatches, insertMany, toCount } from './sql-helpers';

/**
 * Forge SQL repositories (03-DATA-MODEL). Thin: parameterised SQL in, typed rows out, no business
 * rules (05-SECURITY T8: every value goes through bindParams, never into the SQL text).
 */

export type AuditAction =
  | 'JOB_CREATED'
  | 'LOOKUP_UPLOADED'
  | 'JOB_DELETED'
  | 'MAPPING_SAVED'
  | 'MAPPING_APPROVED'
  | 'RUN_STARTED'
  | 'RUN_FINISHED'
  | 'RUN_CANCELLED'
  | 'RUN_WARNING'
  | 'ACCOUNTS_ERASED';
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

export interface AuditRecord {
  id: string;
  at: Date;
  actor: string;
  action: string;
  jobId: string | null;
  runId: string | null;
  details: AuditDetails;
}

const Details = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

/** Newest first, starting after the given line. */
export async function listAudit(after: { at: Date; id: string } | null, limit: number): Promise<AuditRecord[]> {
  const at = after === null ? null : toSqlDateTime(after.at);
  const where = after === null ? '' : 'WHERE at < ? OR (at = ? AND id < ?) ';
  const statement = sql.prepare<{
    id: string;
    at: string;
    actor: string;
    action: string;
    job_id: string | null;
    run_id: string | null;
    details_json: string | null;
  }>(`SELECT id, at, actor, action, job_id, run_id, details_json FROM audit ${where}ORDER BY at DESC, id DESC LIMIT ${limit}`);
  const result = await (after === null ? statement : statement.bindParams(at, at, after.id)).execute();
  return result.rows.map((row) => ({
    id: row.id,
    at: fromSqlDateTime(row.at),
    actor: row.actor,
    action: row.action,
    jobId: row.job_id,
    runId: row.run_id,
    details: row.details_json === null ? {} : (Details.safeParse(JSON.parse(row.details_json)).data ?? {}),
  }));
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
  /** DRAFT, APPROVED, or null before the first save. */
  mappingState: string | null;
  /** Stored JSON text; parsing and checking it is the caller's job. */
  profileJson: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type JobSummaryRecord = Pick<JobRecord, 'id' | 'name' | 'status' | 'fileName' | 'rowCount' | 'mappingState' | 'createdAt' | 'updatedAt'>;

interface JobRow {
  id: string;
  name: string;
  status: string;
  file_name: string;
  file_sha256: string;
  header_json: string;
  row_count: number | string;
  mapping_state: string | null;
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
      'SELECT id, name, status, file_name, file_sha256, header_json, row_count, mapping_state, profile_json, created_by, created_at, updated_at FROM jobs WHERE id = ?',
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
    mappingState: row.mapping_state,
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
    .prepare<Pick<JobRow, 'id' | 'name' | 'status' | 'file_name' | 'row_count' | 'mapping_state' | 'created_at' | 'updated_at'>>(
      `SELECT id, name, status, file_name, row_count, mapping_state, created_at, updated_at FROM jobs ORDER BY created_at DESC, id LIMIT ${LIST_JOBS_LIMIT}`,
    )
    .execute();
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    fileName: row.file_name,
    rowCount: toCount(row.row_count),
    mappingState: row.mapping_state,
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
// Source rows

/** Stores rows `startRowNo…` of a job; each row is a JSON array of cells in header order. */
export async function insertRows(jobId: string, startRowNo: number, rows: readonly (readonly string[])[]): Promise<void> {
  await insertMany(
    'source_rows',
    ['job_id', 'row_no', 'data_json'],
    ['data_json'],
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
    ['to_value'],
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

/**
 * SPEC §2 item 8: removes everything the job stored (plans, runs, mapping versions, rows, lookups)
 * and the job itself. The audit table is untouched.
 */
export async function deleteJobData(jobId: string): Promise<{ rows: number; lookups: number; runs: number }> {
  const runs = await sql.prepare<{ id: string }>('SELECT id FROM runs WHERE job_id = ?').bindParams(jobId).execute();
  const deleteCells = async () => {
    for (const run of runs.rows) await deleteInBatches('cells', 'run_id = ?', [run.id]);
  };
  await deleteCells();
  await deleteInBatches('runs', 'job_id = ?', [jobId]);
  // A cancelled run may have stored one more batch meanwhile. Later ones are cleared by the runner.
  await deleteCells();
  await deleteInBatches('mapping_versions', 'job_id = ?', [jobId]);
  const rows = await deleteInBatches('source_rows', 'job_id = ?', [jobId]);
  const lookups = await deleteInBatches('lookups', 'job_id = ?', [jobId]);
  await sql.prepare<UpdateQueryResponse>('DELETE FROM jobs WHERE id = ?').bindParams(jobId).execute();
  return { rows, lookups, runs: runs.rows.length };
}
