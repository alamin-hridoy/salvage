import { sql } from '@forge/sql';
import { toSqlDateTime } from '../../core/time';

export type AuditAction = 'PING';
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
export async function countAudit(): Promise<number> {
  const result = await sql.prepare<{ n: number | string }>('SELECT COUNT(*) AS n FROM audit').execute();
  const n = Number(result.rows[0]?.n ?? 0);
  return Number.isFinite(n) ? n : 0;
}
