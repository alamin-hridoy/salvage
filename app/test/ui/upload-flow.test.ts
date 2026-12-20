/**
 * Local simulation of the M1 acceptance flow: the admin page's real upload code
 * (static/admin/src) talks to the real resolvers (src/resolvers) through a fake `invoke`.
 * Only the platform edges are replaced: Forge SQL by an in-memory store, Jira by a fixed admin,
 * and the queue by a no-op. It doesn't replace the live check on the demo site.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = 'acc-sim-1';

const store = vi.hoisted(() => {
  interface Job {
    id: string;
    name: string;
    status: string;
    fileName: string;
    fileSha256: string;
    header: string[];
    rowCount: number;
    profileJson: string | null;
    createdBy: string;
    createdAt: Date;
    updatedAt: Date;
  }
  const s = {
    jobs: new Map<string, Job>(),
    rows: new Map<string, string>(), // `${jobId}:${rowNo}` -> data_json
    lookups: new Map<string, string>(), // `${jobId}:${kind}:${from}` -> to
    audit: [] as { action: string; jobId: string | null; details: unknown }[],
    payloadBytes: [] as number[],
    failNext: 0,
    email: 'admin@example.com' as string | null,
    reset() {
      s.jobs.clear();
      s.rows.clear();
      s.lookups.clear();
      s.audit.length = 0;
      s.payloadBytes.length = 0;
      s.failNext = 0;
      s.email = 'admin@example.com';
    },
  };
  return s;
});

vi.mock('../../src/guard', () => ({ guard: () => Promise.resolve('ok') }));
vi.mock('../../src/adapters/store/run-repo', () => ({ hasActiveRun: () => Promise.resolve(false) }));
vi.mock('../../src/adapters/jira/users', () => ({ myEmail: () => Promise.resolve(store.email) }));
vi.mock('@forge/events', () => ({ Queue: class { push = () => Promise.resolve({ jobId: 'q' }); } }));
vi.mock('../../src/adapters/store/repos', () => {
  const prefix = (jobId: string) => `${jobId}:`;
  const count = (map: Map<string, string>, p: string) => [...map.keys()].filter((k) => k.startsWith(p)).length;
  const drop = (map: Map<string, string>, p: string) => {
    let n = 0;
    for (const k of [...map.keys()]) if (k.startsWith(p)) n += Number(map.delete(k));
    return n;
  };
  return {
    insertAudit: (e: { action: string; jobId: string | null; details: unknown }) => {
      store.audit.push({ action: e.action, jobId: e.jobId, details: e.details });
      return Promise.resolve();
    },
    countAudit: () => Promise.resolve(store.audit.length),
    insertJob: (j: { id: string; name: string; fileName: string; fileSha256: string; header: string[]; rowCount: number; createdBy: string; at: Date }) => {
      store.jobs.set(j.id, { ...j, status: 'NEW', profileJson: null, createdAt: j.at, updatedAt: j.at });
      return Promise.resolve();
    },
    getJob: (id: string) => Promise.resolve(store.jobs.get(id) ?? null),
    listJobs: () => Promise.resolve([...store.jobs.values()]),
    setProfile: (id: string, profileJson: string, at: Date) => {
      const job = store.jobs.get(id);
      if (job) Object.assign(job, { profileJson, status: 'PROFILED', updatedAt: at });
      return Promise.resolve();
    },
    insertRows: (jobId: string, start: number, rows: string[][]) => {
      rows.forEach((row, i) => store.rows.set(`${jobId}:${start + i}`, JSON.stringify(row)));
      return Promise.resolve();
    },
    countRows: (jobId: string) => Promise.resolve(count(store.rows, prefix(jobId))),
    clearLookup: (jobId: string, kind: string) => Promise.resolve(drop(store.lookups, `${jobId}:${kind}:`)),
    insertLookups: (jobId: string, kind: string, entries: { from: string; to: string }[]) => {
      for (const e of entries) store.lookups.set(`${jobId}:${kind}:${e.from}`, e.to);
      return Promise.resolve();
    },
    countLookups: (jobId: string) =>
      Promise.resolve({ issueIdMap: count(store.lookups, `${jobId}:issueIdMap:`), userMap: count(store.lookups, `${jobId}:userMap:`) }),
    deleteJobData: (jobId: string) => {
      const rows = drop(store.rows, prefix(jobId));
      const lookups = drop(store.lookups, prefix(jobId));
      store.jobs.delete(jobId);
      return Promise.resolve({ rows, lookups });
    },
  };
});
// The UI resolves @forge/bridge from its own node_modules, so the mock names that copy.
vi.mock('../../static/admin/node_modules/@forge/bridge', async () => {
  const { resolverHandlers } = await import('../../src/resolvers/handlers');
  return {
    invoke: async (key: string, payload?: Record<string, unknown>) => {
      store.payloadBytes.push(new TextEncoder().encode(JSON.stringify(payload ?? {})).length);
      if (store.failNext > 0) {
        store.failNext -= 1;
        throw new Error('network down');
      }
      const handler = resolverHandlers[key];
      if (handler === undefined) throw new Error(`no resolver ${key}`);
      // Forge serialises payloads as JSON on the way to the function.
      return handler({ payload: JSON.parse(JSON.stringify(payload ?? {})) as Record<string, unknown>, context: { accountId: ACCOUNT } });
    },
  };
});

import { profileColumns } from '../../src/core/csv/profile';
import { ApiError, deleteJob, getJob, listJobs } from '../../static/admin/src/api';
import { DEMO_JOB_NAME, loadDemoData } from '../../static/admin/src/demo/load-demo';
import { readCsvFile, type ParsedCsv } from '../../static/admin/src/imports/read-file';
import { UploadFailure, uploadImport, uploadLookupFile } from '../../static/admin/src/imports/upload';
import { parseCsv } from '../helpers/csv';

const fixturePath = (name: string) => new URL(`../../../fixtures/${name}`, import.meta.url);
const fixtureFile = (name: string) => new File([readFileSync(fixturePath(name))], name, { type: 'text/csv' });

async function read(file: File): Promise<ParsedCsv> {
  const result = await readCsvFile(file);
  if (!result.ok) throw new Error(`read failed: ${result.error.code}`);
  return result.csv;
}

let logs: string[];

beforeEach(() => {
  store.reset();
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
});

describe('M1 acceptance, simulated', () => {
  it('step 1: uploads the export and stores 35 rows with the expected profile', async () => {
    const csv = await read(fixtureFile('risk-register-export.csv'));
    expect(csv).toMatchObject({ delimiter: ',', header: ['issue_id', 'risk_level', 'owner', 'review_date', 'score', 'notes', 'parent_risk_id'] });
    expect(csv.rows).toHaveLength(35);
    expect(csv.sha256).toMatch(/^[0-9a-f]{64}$/);

    const progress: number[] = [];
    const job = await uploadImport(csv, 'Risk register', 'ui', (p) => progress.push(p.done));
    expect(progress.at(-1)).toBe(35);
    expect(job).toMatchObject({ status: 'PROFILED', rowCount: 35, lookups: { issueIdMap: 0, userMap: 0 } });
    expect(job.profile).toEqual(profileColumns(csv.header, csv.rows));
    const byName = Object.fromEntries((job.profile?.columns ?? []).map((c) => [c.name, c]));
    expect(byName.issue_id).toMatchObject({ type: 'dcIssueId', badCount: 0 });
    expect(byName.review_date).toMatchObject({ type: 'date', dateFormat: 'dd/MM/yyyy', badCount: 1 });
    expect(byName.score).toMatchObject({ type: 'decimal', badCount: 1 });
    expect(byName.owner).toMatchObject({ type: 'username-like' });

    // Every stored row equals the file row, in order.
    const fixtureRows = parseCsv(readFileSync(fixturePath('risk-register-export.csv'), 'utf8')).slice(1);
    for (let i = 0; i < 35; i += 1) expect(store.rows.get(`${job.id}:${i + 1}`)).toBe(JSON.stringify(fixtureRows[i]));
    expect(store.audit.map((a) => a.action)).toEqual(['JOB_CREATED']);
  });

  it('step 2: uploads both lookup maps (32 and 3 entries)', async () => {
    const job = await uploadImport(await read(fixtureFile('risk-register-export.csv')), 'Risk', 'ui', () => undefined);
    expect(await uploadLookupFile(job.id, 'issueIdMap', await read(fixtureFile('issue-id-map.csv')))).toBe(32);
    expect(await uploadLookupFile(job.id, 'userMap', await read(fixtureFile('user-map.csv')))).toBe(3);
    expect((await getJob(job.id)).lookups).toEqual({ issueIdMap: 32, userMap: 3 });
    expect(store.lookups.get(`${job.id}:issueIdMap:10040`)).toBe('ACME-999');
    expect(store.lookups.has(`${job.id}:issueIdMap:10031`)).toBe(false);
    expect(store.audit.map((a) => a.action)).toEqual(['JOB_CREATED', 'LOOKUP_UPLOADED', 'LOOKUP_UPLOADED']);

    // Uploading a map again replaces it instead of adding to it.
    expect(await uploadLookupFile(job.id, 'userMap', await read(fixtureFile('user-map.csv')))).toBe(3);
  });

  it('step 3: Load demo data gives the same result, with the admin email filled in', async () => {
    const job = await loadDemoData('admin@example.com', () => undefined);
    const detail = await getJob(job.id);
    expect(detail).toMatchObject({ name: DEMO_JOB_NAME, status: 'PROFILED', rowCount: 35, lookups: { issueIdMap: 32, userMap: 3 } });
    expect(store.lookups.get(`${job.id}:userMap:jdoe`)).toBe('admin@example.com');
    expect([...store.lookups.values()].some((v) => v.includes('{{'))).toBe(false);
    const manual = await uploadImport(await read(fixtureFile('risk-register-export.csv')), 'Risk', 'ui', () => undefined);
    expect(detail.profile).toEqual(manual.profile);
    expect(store.audit.find((a) => a.action === 'JOB_CREATED')?.details).toMatchObject({ source: 'demo' });
  });

  it('step 4: delete removes rows and maps and keeps exactly one audit line for it', async () => {
    const job = await loadDemoData('admin@example.com', () => undefined);
    const before = store.audit.length;
    await deleteJob(job.id);
    expect(store.audit.length).toBe(before + 1);
    expect(store.audit.at(-1)).toMatchObject({ action: 'JOB_DELETED', jobId: job.id, details: { rowCount: 35, lookupCount: 35 } });
    expect(store.rows.size).toBe(0);
    expect(store.lookups.size).toBe(0);
    expect(await listJobs()).toEqual([]);
    await expect(getJob(job.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('never logs cell values, emails or the account ID', async () => {
    await loadDemoData('admin@example.com', () => undefined);
    expect(logs.length).toBeGreaterThanOrEqual(5);
    const all = logs.join('\n');
    for (const secret of [ACCOUNT, 'admin@example.com', 'jdoe', 'ACME-1', 'Vendor contract review', 'Critical', '15/01/2025']) {
      expect(all).not.toContain(secret);
    }
  });
});

describe('limits and failures, simulated', () => {
  it('sends a 20,000-row file in several chunks, each under the 500 KB invoke limit', async () => {
    const lines = ['issue_id,notes', ...Array.from({ length: 20_000 }, (_, i) => `${10_000 + i},${'note '.repeat(10)}${i}`)];
    const csv = await read(new File([lines.join('\n')], 'big.csv'));
    const job = await uploadImport(csv, 'Big', 'ui', () => undefined);
    expect(job.rowCount).toBe(20_000);
    expect(store.rows.size).toBe(20_000);
    expect(store.payloadBytes.length).toBeGreaterThan(4);
    expect(Math.max(...store.payloadBytes)).toBeLessThan(500 * 1000);
    expect(job.profile?.columns[0]?.type).toBe('dcIssueId');
  });

  it('retries a chunk after a network failure', async () => {
    const csv = await read(fixtureFile('risk-register-export.csv'));
    const sends = vi.fn();
    // createJob succeeds, then the first appendRows attempt fails once.
    const original = store.payloadBytes.push.bind(store.payloadBytes);
    store.payloadBytes.push = (...n: number[]) => {
      sends();
      if (sends.mock.calls.length === 1) store.failNext = 0;
      if (sends.mock.calls.length === 2) store.failNext = 1;
      return original(...n);
    };
    const job = await uploadImport(csv, 'Risk', 'ui', () => undefined);
    expect(job.status).toBe('PROFILED');
    expect(store.rows.size).toBe(35);
  });

  it('refuses a lookup map with the wrong header, a non-UTF-8 file and a 21,000-row file', async () => {
    const job = await uploadImport(await read(fixtureFile('risk-register-export.csv')), 'Risk', 'ui', () => undefined);
    const wrong = uploadLookupFile(job.id, 'issueIdMap', await read(fixtureFile('user-map.csv')));
    await expect(wrong).rejects.toBeInstanceOf(UploadFailure);
    await expect(wrong).rejects.toMatchObject({ failure: { code: 'LOOKUP_INVALID', issues: [{ code: 'BAD_HEADER' }] } });

    const latin1 = new File([new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0xe9, 0x2c, 0x31, 0x0a])], 'latin1.csv');
    expect(await readCsvFile(latin1)).toEqual({ ok: false, error: { code: 'NOT_UTF8' } });

    const many = ['a', ...Array.from({ length: 21_000 }, (_, i) => String(i))].join('\n');
    expect(await readCsvFile(new File([many], 'many.csv'))).toEqual({ ok: false, error: { code: 'TOO_MANY_ROWS', count: 21_000, max: 20_000 } });
  });

  it('strips a byte-order mark and detects a semicolon delimiter', async () => {
    const csv = await read(new File(['﻿issue_id;owner\n10001;jdoe\n'], 'semi.csv'));
    expect(csv).toMatchObject({ delimiter: ';', header: ['issue_id', 'owner'], rows: [['10001', 'jdoe']] });
  });

  it('maps a server refusal to an ApiError the page can explain', async () => {
    await expect(getJob('3f1c2a8e-6b5d-4c1e-9a7f-2b3c4d5e6f70')).rejects.toBeInstanceOf(ApiError);
  });
});
