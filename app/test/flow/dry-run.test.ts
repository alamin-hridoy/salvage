/**
 * Upload → map → approve → dry run, through the real resolvers, the real SQL (on SQLite) and the real
 * runner. Only Jira's answers, the queue and the admin check are fakes. The demo site still has to
 * confirm the Forge side.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Hold {
  forge: unknown;
  jira: unknown;
  events: { body: Record<string, unknown>; concurrency?: unknown }[];
}
const hold = vi.hoisted((): Hold => ({ forge: null, jira: null, events: [] }));

vi.mock('../../src/guard', () => ({ guard: () => Promise.resolve('ok') }));
vi.mock('@forge/events', () => ({
  InvocationErrorCode: { FUNCTION_UPSTREAM_RATE_LIMITED: 'FUNCTION_UPSTREAM_RATE_LIMITED' },
  InvocationError: class {
    constructor(readonly options: unknown) {}
  },
  Queue: class {
    push = (event: { body: Record<string, unknown> }) => {
      hold.events.push(event);
      return Promise.resolve({ jobId: 'q' });
    };
  },
}));
vi.mock('@forge/sql', async () => {
  const forge: { sql?: unknown } = {};
  hold.forge = forge;
  return { sql: { prepare: (q: string) => (forge.sql as { prepare: (q: string) => unknown }).prepare(q) }, migrationRunner: await Promise.resolve({}) };
});
vi.mock('@forge/api', async () => {
  const { FakeJira, fakeRoute } = await import('../helpers/fake-jira');
  const jira = new FakeJira();
  hold.jira = jira;
  const as = (actor: 'user' | 'app') => () => ({ requestJira: (path: string, init?: { method?: string; body?: string }) => jira.request(actor, path, init) });
  return { default: { asUser: as('user'), asApp: as('app') }, route: fakeRoute };
});

import { appClient } from '../../src/adapters/jira/client';
import { readRows, writeCells } from '../../src/adapters/store/run-repo';
import { profileColumns } from '../../src/core/csv/profile';
import type { Mapping } from '../../src/core/mapping/schema';
import { resolverHandlers } from '../../src/resolvers/handlers';
import { handler as consumer } from '../../src/runner/consumer';
import { BATCH_ROWS, processRun, TIME_BUDGET_MS } from '../../src/runner/run';
import type { JobDetail, RunCellsData, RunReport, RunSummary } from '../../src/shared/resolver-types';
import { readFixture } from '../helpers/csv';
import { ADMIN, DEMO_MAPPING, demoLookups, PROPERTY_KEY } from '../helpers/demo-site';
import type { FakeJira } from '../helpers/fake-jira';
import { SqliteForge } from '../helpers/sqlite-forge';

const db = new SqliteForge();
const jira = () => hold.jira as FakeJira;
const ACCOUNT = 'acc-secret-123';
const SHA = 'a'.repeat(64);
const source = readFixture('risk-register-export.csv');
let logs: string[] = [];

async function raw(key: string, payload: Record<string, unknown> = {}) {
  const handler = resolverHandlers[key];
  if (handler === undefined) throw new Error(`no resolver ${key}`);
  return handler({ payload: JSON.parse(JSON.stringify(payload)) as Record<string, unknown>, context: { accountId: ACCOUNT } });
}
async function call<T>(key: string, payload: Record<string, unknown> = {}): Promise<T> {
  const result = await raw(key, payload);
  if (!result.ok || !result.schemaReady) throw new Error(`${key}: ${JSON.stringify(result)}`);
  return result.data as T;
}
/** Delivers queued events, as Forge would, until none are left. */
async function drain(retryCount = 0): Promise<unknown[]> {
  const results: unknown[] = [];
  for (let event = hold.events.shift(); event !== undefined; event = hold.events.shift()) {
    results.push(
      await consumer({ body: event.body, queueName: 'salvage-runs', jobId: 'q', eventId: 'e', retryContext: { retryCount, retryReason: '', retryData: {} } }),
    );
  }
  return results;
}

async function upload(rows = source.rows): Promise<string> {
  const { jobId } = await call<{ jobId: string }>('createJob', { name: 'Risk', fileName: 'r.csv', fileSha256: SHA, fileBytes: 10, header: source.header, rowCount: rows.length, source: 'ui' });
  await call('appendRows', { jobId, startRowNo: 1, rows });
  await call<JobDetail>('finishUpload', { jobId, profile: profileColumns(source.header, rows) });
  for (const [kind, map] of Object.entries(demoLookups())) {
    await call('uploadLookup', { jobId, kind, chunkIndex: 0, final: true, fileSha256: SHA, totalEntries: map.size, entries: [...map] });
  }
  return jobId;
}
async function approve(jobId: string, mapping: Mapping = DEMO_MAPPING): Promise<string> {
  const saved = await call<{ saved: boolean; hash: string }>('saveDraftMapping', { jobId, mapping });
  expect(saved.saved).toBe(true);
  await call('approveMapping', { jobId, hash: saved.hash });
  return saved.hash;
}
const start = (jobId: string) => call<{ runId: string }>('startRun', { jobId, kind: 'DRY_RUN' });

