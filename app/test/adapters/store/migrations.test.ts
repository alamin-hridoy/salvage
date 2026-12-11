import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runner } = vi.hoisted(() => {
  const runner = { enqueue: vi.fn(), list: vi.fn(), run: vi.fn() };
  runner.enqueue.mockImplementation(() => runner);
  return { runner };
});

vi.mock('@forge/sql', () => ({ migrationRunner: runner }));

import { MIGRATIONS, resetSchemaCache, runMigrations, schemaReady } from '../../../src/adapters/store/migrations';

const versions = (names: string[]) => names.map((name, i) => ({ id: i + 1, name, migratedAt: new Date() }));

beforeEach(() => {
  resetSchemaCache();
  runner.enqueue.mockClear();
  runner.list.mockReset();
  runner.run.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('MIGRATIONS', () => {
  it('has unique, ordered vNNN_ names', () => {
    const names = MIGRATIONS.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(names);
    for (const name of names) expect(name).toMatch(/^v\d{3}_[a-z0-9_]+$/);
  });

  it.each(MIGRATIONS.map((m) => [m.name, m.ddl]))('%s is one idempotent CREATE statement', (_name, ddl) => {
    expect(ddl).not.toContain(';');
    expect(ddl).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS /);
    expect(ddl).not.toMatch(/\b(DROP|ALTER|TRUNCATE|DELETE)\b/i);
  });

  it('creates the audit table from 03-DATA-MODEL', () => {
    const audit = MIGRATIONS.find((m) => m.name === 'v001_create_audit');
    for (const column of ['id VARCHAR(36) PRIMARY KEY', 'at DATETIME NOT NULL', 'actor VARCHAR(128) NOT NULL', 'action VARCHAR(48) NOT NULL', 'job_id VARCHAR(36) NULL', 'run_id VARCHAR(36) NULL', 'details_json TEXT NULL']) {
      expect(audit?.ddl).toContain(column);
    }
  });

  it.each([
    ['v002_create_jobs', ['id VARCHAR(36) PRIMARY KEY', 'status VARCHAR(32) NOT NULL', 'file_sha256 CHAR(64) NOT NULL', 'header_json TEXT NOT NULL', 'row_count INT NOT NULL', 'profile_json MEDIUMTEXT NULL', 'mapping_json MEDIUMTEXT NULL', 'mapping_state VARCHAR(16) NULL', 'created_by VARCHAR(128) NOT NULL', 'updated_at DATETIME NOT NULL']],
    ['v003_create_source_rows', ['job_id VARCHAR(36) NOT NULL', 'row_no INT NOT NULL', 'data_json TEXT NOT NULL', 'PRIMARY KEY (job_id, row_no)']],
    ['v004_create_lookups', ['kind VARCHAR(16) NOT NULL', 'from_value VARCHAR(255) NOT NULL', 'to_value VARCHAR(255) NOT NULL', 'PRIMARY KEY (job_id, kind, from_value)']],
  ])('creates %s as in 03-DATA-MODEL', (name, columns) => {
    const ddl = MIGRATIONS.find((m) => m.name === name)?.ddl;
    for (const column of columns) expect(ddl).toContain(column);
  });
});

describe('schemaReady', () => {
  it('is true when every migration is applied, and caches that', async () => {
    runner.list.mockResolvedValue(versions(MIGRATIONS.map((m) => m.name)));
    expect(await schemaReady()).toBe(true);
    expect(await schemaReady()).toBe(true);
    expect(runner.list).toHaveBeenCalledTimes(1);
  });

  it('is false while a migration is missing, and asks again next time', async () => {
    runner.list.mockResolvedValue([]);
    expect(await schemaReady()).toBe(false);
    expect(await schemaReady()).toBe(false);
    expect(runner.list).toHaveBeenCalledTimes(2);
  });

  it('is false when the check itself fails', async () => {
    runner.list.mockRejectedValue(Object.assign(new Error('x'), { code: 'SQL_EXECUTION_ERROR' }));
    expect(await schemaReady()).toBe(false);
  });
});

describe('runMigrations', () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: (ms: number) => { t += ms; return Promise.resolve(); } };
  };

  it('enqueues each migration once, in order, and runs them', async () => {
    runner.run.mockResolvedValue(['v001_create_audit']);
    await expect(runMigrations()).resolves.toEqual(['v001_create_audit']);
    await runMigrations();
    expect(runner.enqueue.mock.calls).toEqual(MIGRATIONS.map((m) => [m.name, m.ddl]));
  });

  it('retries a failed run within the budget', async () => {
    runner.run.mockRejectedValueOnce(new Error('rate limited')).mockResolvedValue([]);
    const c = clock();
    await expect(runMigrations({ budgetMs: 60_000, pauseMs: 2_000, ...c })).resolves.toEqual([]);
    expect(runner.run).toHaveBeenCalledTimes(2);
  });

  it('gives up after the budget and rethrows, so the queue retries the event', async () => {
    const failure = new Error('still failing');
    runner.run.mockRejectedValue(failure);
    const c = clock();
    await expect(runMigrations({ budgetMs: 10_000, pauseMs: 2_000, ...c })).rejects.toBe(failure);
    expect(runner.run).toHaveBeenCalledTimes(5);
  });
});
