/**
 * The whole app on a laptop: real resolvers, real SQL (on SQLite) and the real runner. Only Jira's
 * answers, the queue and the admin check are fakes. The demo site still has to confirm the Forge side.
 * Import this before anything from src/, so the mocks are in place.
 */
import { beforeEach, expect, vi } from 'vitest';

interface Hold {
  forge: unknown;
  jira: unknown;
  events: { body: Record<string, unknown>; concurrency?: unknown }[];
  /** Atlassian's answer to an account report. */
  report: (accounts: { accountId: string; updatedAt: string }[]) => Promise<unknown>;
}
const hold = vi.hoisted((): Hold => ({ forge: null, jira: null, events: [], report: () => Promise.resolve([]) }));

export { hold };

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
  return { sql: { prepare: (q: string) => (forge.sql as { prepare: (q: string) => unknown }).prepare(q) }, migrationRunner: await Promise.resolve({ list: async () => (await import('../../src/adapters/store/migrations')).MIGRATIONS }) };
});
vi.mock('@forge/api', async () => {
  const { FakeJira, fakeRoute } = await import('./fake-jira');
  const jira = new FakeJira();
  hold.jira = jira;
  const as = (actor: 'user' | 'app') => () => ({ requestJira: (path: string, init?: { method?: string; body?: string }) => jira.request(actor, path, init) });
  return { default: { asUser: as('user'), asApp: as('app') }, route: fakeRoute, privacy: { reportPersonalData: (accounts: Parameters<Hold['report']>[0]) => hold.report(accounts) } };
});

import { profileColumns } from '../../src/core/csv/profile';
import type { Mapping } from '../../src/core/mapping/schema';
import { resolverHandlers } from '../../src/resolvers/handlers';
import { handler as consumer } from '../../src/runner/consumer';
import type { JobDetail } from '../../src/shared/resolver-types';
import { readFixture } from './csv';
import { DEMO_MAPPING, demoLookups } from './demo-site';
import type { FakeJira } from './fake-jira';
import { SqliteForge } from './sqlite-forge';

export const db = new SqliteForge();
export const jira = () => hold.jira as FakeJira;
export const ACCOUNT = 'acc-secret-123';
export const SHA = 'a'.repeat(64);
export const source = readFixture('risk-register-export.csv');
export const logs: string[] = [];

export async function raw(key: string, payload: Record<string, unknown> = {}) {
  const handler = resolverHandlers[key];
  if (handler === undefined) throw new Error(`no resolver ${key}`);
  return handler({ payload: JSON.parse(JSON.stringify(payload)) as Record<string, unknown>, context: { accountId: ACCOUNT } });
}
export async function call<T>(key: string, payload: Record<string, unknown> = {}): Promise<T> {
  const result = await raw(key, payload);
  if (!result.ok || !result.schemaReady) throw new Error(`${key}: ${JSON.stringify(result)}`);
  return result.data as T;
}
/** Delivers queued events, as Forge would, until none are left. */
export async function drain(retryCount = 0): Promise<unknown[]> {
  const results: unknown[] = [];
  for (let event = hold.events.shift(); event !== undefined; event = hold.events.shift()) {
    results.push(
      await consumer({ body: event.body, queueName: 'salvage-runs', jobId: 'q', eventId: 'e', retryContext: { retryCount, retryReason: '', retryData: {} } }),
    );
  }
  return results;
}

export async function upload(rows = source.rows): Promise<string> {
  const { jobId } = await call<{ jobId: string }>('createJob', { name: 'Risk', fileName: 'r.csv', fileSha256: SHA, fileBytes: 10, header: source.header, rowCount: rows.length, source: 'ui' });
  await call('appendRows', { jobId, startRowNo: 1, rows });
  await call<JobDetail>('finishUpload', { jobId, profile: profileColumns(source.header, rows) });
  for (const [kind, map] of Object.entries(demoLookups())) {
    await call('uploadLookup', { jobId, kind, chunkIndex: 0, final: true, fileSha256: SHA, totalEntries: map.size, entries: [...map] });
  }
  return jobId;
}
export async function approve(jobId: string, mapping: Mapping = DEMO_MAPPING): Promise<string> {
  const saved = await call<{ saved: boolean; hash: string }>('saveDraftMapping', { jobId, mapping });
  expect(saved.saved).toBe(true);
  await call('approveMapping', { jobId, hash: saved.hash });
  return saved.hash;
}
export const start = (jobId: string) => call<{ runId: string }>('startRun', { jobId, kind: 'DRY_RUN' });

beforeEach(() => {
  db.reset();
  (hold.forge as { sql: unknown }).sql = db.sql;
  jira().reset();
  hold.events.length = 0;
  hold.report = () => Promise.resolve([]);
  logs.length = 0;
  vi.spyOn(console, 'log').mockImplementation((line: string) => void logs.push(line));
});
