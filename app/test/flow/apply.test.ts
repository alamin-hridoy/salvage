/** Dry run → apply → rollback, end to end (see test/helpers/flow.ts). */
import { describe, expect, it } from 'vitest';
import { ACCOUNT, approve, call, db, drain, hold, jira, logs, raw, start, upload } from '../helpers/flow';
import type { Json } from '../../src/core/json';
import { BATCH_ISSUES } from '../../src/runner/write-run';
import type { AuditData, RunCellsData, RunReport, RunSummary } from '../../src/shared/resolver-types';
import { ADMIN, DEMO_MAPPING, demoIssues, FIELD, PROPERTY_KEY } from '../helpers/demo-site';

const begin = (jobId: string, kind: 'APPLY' | 'ROLLBACK', parentRunId: string) => raw('startRun', { jobId, kind, parentRunId, confirmed: true });
async function write(jobId: string, kind: 'APPLY' | 'ROLLBACK', parentRunId: string): Promise<string> {
  const { runId } = await call<{ runId: string }>('startRun', { jobId, kind, parentRunId, confirmed: true });
  return runId;
}
const getRun = (runId: string) => call<RunSummary>('getRun', { runId });
async function dryRun(): Promise<{ jobId: string; dryRunId: string }> {
  const jobId = await upload();
  await approve(jobId);
  const { runId } = await start(jobId);
  await drain();
  jira().calls = [];
  return { jobId, dryRunId: runId };
}
/** What people see in Jira, without the difference between an empty field and one never set. */
const state = (issues = jira().issues) =>
  Object.fromEntries([...issues].map(([key, i]) => [key, { fields: Object.fromEntries(Object.entries(i.fields).filter(([, v]) => v !== null)), properties: i.properties }]));
const field = (key: string, id: string): Json | undefined => jira().issues.get(key)?.fields[id];
const edits = () => jira().writes().filter((c) => !c.path.includes('/properties/'));

