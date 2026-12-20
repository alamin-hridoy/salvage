import { sql, type UpdateQueryResponse } from '@forge/sql';
import { z } from 'zod';
import { sha256Hex } from '../../core/hash';
import type { StoredCell } from '../../core/apply/issue-writes';
import { canonicalJson, type Json } from '../../core/json';
import type { LookupKind } from '../../core/lookups/lookup';
import type { CellStatus } from '../../core/plan/codes';
import type { DuplicateGroup } from '../../core/plan/duplicates';
import type { PlannedCell, SourceRow } from '../../core/plan/plan';
import { fromSqlDateTime, toSqlDateTime } from '../../core/time';
import { deleteInBatches, insertMany, toCount } from './sql-helpers';

/** Runs, their cells, and the batched reads the runner needs. Thin: no business rules. */

export type RunKind = 'DRY_RUN' | 'APPLY' | 'ROLLBACK';
export type RunStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';

export interface NewRun {
  id: string;
  jobId: string;
  kind: RunKind;
  /** APPLY: its dry run. ROLLBACK: its apply run. */
  parentRunId: string | null;
  mappingHash: string;
  fileSha256: string;
  fieldsJson: string;
  rowCount: number;
  startedBy: string;
  at: Date;
}

export interface RunRecord {
  id: string;
  jobId: string;
  kind: string;
  parentRunId: string | null;
  status: string;
  mappingHash: string;
  fileSha256: string;
  rowCount: number;
  cursorRow: number;
  countsJson: string | null;
  errorCode: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

interface RunRow {
  id: string;
  job_id: string;
  kind: string;
  parent_run_id: string | null;
  status: string;
  mapping_hash: string;
  file_sha256: string;
  row_count: number | string;
  cursor_row: number | string;
  counts_json: string | null;
  error_code: string | null;
  started_at: string;
  finished_at: string | null;
}

const RUN_COLUMNS =
  'id, job_id, kind, parent_run_id, status, mapping_hash, file_sha256, row_count, cursor_row, counts_json, error_code, started_at, finished_at';

const toRun = (row: RunRow): RunRecord => ({
  id: row.id,
  jobId: row.job_id,
  kind: row.kind,
  parentRunId: row.parent_run_id,
  status: row.status,
  mappingHash: row.mapping_hash,
  fileSha256: row.file_sha256,
  rowCount: toCount(row.row_count),
  cursorRow: toCount(row.cursor_row),
  countsJson: row.counts_json,
  errorCode: row.error_code,
  startedAt: fromSqlDateTime(row.started_at),
  finishedAt: row.finished_at === null ? null : fromSqlDateTime(row.finished_at),
});

export async function insertRun(run: NewRun): Promise<void> {
  await sql
    .prepare<UpdateQueryResponse>(
      'INSERT INTO runs (id, job_id, kind, parent_run_id, status, mapping_hash, file_sha256, fields_json, row_count, started_by, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bindParams(run.id, run.jobId, run.kind, run.parentRunId, 'QUEUED', run.mappingHash, run.fileSha256, run.fieldsJson, run.rowCount, run.startedBy, toSqlDateTime(run.at))
    .execute();
}

export async function getRun(runId: string): Promise<RunRecord | null> {
  const result = await sql.prepare<RunRow>(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`).bindParams(runId).execute();
  const row = result.rows[0];
  return row === undefined ? null : toRun(row);
}

export const deleteCells = (runId: string): Promise<number> => deleteInBatches('cells', 'run_id = ?', [runId]);

export async function getRunFields(runId: string): Promise<string | null> {
  const result = await sql.prepare<{ fields_json: string }>('SELECT fields_json FROM runs WHERE id = ?').bindParams(runId).execute();
  return result.rows[0]?.fields_json ?? null;
}

export const LIST_RUNS_LIMIT = 50;

/** Newest first, for every job. */
export async function listRuns(): Promise<RunRecord[]> {
  const result = await sql.prepare<RunRow>(`SELECT ${RUN_COLUMNS} FROM runs ORDER BY started_at DESC, id LIMIT ${LIST_RUNS_LIMIT}`).execute();
  return result.rows.map(toRun);
}

export async function hasActiveRun(jobId: string): Promise<boolean> {
  const result = await sql
    .prepare<{ id: string }>("SELECT id FROM runs WHERE job_id = ? AND status IN ('QUEUED', 'RUNNING') LIMIT 1")
    .bindParams(jobId)
    .execute();
  return result.rows.length > 0;
}

/** Records progress. The status check keeps a cancelled run cancelled. */
export async function advanceRun(runId: string, cursorRow: number): Promise<void> {
  await sql
    .prepare<UpdateQueryResponse>("UPDATE runs SET status = 'RUNNING', cursor_row = ? WHERE id = ? AND status IN ('QUEUED', 'RUNNING')")
    .bindParams(cursorRow, runId)
    .execute();
}

export async function finishRun(
  runId: string,
  end: { status: 'DONE' | 'FAILED' | 'CANCELLED'; countsJson: string | null; errorCode: string | null; at: Date },
): Promise<boolean> {
  const result = await sql
    .prepare<UpdateQueryResponse>(
      "UPDATE runs SET status = ?, counts_json = ?, error_code = ?, finished_at = ? WHERE id = ? AND status IN ('QUEUED', 'RUNNING')",
    )
    .bindParams(end.status, end.countsJson, end.errorCode, toSqlDateTime(end.at), runId)
    .execute();
  return result.rows.affectedRows > 0;
}

// ---------------------------------------------------------------------------------------------
// Reads for a batch

/** A response can hold 4 MiB (FORGE-NOTES V3f) and a row up to 60 KB, so a batch also ends by size. */
export const READ_BATCH_BYTES = 2_500_000;
const RowCells = z.array(z.string());

/** Up to `limit` rows after `afterRow`, in order; always at least one if any are left. */
export async function readRows(jobId: string, afterRow: number, limit: number): Promise<SourceRow[]> {
  const sizes = await sql
    .prepare<{ row_no: number | string; n: number | string }>(
      `SELECT row_no, LENGTH(data_json) AS n FROM source_rows WHERE job_id = ? AND row_no > ? ORDER BY row_no LIMIT ${limit}`,
    )
    .bindParams(jobId, afterRow)
    .execute();
  let bytes = 0;
  let lastRow = afterRow;
  for (const row of sizes.rows) {
    bytes += toCount(row.n);
    if (lastRow !== afterRow && bytes > READ_BATCH_BYTES) break;
    lastRow = toCount(row.row_no);
  }
  if (lastRow === afterRow) return [];
  const result = await sql
    .prepare<{ row_no: number | string; data_json: string }>(
      'SELECT row_no, data_json FROM source_rows WHERE job_id = ? AND row_no > ? AND row_no <= ? ORDER BY row_no',
    )
    .bindParams(jobId, afterRow, lastRow)
    .execute();
  return result.rows.map((row) => ({ rowNo: toCount(row.row_no), cells: RowCells.parse(JSON.parse(row.data_json)) }));
}

export const LOOKUP_READ_KEYS = 1_000;

/** Only the entries a batch asks for: a map can hold 100,000. */
export async function readLookups(jobId: string, kind: LookupKind, keys: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < keys.length; i += LOOKUP_READ_KEYS) {
    const chunk = keys.slice(i, i + LOOKUP_READ_KEYS);
    const result = await sql
      .prepare<{ from_value: string; to_value: string }>(
        `SELECT from_value, to_value FROM lookups WHERE job_id = ? AND kind = ? AND from_value IN (${chunk.map(() => '?').join(', ')})`,
      )
      .bindParams(jobId, kind, ...chunk)
      .execute();
    for (const row of result.rows) found.set(row.from_value, row.to_value);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// Cells

const CELL_VALUES = [
  'issue_id',
  'issue_key',
  'status',
  'code',
  'detail',
  'before_json',
  'after_json',
  'before_text',
  'after_text',
  'after_hash',
] as const;

const jsonOrNull = (value: PlannedCell['before']) => (value === undefined ? null : canonicalJson(value));

/** Stores a batch of cells. The primary key makes a repeated batch overwrite itself. */
export async function writeCells(runId: string, cells: readonly PlannedCell[]): Promise<void> {
  await insertMany(
    'cells',
    ['run_id', 'row_no', 'target_idx', ...CELL_VALUES],
    CELL_VALUES,
    cells.map((c) => [
      runId,
      c.rowNo,
      c.targetIdx,
      c.issueId,
      c.issueKey,
      c.status,
      c.code,
      c.detail === null ? null : c.detail.slice(0, 300),
      jsonOrNull(c.before),
      jsonOrNull(c.after),
      c.beforeText,
      c.afterText,
      c.afterKey === null ? null : sha256Hex(c.afterKey),
    ]),
  );
}

/** Same rule as `isPending` in core/plan/duplicates.ts. */
const PENDING = "(status = 'OK' OR code = 'ALREADY_EQUAL')";
export const DUPLICATE_PAGE = 200;

/** Issue+target pairs that more than one row still wants to write. Handled pairs drop out, so ask again until empty. */
export async function duplicateGroups(runId: string): Promise<DuplicateGroup[]> {
  const result = await sql
    .prepare<{ issue_id: string; target_idx: number | string; n: number | string; d: number | string; first_row: number | string }>(
      `SELECT issue_id, target_idx, COUNT(*) AS n, COUNT(DISTINCT after_hash) AS d, MIN(row_no) AS first_row FROM cells WHERE run_id = ? AND issue_id IS NOT NULL AND ${PENDING} GROUP BY issue_id, target_idx HAVING COUNT(*) > 1 LIMIT ${DUPLICATE_PAGE}`,
    )
    .bindParams(runId)
    .execute();
  return result.rows.map((row) => ({
    issueId: row.issue_id,
    targetIdx: toCount(row.target_idx),
    count: toCount(row.n),
    distinct: toCount(row.d),
    firstRowNo: toCount(row.first_row),
  }));
}

/** One statement per group, so a group is never left half marked. */
export async function markGroup(runId: string, group: DuplicateGroup, verdict: 'DUPLICATE_DIFFERENT' | 'DUPLICATE_SAME'): Promise<void> {
  const conflict = verdict === 'DUPLICATE_DIFFERENT';
  await sql
    .prepare<UpdateQueryResponse>(
      `UPDATE cells SET status = ?, code = ? WHERE run_id = ? AND issue_id = ? AND target_idx = ? AND ${PENDING} AND row_no > ?`,
    )
    .bindParams(conflict ? 'CONFLICT' : 'NOOP', verdict, runId, group.issueId, group.targetIdx, conflict ? 0 : group.firstRowNo)
    .execute();
}

// ---------------------------------------------------------------------------------------------
// Apply and rollback

/**
 * Which cells of the earlier run are acted on. APPLY takes the dry run's OK cells. ROLLBACK takes the
 * applied ones, plus any left OK (`WRITING`) by an apply that stopped: Jira may have those changes.
 */
const SOURCE = { APPLY: "status = 'OK'", ROLLBACK: "status IN ('APPLIED', 'OK')" } as const;

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');
const parseJson = (text: string | null): Json | undefined => (text === null ? undefined : (JSON.parse(text) as Json));

export interface IssueBatch {
  cells: StoredCell[];
  /** The first row of the last issue. Issues are taken in this order, so it's where the next batch starts. */
  lastRow: number;
}

/** The next whole issues after `afterRow`, at most `limit` and within the response limit; null at the end. */
export async function readIssueBatch(sourceRunId: string, mode: 'APPLY' | 'ROLLBACK', afterRow: number, limit: number): Promise<IssueBatch | null> {
  const issues = await sql
    .prepare<{ issue_id: string; first_row: number | string }>(
      `SELECT issue_id, MIN(row_no) AS first_row FROM cells WHERE run_id = ? AND ${SOURCE[mode]} AND issue_id IS NOT NULL GROUP BY issue_id HAVING MIN(row_no) > ? ORDER BY first_row LIMIT ${limit}`,
    )
    .bindParams(sourceRunId, afterRow)
    .execute();
  if (issues.rows.length === 0) return null;
  const ids = issues.rows.map((row) => row.issue_id);
  const sizes = await sql
    .prepare<{ issue_id: string; n: number | string }>(
      `SELECT issue_id, SUM(COALESCE(LENGTH(before_json), 0) + COALESCE(LENGTH(after_json), 0)) AS n FROM cells WHERE run_id = ? AND ${SOURCE[mode]} AND issue_id IN (${marks(ids)}) GROUP BY issue_id`,
    )
    .bindParams(sourceRunId, ...ids)
    .execute();
  const bytesOf = new Map(sizes.rows.map((row) => [row.issue_id, toCount(row.n)]));
  let bytes = 0;
  const taken: typeof issues.rows = [];
  for (const row of issues.rows) {
    bytes += bytesOf.get(row.issue_id) ?? 0;
    if (taken.length > 0 && bytes > READ_BATCH_BYTES) break;
    taken.push(row);
  }
  const takenIds = taken.map((row) => row.issue_id);
  const result = await sql
    .prepare<{
      row_no: number | string;
      target_idx: number | string;
      issue_id: string;
      issue_key: string | null;
      before_json: string | null;
      after_json: string | null;
      before_text: string | null;
      after_text: string | null;
    }>(
      `SELECT row_no, target_idx, issue_id, issue_key, before_json, after_json, before_text, after_text FROM cells WHERE run_id = ? AND ${SOURCE[mode]} AND issue_id IN (${marks(takenIds)}) ORDER BY row_no, target_idx`,
    )
    .bindParams(sourceRunId, ...takenIds)
    .execute();
  return {
    cells: result.rows.map((row) => ({
      rowNo: toCount(row.row_no),
      targetIdx: toCount(row.target_idx),
      issueId: row.issue_id,
      issueKey: row.issue_key,
      before: parseJson(row.before_json),
      after: parseJson(row.after_json),
      beforeText: row.before_text,
      afterText: row.after_text,
    })),
    lastRow: toCount(taken.at(-1)?.first_row),
  };
}

export const cellId = (cell: { rowNo: number; targetIdx: number }): string => `${cell.rowNo}:${cell.targetIdx}`;

/** Status of each cell this run already stored for these issues, so a resumed batch skips finished ones. */
export async function readCellStatuses(runId: string, issueIds: readonly string[]): Promise<Map<string, string>> {
  const result = await sql
    .prepare<{ row_no: number | string; target_idx: number | string; status: string }>(
      `SELECT row_no, target_idx, status FROM cells WHERE run_id = ? AND issue_id IN (${marks(issueIds)})`,
    )
    .bindParams(runId, ...issueIds)
    .execute();
  return new Map(result.rows.map((row) => [cellId({ rowNo: toCount(row.row_no), targetIdx: toCount(row.target_idx) }), row.status]));
}

export interface CellCount {
  status: string;
  code: string | null;
  count: number;
}

export async function countCells(runId: string): Promise<CellCount[]> {
  const result = await sql
    .prepare<{ status: string; code: string | null; n: number | string }>(
      'SELECT status, code, COUNT(*) AS n FROM cells WHERE run_id = ? GROUP BY status, code',
    )
    .bindParams(runId)
    .execute();
  return result.rows.map((row) => ({ status: row.status, code: row.code, count: toCount(row.n) }));
}

/** Issues with at least one cell in this status. */
export async function countIssues(runId: string, status: CellStatus): Promise<number> {
  const result = await sql
    .prepare<{ n: number | string }>('SELECT COUNT(DISTINCT issue_id) AS n FROM cells WHERE run_id = ? AND status = ?')
    .bindParams(runId, status)
    .execute();
  return toCount(result.rows[0]?.n);
}

export interface CellQuery {
  status: string | null;
  code: string | null;
  afterRow: number;
  afterTarget: number;
  limit: number;
}

export interface CellRecord {
  rowNo: number;
  targetIdx: number;
  issueKey: string | null;
  status: string;
  code: string | null;
  detail: string | null;
  beforeText: string | null;
  afterText: string | null;
}

/** One page in row order, starting after (afterRow, afterTarget). Leaves out the full JSON values. */
export async function listCells(runId: string, query: CellQuery): Promise<CellRecord[]> {
  const filters = ['run_id = ?', '(row_no > ? OR (row_no = ? AND target_idx > ?))'];
  const params: (string | number)[] = [runId, query.afterRow, query.afterRow, query.afterTarget];
  if (query.status !== null) {
    filters.push('status = ?');
    params.push(query.status);
  }
  if (query.code !== null) {
    filters.push('code = ?');
    params.push(query.code);
  }
  const result = await sql
    .prepare<{
      row_no: number | string;
      target_idx: number | string;
      issue_key: string | null;
      status: string;
      code: string | null;
      detail: string | null;
      before_text: string | null;
      after_text: string | null;
    }>(
      `SELECT row_no, target_idx, issue_key, status, code, detail, before_text, after_text FROM cells WHERE ${filters.join(' AND ')} ORDER BY row_no, target_idx LIMIT ${query.limit}`,
    )
    .bindParams(...params)
    .execute();
  return result.rows.map((row) => ({
    rowNo: toCount(row.row_no),
    targetIdx: toCount(row.target_idx),
    issueKey: row.issue_key,
    status: row.status,
    code: row.code,
    detail: row.detail,
    beforeText: row.before_text,
    afterText: row.after_text,
  }));
}
