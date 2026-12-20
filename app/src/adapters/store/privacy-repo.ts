import { sql, type UpdateQueryResponse } from '@forge/sql';
import type { SourceRow } from '../../core/plan/plan';
import { CLOSED_TEXT, NO_ACCOUNT, personIn, userJson, type Sighting } from '../../core/privacy/accounts';
import { fromSqlDateTime } from '../../core/time';
import { insertBatches, toCount } from './sql-helpers';

/** Finds and erases people in the tables (ADR-014). Thin: which people, and when, is decided in runner/privacy.ts. */

/** Where an account ID is stored on its own: who did something, and when. Fixed names, never input (05-SECURITY T8). */
const RECORDS = [
  { table: 'audit', person: 'actor', at: 'at' },
  { table: 'jobs', person: 'created_by', at: 'created_at' },
  { table: 'mapping_versions', person: 'approved_by', at: 'approved_at' },
  { table: 'runs', person: 'started_by', at: 'started_at' },
] as const;

export async function peopleInRecords(): Promise<Sighting[]> {
  const found: Sighting[] = [];
  for (const { table, person, at } of RECORDS) {
    const result = await sql.prepare<{ id: string; since: string }>(`SELECT ${person} AS id, MIN(${at}) AS since FROM ${table} GROUP BY ${person}`).execute();
    found.push(...result.rows.map((row) => ({ accountId: row.id, at: fromSqlDateTime(row.since) })));
  }
  return found;
}

export async function eraseInRecords(accountId: string): Promise<void> {
  for (const { table, person } of RECORDS) {
    await sql.prepare<UpdateQueryResponse>(`UPDATE ${table} SET ${person} = ? WHERE ${person} = ?`).bindParams(NO_ACCOUNT, accountId).execute();
  }
}

// ---------------------------------------------------------------------------------------------
// Cells

export interface RunRef {
  id: string;
  jobId: string;
  kind: string;
  mappingHash: string;
  rowCount: number;
  startedAt: Date;
}

export async function listAllRuns(): Promise<RunRef[]> {
  const result = await sql
    .prepare<{ id: string; job_id: string; kind: string; mapping_hash: string; row_count: number | string; started_at: string }>(
      'SELECT id, job_id, kind, mapping_hash, row_count, started_at FROM runs ORDER BY started_at, id',
    )
    .execute();
  return result.rows.map((row) => ({
    id: row.id,
    jobId: row.job_id,
    kind: row.kind,
    mappingHash: row.mapping_hash,
    rowCount: toCount(row.row_count),
    startedAt: fromSqlDateTime(row.started_at),
  }));
}

/** Rows of a run per statement, so none comes near the time limits (FORGE-NOTES V3f, V3g). */
export const ROW_STEP = 5_000;
const IN_RANGE = 'run_id = ? AND row_no > ? AND row_no <= ?';
const SIDES = ['before', 'after'] as const;

async function forRanges(run: RunRef, body: (range: [string, number, number]) => Promise<void>): Promise<void> {
  for (let from = 0; from < run.rowCount; from += ROW_STEP) await body([run.id, from, from + ROW_STEP]);
}

export async function peopleInCells(run: RunRef): Promise<string[]> {
  const found = new Set<string>();
  await forRanges(run, async (range) => {
    for (const side of SIDES) {
      const result = await sql
        .prepare<{ value: string }>(`SELECT DISTINCT ${side}_json AS value FROM cells WHERE ${IN_RANGE} AND ${side}_json LIKE '{"accountId":"%'`)
        .bindParams(...range)
        .execute();
      for (const row of result.rows) {
        const person = personIn(row.value);
        if (person !== null) found.add(person);
      }
    }
  });
  return [...found];
}

/** The cells that took this person from the file. */
export async function cellsNaming(run: RunRef, accountId: string): Promise<{ rowNo: number; targetIdx: number }[]> {
  const found: { rowNo: number; targetIdx: number }[] = [];
  await forRanges(run, async (range) => {
    const result = await sql
      .prepare<{ row_no: number | string; target_idx: number | string }>(`SELECT row_no, target_idx FROM cells WHERE ${IN_RANGE} AND after_json = ?`)
      .bindParams(...range, userJson(accountId))
      .execute();
    found.push(...result.rows.map((row) => ({ rowNo: toCount(row.row_no), targetIdx: toCount(row.target_idx) })));
  });
  return found;
}

export async function renameInCells(run: RunRef, accountId: string, name: string): Promise<void> {
  await forRanges(run, async (range) => {
    for (const side of SIDES) {
      await sql
        .prepare<UpdateQueryResponse>(`UPDATE cells SET ${side}_text = ? WHERE ${IN_RANGE} AND ${side}_json = ?`)
        .bindParams(name, ...range, userJson(accountId))
        .execute();
    }
  });
}

export async function eraseInCells(run: RunRef, accountId: string): Promise<void> {
  await forRanges(run, async (range) => {
    for (const side of SIDES) {
      const hash = side === 'after' ? ', after_hash = NULL' : '';
      await sql
        .prepare<UpdateQueryResponse>(`UPDATE cells SET ${side}_text = ?, ${side}_json = ?${hash} WHERE ${IN_RANGE} AND ${side}_json = ?`)
        .bindParams(CLOSED_TEXT, userJson(NO_ACCOUNT), ...range, userJson(accountId))
        .execute();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Uploaded file and user map

/** Overwrites stored rows. An UPDATE, so the rows of an import that was just deleted don't come back. */
export async function replaceRows(jobId: string, rows: readonly SourceRow[]): Promise<void> {
  for (const batch of insertBatches(rows.map((row) => [row.rowNo, JSON.stringify(row.cells)]))) {
    const cases = batch.map(() => 'WHEN ? THEN ?').join(' ');
    const marks = batch.map(() => '?').join(', ');
    await sql
      .prepare<UpdateQueryResponse>(`UPDATE source_rows SET data_json = CASE row_no ${cases} ELSE data_json END WHERE job_id = ? AND row_no IN (${marks})`)
      .bindParams(...batch.flat(), jobId, ...batch.map(([rowNo]) => rowNo ?? null))
      .execute();
  }
}

export async function replaceProfile(jobId: string, profileJson: string): Promise<void> {
  await sql.prepare<UpdateQueryResponse>('UPDATE jobs SET profile_json = ? WHERE id = ?').bindParams(profileJson, jobId).execute();
}

export async function eraseFromUserMap(jobId: string, key: string): Promise<void> {
  await sql.prepare<UpdateQueryResponse>("DELETE FROM lookups WHERE job_id = ? AND kind = 'userMap' AND from_value = ?").bindParams(jobId, key).execute();
}