describe('apply', () => {
  it('writes exactly the 183 planned changes, as the app, without emails', async () => {
    const { jobId, dryRunId } = await dryRun();
    const runId = await write(jobId, 'APPLY', dryRunId);
    expect(jira().writes()).toEqual([]);
    await drain();

    const { run, problems } = await call<RunReport>('getRunReport', { runId });
    expect(run).toMatchObject({ kind: 'APPLY', parentRunId: dryRunId, status: 'DONE', counts: { cells: 183, byStatus: { APPLIED: 183 }, problemsByCode: {} } });
    expect(problems).toEqual([]);
    expect(field('ACME-4', FIELD.riskLevel)).toMatchObject({ value: 'Severe' });
    expect((field('ACME-16', FIELD.notes) as { content: unknown[] }).content).toHaveLength(2);
    expect(jira().issues.get('ACME-2')?.properties[PROPERTY_KEY]).toEqual({ parentRisk: 'ACME-1', migratedFrom: 'Risk Register DC 4.2' });

    expect(new Set(jira().writes().map((c) => c.actor))).toEqual(new Set(['app']));
    expect(new Set(edits().map((c) => c.query))).toEqual(new Set(['?notifyUsers=false']));
    // One edit per issue, and one request per property.
    const paths = jira().writes().map((c) => c.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('leaves a new dry run with nothing to do', async () => {
    const { jobId, dryRunId } = await dryRun();
    await write(jobId, 'APPLY', dryRunId);
    await drain();
    const { runId } = await start(jobId);
    await drain();
    expect((await getRun(runId)).counts?.byStatus).toEqual({ NOOP: 196, SKIP: 26, ERROR: 21, CONFLICT: 2 });
    expect(await begin(jobId, 'APPLY', runId)).toEqual({ ok: false, error: 'NOTHING_TO_WRITE' });
  });

  it('skips a value that changed after the dry run', async () => {
    const { jobId, dryRunId } = await dryRun();
    jira().edit('ACME-3', { [FIELD.riskScore]: 99 });
    const runId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    expect((await getRun(runId)).counts).toMatchObject({ byStatus: { APPLIED: 182, DRIFT: 1 }, problemsByCode: { CHANGED_AFTER_DRY_RUN: 1 } });
    expect(field('ACME-3', FIELD.riskScore)).toBe(99);
  });

  it('recognises its own change after losing the answer, and writes nothing twice', async () => {
    const { jobId, dryRunId } = await dryRun();
    const runId = await write(jobId, 'APPLY', dryRunId);
    const event = hold.events[0];
    jira().failures.push({ status: 500, method: 'PUT', match: /issue\/50004$/, afterwards: true });
    await expect(drain()).rejects.toThrow('500');
    const stopped = await getRun(runId);
    expect(stopped).toMatchObject({ status: 'RUNNING', cursorRow: 0 });
    expect(stopped.counts?.byStatus.OK).toBeGreaterThan(0);
    const before = edits().length;
    if (event !== undefined) hold.events.push(event);
    await drain(1);
    expect((await getRun(runId)).counts?.byStatus).toEqual({ APPLIED: 183 });
    const paths = edits().map((c) => c.path);
    expect(paths.length).toBeGreaterThan(before);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('fails only the field Jira names, and hides emails in the reason', async () => {
    const { jobId, dryRunId } = await dryRun();
    jira().failures.push({ status: 400, method: 'PUT', match: /issue\/50004$/, body: { errorMessages: [], errors: { [FIELD.riskLevel]: 'Not allowed for someone@corp.example' } } });
    const runId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    expect((await getRun(runId)).counts?.byStatus).toEqual({ APPLIED: 182, FAILED: 1 });
    const { cells } = await call<RunCellsData>('getRunCells', { runId, status: 'FAILED', code: null, afterRow: 0, afterTarget: -1, limit: 10 });
    expect(cells).toMatchObject([{ issueKey: 'ACME-4', code: 'JIRA_REJECTED', detail: 'HTTP 400: Not allowed for [email]' }]);
    expect(field('ACME-4', FIELD.riskLevel)).toBeUndefined();
    expect(field('ACME-4', FIELD.riskScore)).toBeDefined();
  });

  it('marks every field when Jira refuses the issue, and goes on with the others', async () => {
    const { jobId, dryRunId } = await dryRun();
    jira().failures.push({ status: 403, method: 'PUT', match: /issue\/50004$/ }, { status: 403, method: 'PUT', match: /issue\/50005\/properties/ });
    const runId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    const report = await call<RunReport>('getRunReport', { runId });
    expect(report.run).toMatchObject({ status: 'DONE' });
    expect(report.problems).toMatchObject([{ status: 'FAILED', code: 'JIRA_REJECTED', hint: expect.stringContaining('permission') as unknown }]);
    expect(report.problems[0]?.examples.every((e) => ['ACME-4', 'ACME-5'].includes(e.issueKey ?? ''))).toBe(true);
    expect(report.problems[0]?.examples[0]?.detail).toBe('HTTP 403');
  });

  it('notifies watchers and says so when it may not edit quietly', async () => {
    const { jobId, dryRunId } = await dryRun();
    jira().quiet = false;
    await write(jobId, 'APPLY', dryRunId);
    await drain();
    expect(new Set(edits().map((c) => c.query))).toEqual(new Set(['']));
    // Once per project: ACME and OPS.
    expect(db.all("SELECT COUNT(*) AS n FROM audit WHERE action = 'RUN_WARNING'")).toEqual([{ n: new Set([...jira().issues.values()].map((i) => i.projectId)).size }]);
  });

  it('refuses without the confirmation, or from a run that no longer fits', async () => {
    const { jobId, dryRunId } = await dryRun();
    for (const confirmed of [undefined, false, 'true']) {
      expect(await raw('startRun', { jobId, kind: 'APPLY', parentRunId: dryRunId, confirmed })).toEqual({ ok: false, error: 'INVALID_INPUT' });
    }
    expect(await begin(jobId, 'ROLLBACK', dryRunId)).toEqual({ ok: false, error: 'RUN_NOT_USABLE' });
    expect(await begin(jobId, 'APPLY', '0b9f3c5e-8a4e-4c1b-9f5e-2d7a6c3b1e40')).toEqual({ ok: false, error: 'RUN_NOT_USABLE' });
    const other = await upload();
    expect(await begin(other, 'APPLY', dryRunId)).toEqual({ ok: false, error: 'RUN_NOT_USABLE' });

    const changed = { ...DEMO_MAPPING, emptyCell: 'clear' as const };
    await call('saveDraftMapping', { jobId, mapping: changed });
    expect(await begin(jobId, 'APPLY', dryRunId)).toEqual({ ok: false, error: 'RUN_OUTDATED' });
    await approve(jobId, changed);
    expect(await begin(jobId, 'APPLY', dryRunId)).toEqual({ ok: false, error: 'RUN_OUTDATED' });
    expect(jira().writes()).toEqual([]);
  });

  it('refuses an unfinished dry run, a second run, and deleting the import meanwhile', async () => {
    const jobId = await upload();
    await approve(jobId);
    const { runId } = await start(jobId);
    expect(await begin(jobId, 'APPLY', runId)).toEqual({ ok: false, error: 'RUN_ACTIVE' });
    expect(await raw('deleteJob', { jobId })).toEqual({ ok: false, error: 'RUN_ACTIVE' });
    await call('cancelRun', { runId });
    await drain();
    expect(await begin(jobId, 'APPLY', runId)).toEqual({ ok: false, error: 'RUN_NOT_USABLE' });
  });
});

describe('rollback', () => {
  it('restores everything except what people changed since', async () => {
    const { jobId, dryRunId } = await dryRun();
    const applyId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    jira().edit('ACME-3', { [FIELD.riskScore]: 42 });
    const runId = await write(jobId, 'ROLLBACK', applyId);
    await drain();
    expect((await getRun(runId)).counts).toMatchObject({ cells: 183, byStatus: { ROLLED_BACK: 182, DRIFT: 1 }, problemsByCode: { CHANGED_AFTER_APPLY: 1 } });
    const expected = demoIssues();
    const third = expected.get('ACME-3');
    if (third !== undefined) expected.set('ACME-3', { ...third, fields: { ...third.fields, [FIELD.riskScore]: 42 } });
    const now = state();
    // A restored option or user comes back with Jira's extra details, so compare what matters.
    expect(now['ACME-1']?.fields[FIELD.riskLevel]).toMatchObject({ id: '1', value: 'Low' });
    expect(now).toEqual(state(expected));
  });

  it('keeps the other parts of a property', async () => {
    const { jobId, dryRunId } = await dryRun();
    const second = jira().issues.get('ACME-2');
    if (second !== undefined) jira().issues.set('ACME-2', { ...second, properties: { [PROPERTY_KEY]: { theirs: 1 } } });
    const applyId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    expect(jira().issues.get('ACME-2')?.properties[PROPERTY_KEY]).toEqual({ theirs: 1, parentRisk: 'ACME-1', migratedFrom: 'Risk Register DC 4.2' });
    await write(jobId, 'ROLLBACK', applyId);
    await drain();
    expect(jira().issues.get('ACME-2')?.properties[PROPERTY_KEY]).toEqual({ theirs: 1 });
  });

  it('undoes an apply that was cancelled halfway, and has nothing left to do the second time', async () => {
    const { jobId, dryRunId } = await dryRun();
    const applyId = await write(jobId, 'APPLY', dryRunId);
    jira().onWrite = async () => {
      jira().onWrite = null;
      await call('cancelRun', { runId: applyId });
    };
    await drain();
    const cancelled = await getRun(applyId);
    expect(cancelled).toMatchObject({ status: 'CANCELLED' });
    expect(cancelled.counts?.issuesWithChanges).toBe(BATCH_ISSUES);
    expect(cancelled.counts?.byStatus.APPLIED).toBeLessThan(183);

    const first = await write(jobId, 'ROLLBACK', applyId);
    await drain();
    expect((await getRun(first)).counts?.byStatus).toEqual({ ROLLED_BACK: cancelled.counts?.byStatus.APPLIED });
    expect(state()).toEqual(state(demoIssues()));

    const again = await write(jobId, 'ROLLBACK', applyId);
    await drain();
    expect((await getRun(again)).counts?.byStatus).toEqual({ NOOP: cancelled.counts?.byStatus.APPLIED });
    expect(await begin(jobId, 'ROLLBACK', first)).toEqual({ ok: false, error: 'RUN_NOT_USABLE' });
  });

  it('covers changes a failed apply never confirmed', async () => {
    const { jobId, dryRunId } = await dryRun();
    const applyId = await write(jobId, 'APPLY', dryRunId);
    jira().failures.push({ status: 500, method: 'PUT', match: /issue\/50004$/, afterwards: true });
    await drain(3);
    expect(await getRun(applyId)).toMatchObject({ status: 'FAILED', errorCode: 'JIRA_500' });
    expect(field('ACME-4', FIELD.riskLevel)).toMatchObject({ value: 'Severe' });
    await write(jobId, 'ROLLBACK', applyId);
    await drain();
    expect(state()).toEqual(state(demoIssues()));
  });
});

describe('deleting an import', () => {
  const left = () => db.all('SELECT COUNT(*) AS n FROM cells')[0]?.n;

  it('leaves nothing behind when a cancelled run is still writing a batch', async () => {
    const { jobId, dryRunId } = await dryRun();
    const applyId = await write(jobId, 'APPLY', dryRunId);
    jira().onWrite = async () => {
      jira().onWrite = null;
      await call('cancelRun', { runId: applyId });
      await call('deleteJob', { jobId });
    };
    await drain();
    expect(jira().writes().length).toBeGreaterThan(0);
    expect(left()).toBe(0);
  });

  it('also when that batch fails, whether Forge tries again or not', async () => {
    for (const retryCount of [0, 3]) {
      const { jobId, dryRunId } = await dryRun();
      const applyId = await write(jobId, 'APPLY', dryRunId);
      const event = hold.events[0];
      jira().failures.push({ status: 500, method: 'PUT', match: /issue\/50004$/, afterwards: true });
      jira().onWrite = async () => {
        jira().onWrite = null;
        await call('cancelRun', { runId: applyId });
        await call('deleteJob', { jobId });
      };
      const failure = await drain(retryCount).catch((error: unknown) => error);
      if (retryCount === 0) {
        expect(failure).toMatchObject({ message: 'JIRA_500' });
        if (event !== undefined) hold.events.push(event);
        await drain(1);
      }
      expect(left()).toBe(0);
      jira().reset();
    }
  });
});

describe('audit', () => {
  it('lists every step with names, page by page, and no cell values', async () => {
    const { jobId, dryRunId } = await dryRun();
    const applyId = await write(jobId, 'APPLY', dryRunId);
    await drain();
    await write(jobId, 'ROLLBACK', applyId);
    await drain();
    const lines: AuditData['lines'] = [];
    let after: AuditData['next'] = null;
    do {
      const page: AuditData = await call<AuditData>('listAudit', { after, limit: 3 });
      lines.push(...page.lines);
      after = page.next;
    } while (after !== null);
    expect(lines).toHaveLength(11);
    expect(new Set(lines.map((l) => l.id)).size).toBe(11);
    const finished = lines.find((l) => l.action === 'RUN_FINISHED' && l.details.kind === 'APPLY');
    expect(finished).toMatchObject({ actorId: 'salvage', actorName: null, jobName: 'Risk', details: { APPLIED: 183, status: 'DONE' } });
    const started = lines.find((l) => l.action === 'RUN_STARTED' && l.details.kind === 'APPLY');
    expect(started).toMatchObject({ actorName: `Name of ${ACCOUNT}`, details: { parentRunId: dryRunId } });

    const written = [...logs, ...db.all('SELECT details_json FROM audit').map((r) => String(r.details_json))].join('\n');
    for (const secret of ['Severe', 'Ransomware', 'jdoe', ADMIN.email, ADMIN.accountId, ACCOUNT]) expect(written).not.toContain(secret);
  });

  it('still works when Jira gives no names', async () => {
    await upload();
    jira().failures.push({ status: 403, match: /user\/bulk/ });
    expect((await call<AuditData>('listAudit', { after: null, limit: 10 })).lines[0]).toMatchObject({ actorId: ACCOUNT, actorName: null });
  });
});
