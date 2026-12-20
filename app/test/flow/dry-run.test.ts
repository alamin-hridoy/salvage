/** Upload → map → approve → dry run, end to end (see test/helpers/flow.ts). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCOUNT, approve, call, db, drain, hold, jira, logs, raw, source, start, upload } from '../helpers/flow';
import { appClient } from '../../src/adapters/jira/client';
import { readRows, writeCells } from '../../src/adapters/store/run-repo';
import type { Mapping } from '../../src/core/mapping/schema';
import { BATCH_ROWS } from '../../src/runner/dry-run';
import { processRun, TIME_BUDGET_MS } from '../../src/runner/run';
import type { RunCellsData, RunReport, RunSummary } from '../../src/shared/resolver-types';
import { readFixture } from '../helpers/csv';
import { ADMIN, DEMO_MAPPING, FIELD, PROPERTY_KEY } from '../helpers/demo-site';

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
  it('gives the totals README.md promises for the five suggested fields', async () => {
    const jobId = await upload();
    await approve(jobId, { ...DEMO_MAPPING, targets: DEMO_MAPPING.targets.slice(0, 5) });
    const dry = await start(jobId);
    await drain();
    const totals = async (runId: string) => (await call<RunReport>('getRunReport', { runId })).run.counts?.byStatus;
    expect(await totals(dry.runId)).toEqual({ OK: 145, NOOP: 11, SKIP: 1, ERROR: 16, CONFLICT: 2 });

    const apply = await call<{ runId: string }>('startRun', { jobId, kind: 'APPLY', parentRunId: dry.runId, confirmed: true });
    await drain();
    jira().edit('ACME-3', { [FIELD.riskScore]: 42 });
    const rollback = await call<{ runId: string }>('startRun', { jobId, kind: 'ROLLBACK', parentRunId: apply.runId, confirmed: true });
    await drain();
    expect(await totals(rollback.runId)).toEqual({ ROLLED_BACK: 144, DRIFT: 1 });
  });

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

  it('refuses to start when a lookup map is gone', async () => {
    const jobId = await upload();
    await approve(jobId);
    db.all('DELETE FROM lookups');
    expect(await raw('startRun', { jobId, kind: 'DRY_RUN' })).toEqual({ ok: false, error: 'MAPPING_INVALID' });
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
