import { sql, type UpdateQueryResponse } from '@forge/sql';
import { utf8Length } from '../../core/csv/limits';

/** Table names are fixed here, so no caller can put input into the SQL text (05-SECURITY T8). */
type BulkTable = 'source_rows' | 'lookups' | 'cells';
type OwnedTable = BulkTable | 'runs' | 'mapping_versions';

/** COUNT(*) is a BIGINT, which Forge SQL returns as a string (FORGE-NOTES V3d). */
export function toCount(value: number | string | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Rows per INSERT statement. A statement can bind at most 65,535 values (MySQL protocol), and a
 * request at most 1 MiB (FORGE-NOTES V24), so batches end at whichever limit comes first.
 */
export const INSERT_BATCH_ROWS = 1_000;
export const INSERT_BATCH_BYTES = 700_000;

export type SqlValue = string | number | null;

const sizeOf = (row: readonly SqlValue[]) => row.reduce<number>((n, v) => n + (typeof v === 'string' ? utf8Length(v) + 8 : 16), 0);

export function insertBatches(values: readonly (readonly SqlValue[])[]): (readonly SqlValue[])[][] {
  const batches: (readonly SqlValue[])[][] = [];
  let bytes = 0;
  for (const row of values) {
    const size = sizeOf(row);
    const current = batches.at(-1);
    if (current === undefined || current.length >= INSERT_BATCH_ROWS || bytes + size > INSERT_BATCH_BYTES) {
      batches.push([row]);
      bytes = size;
    } else {
      current.push(row);
      bytes += size;
    }
  }
  return batches;
}

/**
 * Multi-row INSERTs (FORGE-NOTES V24). `ON DUPLICATE KEY UPDATE` makes a retried batch overwrite
 * instead of failing, so uploads and run batches are safe to repeat.
 */
export async function insertMany(
  table: BulkTable,
  columns: readonly string[],
  updateColumns: readonly string[],
  values: readonly (readonly SqlValue[])[],
): Promise<void> {
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  const updates = updateColumns.map((c) => `${c} = VALUES(${c})`).join(', ');
  for (const batch of insertBatches(values)) {
    const query = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${batch.map(() => placeholder).join(', ')} ON DUPLICATE KEY UPDATE ${updates}`;
    await sql.prepare<UpdateQueryResponse>(query).bindParams(...batch.flat()).execute();
  }
}

export const DELETE_BATCH_ROWS = 5_000;

/** Deletes in batches so no single DELETE runs into the 10 s DML timeout (FORGE-NOTES V3f). */
export async function deleteInBatches(table: OwnedTable, where: string, params: readonly string[]): Promise<number> {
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