beforeEach(() => {
  db.reset();
  (hold.forge as { sql: unknown }).sql = db.sql;
  jira().reset();
  hold.events.length = 0;
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => void logs.push(line));
});

describe('mapping', () => {
  it('suggests, saves as DRAFT, approves, and goes back to DRAFT on an edit', async () => {
    const jobId = await upload();
    const suggestion = await call<{ locator: Mapping['locator']; targets: Mapping['targets'] }>('suggestMapping', { jobId });
    expect(suggestion.targets).toHaveLength(5);
    expect(await call('getMapping', { jobId })).toEqual({ mapping: null, hash: null, state: null, source: null, approved: null });

    const hash = await approve(jobId);
    expect(await call('getMapping', { jobId })).toMatchObject({ mapping: DEMO_MAPPING, hash, state: 'APPROVED', source: 'ui', approved: { hash } });

    await call('saveDraftMapping', { jobId, mapping: { ...DEMO_MAPPING, emptyCell: 'clear' } });
    expect(await call('getMapping', { jobId })).toMatchObject({ state: 'DRAFT', mapping: { emptyCell: 'clear' }, approved: { hash, mapping: { emptyCell: 'skip' } } });
    expect((await call<{ mappingState: string }[]>('listJobs'))[0]?.mappingState).toBe('DRAFT');
    expect(await raw('startRun', { jobId, kind: 'DRY_RUN' })).toEqual({ ok: false, error: 'NOT_APPROVED' });
  });

  it('returns problems instead of saving an invalid mapping', async () => {
    const jobId = await upload();
    const broken = { ...DEMO_MAPPING, targets: [{ column: 'nope', target: { kind: 'field', fieldId: 'status' }, transform: { type: 'text' } }] };
    expect(await call('saveDraftMapping', { jobId, mapping: broken })).toEqual({
      saved: false,
      issues: [{ target: 0, code: 'UNKNOWN_COLUMN' }, { target: 0, code: 'UNSUPPORTED_FIELD' }],
    });
    expect(await call('saveDraftMapping', { jobId, mapping: 'x' })).toMatchObject({ saved: false, issues: [{ code: 'SCHEMA' }] });
    expect(await call('getMapping', { jobId })).toMatchObject({ mapping: null });
  });

  it('refuses to approve a mapping other than the one on screen', async () => {
    const jobId = await upload();
    await call('saveDraftMapping', { jobId, mapping: DEMO_MAPPING });
    expect(await raw('approveMapping', { jobId, hash: 'b'.repeat(64) })).toEqual({ ok: false, error: 'STALE_MAPPING' });
  });

  it('lists the options of a select field', async () => {
    const { options } = await call<{ options: { value: string }[] }>('getFieldOptions', { fieldId: 'customfield_10050' });
    expect(options.map((o) => o.value)).toEqual(['Low', 'Medium', 'High', 'Severe']);
  });

  it('says so when Jira refuses', async () => {
    jira().failures.push({ status: 403 });
    expect(await raw('listFields')).toEqual({ ok: false, error: 'JIRA_UNAVAILABLE', detail: { received: 403 } });
  });
});

