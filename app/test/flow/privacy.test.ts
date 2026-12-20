/** The weekly account check, on the real tables and the real runner (ADR-014). */
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT, approve, call, db, drain, hold, jira, logs, start, upload } from '../helpers/flow';
import type { RunReport } from '../../src/shared/resolver-types';
import { ADMIN, FIELD } from '../helpers/demo-site';

const TABLES = ['audit', 'jobs', 'mapping_versions', 'runs', 'cells', 'lookups', 'source_rows'];
const stored = () => JSON.stringify(TABLES.map((t) => db.all(`SELECT * FROM ${t}`)));
const answer = (...updates: { accountId: string; status: string }[]) => {
  const report = vi.fn<typeof hold.report>(() => Promise.resolve(updates));
  hold.report = report;
  return report;
};
/** The helper in `@forge/api` rejects with the response itself. */
const refuse = (status: number, body: string | null, headers = {}) => {
  hold.report = vi.fn<typeof hold.report>().mockRejectedValue(new Response(body, { status, headers }));
};
const check = (retryCount = 0) => {
  hold.events.push({ body: { kind: 'privacy' } });
  return drain(retryCount);
};
async function write(jobId: string, kind: 'APPLY' | 'ROLLBACK', parentRunId: string): Promise<string> {
  const { runId } = await call<{ runId: string }>('startRun', { jobId, kind, parentRunId, confirmed: true });
  await drain();
  return runId;
}
/** An import that was applied to an issue that had another owner before. */
async function applied() {
  jira().edit('ACME-4', { [FIELD.riskOwner]: { accountId: 'acc-former', displayName: 'Former Owner' } });
  const jobId = await upload();
  await approve(jobId);
  const { runId: dryRunId } = await start(jobId);
  await drain();
  const applyId = await write(jobId, 'APPLY', dryRunId);
  jira().calls = [];
  return { jobId, applyId };
}
const ownerOf = (key: string) => jira().issues.get(key)?.fields[FIELD.riskOwner];
const counts = async (runId: string) => (await call<RunReport>('getRunReport', { runId })).run.counts;

describe('weekly account check', () => {
  it('reports everyone Salvage stores, once, and changes nothing while the accounts are fine', async () => {
    await applied();
    const before = stored();
    const report = answer();
    await check();
    expect(report).toHaveBeenCalledTimes(1);
    const accounts = report.mock.calls[0]?.[0] ?? [];
    expect(accounts.map((a) => a.accountId).sort()).toEqual(['acc-former', ADMIN.accountId, ACCOUNT].sort());
    for (const { updatedAt } of accounts) expect(updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
    expect(stored()).toBe(before);
  });

  it('asks nothing while nobody is stored', async () => {
    const report = answer();
    await check();
    expect(report).not.toHaveBeenCalled();
  });

  it('erases a closed account everywhere, with its names in the file and its email', async () => {
    const { applyId, jobId } = await applied();
    const names = db.all("SELECT from_value FROM lookups WHERE kind = 'userMap' AND to_value = 'admin@example.com'").map((r) => String(r.from_value));
    const rows = db.all('SELECT data_json FROM source_rows ORDER BY row_no').map((r) => JSON.parse(String(r.data_json)) as string[]);
    const header = JSON.parse(String(db.all('SELECT header_json FROM jobs')[0]?.header_json)) as string[];
    const owner = header.indexOf('owner');
    const used = new Set(rows.map((r) => (r[owner] ?? '').trim().toLowerCase()).filter((n) => names.includes(n)));
    expect(used.size).toBeGreaterThan(0);

    answer({ accountId: ADMIN.accountId, status: 'closed' }, { accountId: ACCOUNT, status: 'closed' });
    await check();

    const left = stored();
    for (const trace of [ADMIN.accountId, ADMIN.displayName, ACCOUNT]) expect(left).not.toContain(trace);
    expect(db.all("SELECT from_value FROM lookups WHERE kind = 'userMap'").filter((r) => used.has(String(r.from_value)))).toEqual([]);
    const now = db.all('SELECT data_json FROM source_rows ORDER BY row_no').map((r) => JSON.parse(String(r.data_json)) as string[]);
    expect(now).toEqual(rows.map((r) => r.map((cell, i) => (i === owner && used.has(cell.trim().toLowerCase()) ? '' : cell))));
    const profile = JSON.parse(String(db.all('SELECT profile_json FROM jobs')[0]?.profile_json)) as { columns: { samples: string[]; top: { value: string }[] }[] };
    const kept = [...(profile.columns[owner]?.samples ?? []), ...(profile.columns[owner]?.top.map((t) => t.value) ?? [])];
    expect(kept.filter((v) => used.has(v.toLowerCase()))).toEqual([]);

    expect(db.all("SELECT actor, details_json FROM audit WHERE action = 'ACCOUNTS_ERASED'")).toEqual([{ actor: 'salvage', details_json: '{"accounts":2}' }]);
    expect(jira().writes()).toEqual([]);
    expect(logs.join('\n')).not.toMatch(/acc-|Admin|admin@/);

    // Salvage can't prove any more that it wrote these owners, so a rollback leaves them.
    const owners = Number(db.all(`SELECT COUNT(*) AS n FROM cells WHERE run_id = '${applyId}' AND after_text = 'Closed account'`)[0]?.n);
    const rollbackId = await write(jobId, 'ROLLBACK', applyId);
    expect(await counts(rollbackId)).toMatchObject({ byStatus: { ROLLED_BACK: 183 - owners, DRIFT: owners } });
  });

  it('never empties a field whose former owner was erased', async () => {
    const { applyId, jobId } = await applied();
    expect(ownerOf('ACME-4')).toMatchObject({ accountId: ADMIN.accountId });
    answer({ accountId: 'acc-former', status: 'closed' });
    await check();
    expect(stored()).not.toMatch(/acc-former|Former Owner/);
    const rollbackId = await write(jobId, 'ROLLBACK', applyId);
    expect(await counts(rollbackId)).toMatchObject({ byStatus: { ROLLED_BACK: 182, FAILED: 1 }, problemsByCode: { ACCOUNT_CLOSED: 1 } });
    expect(ownerOf('ACME-4')).toMatchObject({ accountId: ADMIN.accountId });
  });

  it('reads the name again when an account changed', async () => {
    await applied();
    answer({ accountId: ADMIN.accountId, status: 'updated' }, { accountId: ACCOUNT, status: 'updated' });
    await check();
    expect(stored()).not.toContain(ADMIN.displayName);
    expect(stored()).toContain(`Name of ${ADMIN.accountId}`);
    expect(stored()).toContain('Former Owner');
    // People who only appear by ID have no stored name to refresh.
    expect(jira().calls.map((c) => [c.actor, c.query])).toEqual([['app', `?accountId=${ADMIN.accountId}&maxResults=100`]]);
  });

  it('waits when Atlassian is busy, retries other failures, and gives up until next week', async () => {
    await applied();
    refuse(429, null, { 'Retry-After': '120' });
    expect(await check()).toMatchObject([{ options: { retryAfter: 120 } }]);
    refuse(400, '{"errorMessage":"acc-admin"}');
    await expect(check()).rejects.toThrow('REPORT_HTTP_400');
    expect(await check(3)).toEqual([undefined]);
    expect(logs.join('\n')).not.toContain('acc-');
  });
});
