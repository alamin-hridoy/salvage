import { sql, type UpdateQueryResponse } from '@forge/sql';
import { fromSqlDateTime, toSqlDateTime } from '../../core/time';

export type MappingSource = 'ui' | 'rovo';

export interface StoredMapping {
  json: string;
  hash: string;
  state: string;
  source: string | null;
}

export async function getMapping(jobId: string): Promise<StoredMapping | null> {
  const result = await sql
    .prepare<{ mapping_json: string | null; mapping_hash: string | null; mapping_state: string | null; mapping_source: string | null }>(
      'SELECT mapping_json, mapping_hash, mapping_state, mapping_source FROM jobs WHERE id = ?',
    )
    .bindParams(jobId)
    .execute();
  const row = result.rows[0];
  if (row === undefined || row.mapping_json === null || row.mapping_hash === null) return null;
  return { json: row.mapping_json, hash: row.mapping_hash, state: row.mapping_state ?? 'DRAFT', source: row.mapping_source };
}

/** Every save is a DRAFT (SPEC §2 item 4), so an edit after approval needs a new approval. */
export async function saveDraft(jobId: string, json: string, hash: string, source: MappingSource, at: Date): Promise<void> {
  await sql
    .prepare<UpdateQueryResponse>(
      "UPDATE jobs SET mapping_json = ?, mapping_hash = ?, mapping_state = 'DRAFT', mapping_source = ?, updated_at = ? WHERE id = ?",
    )
    .bindParams(json, hash, source, toSqlDateTime(at), jobId)
    .execute();
}

export interface MappingVersion {
  hash: string;
  json: string;
  approvedAt: Date;
}

/**
 * Keeps the approved mapping under its hash, so a run reads exactly what was approved even if the
 * draft changes meanwhile (ADR-010). The state only changes if the draft is still the one reviewed.
 */
export async function approve(jobId: string, version: { hash: string; json: string; approvedBy: string; at: Date }): Promise<void> {
  const at = toSqlDateTime(version.at);
  await sql
    .prepare<UpdateQueryResponse>(
      'INSERT INTO mapping_versions (job_id, mapping_hash, mapping_json, approved_by, approved_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE approved_by = VALUES(approved_by), approved_at = VALUES(approved_at)',
    )
    .bindParams(jobId, version.hash, version.json, version.approvedBy, at)
    .execute();
  await sql
    .prepare<UpdateQueryResponse>("UPDATE jobs SET mapping_state = 'APPROVED', updated_at = ? WHERE id = ? AND mapping_hash = ?")
    .bindParams(at, jobId, version.hash)
    .execute();
}

interface VersionRow {
  mapping_hash: string;
  mapping_json: string;
  approved_at: string;
}
const toVersion = (row: VersionRow | undefined): MappingVersion | null =>
  row === undefined ? null : { hash: row.mapping_hash, json: row.mapping_json, approvedAt: fromSqlDateTime(row.approved_at) };

export async function getMappingVersion(jobId: string, hash: string): Promise<MappingVersion | null> {
  const result = await sql
    .prepare<VersionRow>('SELECT mapping_hash, mapping_json, approved_at FROM mapping_versions WHERE job_id = ? AND mapping_hash = ?')
    .bindParams(jobId, hash)
    .execute();
  return toVersion(result.rows[0]);
}

export async function lastApproved(jobId: string): Promise<MappingVersion | null> {
  const result = await sql
    .prepare<VersionRow>(
      'SELECT mapping_hash, mapping_json, approved_at FROM mapping_versions WHERE job_id = ? ORDER BY approved_at DESC, mapping_hash LIMIT 1',
    )
    .bindParams(jobId)
    .execute();
  return toVersion(result.rows[0]);
}