describe('dry run', () => {
  const expected = JSON.parse(readFileSync(new URL('../../../fixtures/expected-dry-run.json', import.meta.url), 'utf8')) as Record<string, unknown>;

  it('gives exactly the expected result for the fixture and writes nothing to Jira', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    expect(hold.events).toEqual([{ body: { kind: 'run', runId }, concurrency: { key: 'salvage-run', limit: 1 } }]);
    await drain();

    const report = await call<RunReport>('getRunReport', { runId });
    expect(report.run).toMatchObject({
      status: 'DONE',
      jobName: 'Risk',
      cursorRow: 35,
      counts: { cells: expected.cells, byStatus: expected.byStatus, problemsByCode: expected.problemsByCode, issuesWithChanges: expected.issuesWithChanges },
    });
    expect(report.targets.map((t) => t.label)).toEqual(['Risk level', 'Risk owner', 'Review date', 'Risk score', 'Mitigation notes', `${PROPERTY_KEY}.parentRisk`, `${PROPERTY_KEY}.migratedFrom`]);
    expect(report.problems[0]).toMatchObject({ code: 'NOT_IN_ID_MAP', count: 8, hint: expect.stringContaining('issue ID map') as unknown });
    expect(report.problems[0]?.examples).toHaveLength(3);

    const actual: string[][] = [];
    let after: RunCellsData['next'] = { afterRow: 0, afterTarget: -1 };
    while (after !== null) {
      const page: RunCellsData = await call<RunCellsData>('getRunCells', { runId, status: null, code: null, limit: 100, ...after });
      actual.push(...page.cells.map((c) => [String(c.rowNo), String(c.targetIdx), c.issueKey ?? '', c.status, c.code ?? '']));
      after = page.next;
    }
    expect(actual).toEqual(readFixture('expected-cells.csv').rows.map(([r, t, , key, status, code]) => [r, t, key, status, code]));

    expect(jira().writes()).toEqual([]);
    // Field contexts need an admin; the background job has no user (ADR-010).
    expect(new Set(jira().calls.filter((c) => c.path.includes('/context')).map((c) => c.actor))).toEqual(new Set(['user']));
    expect(new Set(jira().calls.filter((c) => /bulkfetch|user\/search/.test(c.path)).map((c) => c.actor))).toEqual(new Set(['app']));
  });

  it('filters cells by status and code', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    await drain();
    const page = await call<RunCellsData>('getRunCells', { runId, status: 'ERROR', code: 'UNKNOWN_USER', afterRow: 0, afterTarget: -1, limit: 50 });
    expect(page.cells.map((c) => c.rowNo)).toEqual([7, 8]);
    expect(page.next).toBeNull();
  });

  it('gives the same result when events repeat and finds duplicates across batches', async () => {
    // 3 × 35 rows with the same content: every later copy is a duplicate in another part of the file.
    const filler = Array.from({ length: BATCH_ROWS }, () => ['10031', '', '', '', '', '', '']);
    const jobId = await upload([...source.rows, ...filler, ...source.rows]);
    await approve(jobId);
    const { runId } = await start(jobId);
    const event = hold.events[0];
    if (event !== undefined) hold.events.push(event);
    await drain();
    const { run } = await call<RunReport>('getRunReport', { runId });
    // Rows 16 and 17 disagree, so all four copies conflict. Each other pending cell has one duplicate.
    expect(run.counts?.byStatus).toMatchObject({ OK: 183, CONFLICT: 4 });
    expect(db.all("SELECT COUNT(*) AS n FROM audit WHERE action = 'RUN_FINISHED'")).toEqual([{ n: 1 }]);
  });

  it('continues from the stored position after an interruption', async () => {
    const filler = Array.from({ length: BATCH_ROWS }, () => ['10031', '', '', '', '', '', '']);
    const jobId = await upload([...filler, ...source.rows]);
    await approve(jobId);
    const { runId } = await start(jobId);
    const event = hold.events[0];
    jira().failures.push({ status: 500, match: /bulkfetch/ });
    await expect(drain()).rejects.toThrow('500');
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'RUNNING', cursorRow: BATCH_ROWS });
    if (event !== undefined) hold.events.push(event);
    await drain(1);
    expect((await call<RunSummary>('getRun', { runId })).counts?.byStatus).toMatchObject({ OK: 183, NOOP: 13, SKIP: 26, CONFLICT: 2 });
  });

  it('is RUNNING as soon as it starts, before the first batch is done', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'QUEUED', cursorRow: 0 });
    jira().failures.push({ status: 500, match: /bulkfetch/ });
    await expect(drain()).rejects.toThrow('500');
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'RUNNING', cursorRow: 0 });
  });

  it('hands over to a new event when its time is up', async () => {
    const filler = Array.from({ length: BATCH_ROWS }, () => ['10031', '', '', '', '', '', '']);
    const jobId = await upload([...filler, ...source.rows]);
    await approve(jobId);
    const { runId } = await start(jobId);
    hold.events.length = 0;
    let clock = 0;
    await processRun(runId, () => (clock += TIME_BUDGET_MS + 1));
    expect(hold.events).toHaveLength(1);
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'RUNNING', cursorRow: BATCH_ROWS });
    await drain();
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'DONE' });
  });

  it('asks the queue to wait when Jira is rate limiting, and marks the run FAILED after the last retry', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    const event = hold.events[0];
    jira().failures.push({ status: 429, retryAfter: '600', match: /bulkfetch/ });
    const [result] = await drain();
    expect(result).toMatchObject({ options: { retryAfter: expect.any(Number) as unknown, retryReason: 'FUNCTION_UPSTREAM_RATE_LIMITED' } });
    expect((result as { options: { retryAfter: number } }).options.retryAfter).toBeGreaterThanOrEqual(600);

    jira().failures.push({ status: 403, match: /bulkfetch/ });
    if (event !== undefined) hold.events.push(event);
    await drain(3);
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'FAILED', errorCode: 'JIRA_403' });
  });

  it('allows one run per import at a time, and can be cancelled', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    expect(await raw('startRun', { jobId, kind: 'DRY_RUN' })).toEqual({ ok: false, error: 'RUN_ACTIVE' });
    expect(await call<RunSummary>('cancelRun', { runId })).toMatchObject({ status: 'CANCELLED' });
    await drain();
    expect(await call<RunSummary>('getRun', { runId })).toMatchObject({ status: 'CANCELLED', cursorRow: 0 });
    await start(jobId);
    expect(await call<RunSummary[]>('listRuns')).toHaveLength(2);
  });

  it('uses the approved mapping even if the draft changes meanwhile', async () => {
    const jobId = await upload();
    const hash = await approve(jobId);
    const { runId } = await start(jobId);
    await call('saveDraftMapping', { jobId, mapping: { ...DEMO_MAPPING, targets: DEMO_MAPPING.targets.slice(0, 1) } });
    await drain();
    expect((await call<RunSummary>('getRun', { runId })).counts?.cells).toBe(245);
    expect(db.all('SELECT mapping_hash FROM runs')).toEqual([{ mapping_hash: hash }]);
  });

  it('refuses to start when a lookup map is gone, and refuses apply for now', async () => {
    const jobId = await upload();
    await approve(jobId);
    db.all('DELETE FROM lookups');
    expect(await raw('startRun', { jobId, kind: 'DRY_RUN' })).toEqual({ ok: false, error: 'MAPPING_INVALID' });
    expect(await raw('startRun', { jobId, kind: 'APPLY' })).toEqual({ ok: false, error: 'INVALID_INPUT' });
  });

  it('deletes everything with the import and keeps the audit', async () => {
    const jobId = await upload();
    await approve(jobId);
    await start(jobId);
    await drain();
    await call('deleteJob', { jobId });
    for (const table of ['jobs', 'source_rows', 'lookups', 'mapping_versions', 'runs', 'cells']) {
      expect(db.all(`SELECT COUNT(*) AS n FROM ${table}`)).toEqual([{ n: 0 }]);
    }
    expect(db.all('SELECT action FROM audit ORDER BY rowid').map((r) => r.action)).toEqual([
      'JOB_CREATED', 'LOOKUP_UPLOADED', 'LOOKUP_UPLOADED', 'MAPPING_SAVED', 'MAPPING_APPROVED', 'RUN_STARTED', 'RUN_FINISHED', 'JOB_DELETED',
    ]);
  });

  it('logs and audits no cell values, emails or account IDs', async () => {
    const jobId = await upload();
    await approve(jobId);
    await start(jobId);
    await drain();
    const written = [...logs, ...db.all('SELECT details_json FROM audit').map((r) => String(r.details_json))].join('\n');
    for (const secret of ['Severe', 'Ransomware', 'jdoe', ADMIN.email, ADMIN.accountId, ACCOUNT]) expect(written).not.toContain(secret);
  });
});

describe('batch reads', () => {
  it('ends a batch before the response gets too big, but always makes progress', async () => {
    const wide = 'x'.repeat(50_000);
    const jobId = await upload(Array.from({ length: 60 }, () => [wide, '', '', '', '', '', '']));
    const first = await readRows(jobId, 0, 500);
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(60);
    expect((await readRows(jobId, first.length, 500))[0]?.rowNo).toBe(first.length + 1);
    expect(await readRows(jobId, 60, 500)).toEqual([]);
  });

  it('overwrites a repeated cell', async () => {
    const cell = { rowNo: 1, targetIdx: 0, issueId: '1', issueKey: 'A-1', status: 'OK' as const, code: null, detail: null, before: undefined, after: 1, beforeText: '', afterText: '1', afterKey: '1' };
    await writeCells('r', [cell]);
    await writeCells('r', [{ ...cell, status: 'NOOP', code: 'ALREADY_EQUAL' }]);
    expect(db.all('SELECT status, before_json, after_json FROM cells')).toEqual([{ status: 'NOOP', before_json: null, after_json: '1' }]);
    expect(appClient).toBeDefined();
  });
});
