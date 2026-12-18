import { migrationRunner } from '@forge/sql';
import { errorCode } from '../../core/errors';
import { log } from '../../core/log';

export interface Migration {
  readonly name: string;
  readonly ddl: string;
}

/**
 * Forge SQL schema, applied in order (ADR-007). Rules: one statement each (query policy),
 * idempotent (`IF NOT EXISTS`), additive only, never edit or reorder a released entry.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    name: 'v001_create_audit',
    ddl: `CREATE TABLE IF NOT EXISTS audit (
  id VARCHAR(36) PRIMARY KEY,
  at DATETIME NOT NULL,
  actor VARCHAR(128) NOT NULL,
  action VARCHAR(48) NOT NULL,
  job_id VARCHAR(36) NULL,
  run_id VARCHAR(36) NULL,
  details_json TEXT NULL
)`,
  },
  {
    name: 'v002_create_jobs',
    ddl: `CREATE TABLE IF NOT EXISTS jobs (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  status VARCHAR(32) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  header_json TEXT NOT NULL,
  row_count INT NOT NULL,
  profile_json MEDIUMTEXT NULL,
  mapping_json MEDIUMTEXT NULL,
  mapping_hash CHAR(64) NULL,
  mapping_state VARCHAR(16) NULL,
  mapping_source VARCHAR(16) NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
)`,
  },
  {
    name: 'v003_create_source_rows',
    ddl: `CREATE TABLE IF NOT EXISTS source_rows (
  job_id VARCHAR(36) NOT NULL,
  row_no INT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (job_id, row_no)
)`,
  },
  {
    name: 'v004_create_lookups',
    ddl: `CREATE TABLE IF NOT EXISTS lookups (
  job_id VARCHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  from_value VARCHAR(255) NOT NULL,
  to_value VARCHAR(255) NOT NULL,
  PRIMARY KEY (job_id, kind, from_value)
)`,
  },
  {
    name: 'v005_create_mapping_versions',
    ddl: `CREATE TABLE IF NOT EXISTS mapping_versions (
  job_id VARCHAR(36) NOT NULL,
  mapping_hash CHAR(64) NOT NULL,
  mapping_json MEDIUMTEXT NOT NULL,
  approved_by VARCHAR(128) NOT NULL,
  approved_at DATETIME NOT NULL,
  PRIMARY KEY (job_id, mapping_hash)
)`,
  },
  {
    name: 'v006_create_runs',
    ddl: `CREATE TABLE IF NOT EXISTS runs (
  id VARCHAR(36) PRIMARY KEY,
  job_id VARCHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  parent_run_id VARCHAR(36) NULL,
  status VARCHAR(16) NOT NULL,
  mapping_hash CHAR(64) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  fields_json MEDIUMTEXT NOT NULL,
  row_count INT NOT NULL,
  cursor_row INT NOT NULL DEFAULT 0,
  counts_json TEXT NULL,
  error_code VARCHAR(64) NULL,
  started_by VARCHAR(128) NOT NULL,
  started_at DATETIME NOT NULL,
  finished_at DATETIME NULL,
  INDEX idx_runs_job (job_id, started_at)
)`,
  },
  {
    name: 'v007_create_cells',
    ddl: `CREATE TABLE IF NOT EXISTS cells (
  run_id VARCHAR(36) NOT NULL,
  row_no INT NOT NULL,
  target_idx INT NOT NULL,
  issue_id VARCHAR(32) NULL,
  issue_key VARCHAR(255) NULL,
  status VARCHAR(16) NOT NULL,
  code VARCHAR(48) NULL,
  detail VARCHAR(300) NULL,
  before_json MEDIUMTEXT NULL,
  after_json MEDIUMTEXT NULL,
  before_text VARCHAR(255) NULL,
  after_text VARCHAR(255) NULL,
  after_hash CHAR(64) NULL,
  PRIMARY KEY (run_id, row_no, target_idx),
  INDEX idx_cells_status (run_id, status, code),
  INDEX idx_cells_issue (run_id, issue_id, target_idx)
)`,
  },
];

let enqueued = false;
function runner(): typeof migrationRunner {
  if (!enqueued) {
    for (const m of MIGRATIONS) migrationRunner.enqueue(m.name, m.ddl);
    enqueued = true;
  }
  return migrationRunner;
}

export interface RunOptions {
  budgetMs?: number;
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Applies pending migrations. Only the queue consumer calls this (one `run()` invocation per app).
 * Retries for up to 60 s (DDL rate limit: 25/min per install), then rethrows so that async
 * events retry the event within its retention window.
 */
export async function runMigrations(options: RunOptions = {}): Promise<string[]> {
  const { budgetMs = 60_000, pauseMs = 2_000, sleep = defaultSleep, now = Date.now } = options;
  const deadline = now() + budgetMs;
  let attempt = 0;
  let lastError: unknown;
  do {
    attempt += 1;
    try {
      const applied = await runner().run();
      log('migrations_applied', { applied: applied.length, attempt });
      return applied;
    } catch (error) {
      lastError = error;
      log('migrations_retry', { attempt, code: errorCode(error) });
      await sleep(pauseMs);
    }
  } while (now() < deadline);
  throw lastError;
}

let ready = false;

/**
 * True when every migration in MIGRATIONS has been applied on this install. A positive answer is
 * cached for the life of the function instance; a negative one never is.
 */
export async function schemaReady(): Promise<boolean> {
  if (ready) return true;
  try {
    const applied = new Set((await migrationRunner.list()).map((v) => v.name));
    const missing = MIGRATIONS.filter((m) => !applied.has(m.name)).length;
    if (missing === 0) {
      ready = true;
      return true;
    }
    log('schema_not_ready', { missing });
    return false;
  } catch (error) {
    log('schema_check_failed', { code: errorCode(error) });
    return false;
  }
}

/** Test hook: forget the cached schema state. */
export function resetSchemaCache(): void {
  ready = false;
  enqueued = false;
}
