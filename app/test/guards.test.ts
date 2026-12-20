import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks, repoMocks, runRepoMocks, mappingRepoMocks, jiraMocks } = vi.hoisted(() => {
  const repoMocks = {
    insertAudit: vi.fn(),
    countAudit: vi.fn(),
    listAudit: vi.fn(),
    insertJob: vi.fn(),
    getJob: vi.fn(),
    listJobs: vi.fn(),
    setProfile: vi.fn(),
    insertRows: vi.fn(),
    countRows: vi.fn(),
    clearLookup: vi.fn(),
    insertLookups: vi.fn(),
    countLookups: vi.fn(),
    deleteJobData: vi.fn(),
  };
  const fns = (...names: string[]) => Object.fromEntries(names.map((name) => [name, vi.fn()]));
  const runRepoMocks = fns(
    'insertRun', 'getRun', 'getRunFields', 'listRuns', 'hasActiveRun', 'finishRun', 'advanceRun', 'readRows', 'readLookups',
    'writeCells', 'duplicateGroups', 'markGroup', 'countCells', 'countIssues', 'listCells',
  );
  const mappingRepoMocks = fns('getMapping', 'saveDraft', 'approve', 'getMappingVersion', 'lastApproved');
  const jiraMocks = fns('listFields', 'readSnapshots');
  const mocks = {
    assertAdmin: vi.fn(),
    schemaReady: vi.fn(),
    myEmail: vi.fn(),
    displayNames: vi.fn(),
    push: vi.fn(),
    ...repoMocks,
    ...runRepoMocks,
    ...mappingRepoMocks,
    ...jiraMocks,
  };
  return { mocks, repoMocks, runRepoMocks, mappingRepoMocks, jiraMocks };
});

vi.mock('../src/adapters/jira/permissions', () => ({ assertAdmin: mocks.assertAdmin }));
vi.mock('../src/adapters/store/migrations', () => ({ schemaReady: mocks.schemaReady }));
vi.mock('../src/adapters/store/repos', () => repoMocks);
vi.mock('../src/adapters/store/run-repo', () => runRepoMocks);
vi.mock('../src/adapters/store/mapping-repo', () => mappingRepoMocks);
vi.mock('../src/adapters/jira/fields', () => jiraMocks);
vi.mock('../src/adapters/jira/users', () => ({ myEmail: mocks.myEmail, displayNames: mocks.displayNames }));
vi.mock('@forge/events', () => ({
  Queue: class {
    push = mocks.push;
  },
}));

import { resolverHandlers } from '../src/resolvers/handlers';
import { actionHandlers, ADMIN_ONLY_REPLY, NOT_READY_REPLY } from '../src/rovo/actions';

const everyEdge = { ...repoMocks, ...runRepoMocks, ...mappingRepoMocks, ...jiraMocks };
const ACCOUNT_ID = 'acc-secret-123';

interface Entry {
  name: string;
  call: () => Promise<unknown>;
  forbidden: unknown;
  notReady: unknown;
}

const entries: Entry[] = [
  ...Object.entries(resolverHandlers).map(([key, fn]) => ({
    name: `resolver ${key}`,
    call: () => fn({ payload: {}, context: { accountId: ACCOUNT_ID } }),
    forbidden: { ok: false, error: 'FORBIDDEN' },
    notReady: { ok: true, schemaReady: false },
  })),
  ...Object.entries(actionHandlers).map(([key, fn]) => ({
    name: `action ${key}`,
    call: () => fn({}, { principal: { accountId: ACCOUNT_ID } }),
    forbidden: ADMIN_ONLY_REPLY,
    notReady: NOT_READY_REPLY,
  })),
];

const logSpy = () => vi.spyOn(console, 'log').mockImplementation(() => undefined);

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.push.mockResolvedValue({ jobId: 'queue-job-1' });
  logSpy();
});

describe('guard table: every resolver and action', () => {
  // An exact list: adding a resolver or an action means adding it here, on purpose.
  it('covers exactly the known entry points', () => {
    expect(entries.map((e) => e.name).sort()).toEqual(
      [
        'resolver hello',
        'resolver ping',
        'resolver createJob',
        'resolver appendRows',
        'resolver finishUpload',
        'resolver uploadLookup',
        'resolver listJobs',
        'resolver getJob',
        'resolver deleteJob',
        'resolver adminEmail',
        'resolver listFields',
        'resolver getFieldOptions',
        'resolver suggestMapping',
        'resolver getMapping',
        'resolver saveDraftMapping',
        'resolver approveMapping',
        'resolver startRun',
        'resolver listRuns',
        'resolver getRun',
        'resolver getRunReport',
        'resolver getRunCells',
        'resolver cancelRun',
        'resolver listAudit',
        'action list-imports',
        'action get-import-profile',
        'action list-jira-fields',
        'action get-field-options',
        'action save-draft-mapping',
        'action run-dry-run',
        'action get-dry-run-report',
        'action generate-export-sql',
      ].sort(),
    );
  });

  describe.each(entries)('$name', (entry) => {
    it('refuses a non-admin before touching storage or the queue', async () => {
      mocks.assertAdmin.mockRejectedValue(Object.assign(new Error('no'), { code: 'FORBIDDEN' }));
      expect(await entry.call()).toEqual(entry.forbidden);
      expect(mocks.schemaReady).not.toHaveBeenCalled();
      for (const edge of Object.values(everyEdge)) expect(edge).not.toHaveBeenCalled();
      expect(mocks.myEmail).not.toHaveBeenCalled();
      expect(mocks.displayNames).not.toHaveBeenCalled();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('checks admin first, then the schema', async () => {
      mocks.assertAdmin.mockResolvedValue(undefined);
      mocks.schemaReady.mockResolvedValue(false);
      await entry.call();
      const adminOrder = mocks.assertAdmin.mock.invocationCallOrder[0] ?? Infinity;
      const schemaOrder = mocks.schemaReady.mock.invocationCallOrder[0] ?? -Infinity;
      expect(adminOrder).toBeLessThan(schemaOrder);
    });

    it('returns schemaReady:false and queues one serialised migration while the schema is pending', async () => {
      mocks.assertAdmin.mockResolvedValue(undefined);
      mocks.schemaReady.mockResolvedValue(false);
      expect(await entry.call()).toEqual(entry.notReady);
      expect(mocks.push).toHaveBeenCalledTimes(1);
      expect(mocks.push).toHaveBeenCalledWith({ body: { kind: 'migrate' }, concurrency: { key: 'salvage-migrate', limit: 1 } });
      for (const edge of Object.values(everyEdge)) expect(edge).not.toHaveBeenCalled();
    });

    it('still answers schemaReady:false if queueing the migration fails', async () => {
      mocks.assertAdmin.mockResolvedValue(undefined);
      mocks.schemaReady.mockResolvedValue(false);
      mocks.push.mockRejectedValue(new Error('queue down'));
      expect(await entry.call()).toEqual(entry.notReady);
    });
  });
});

describe('happy paths (admin, schema ready)', () => {
  beforeEach(() => {
    mocks.assertAdmin.mockResolvedValue(undefined);
    mocks.schemaReady.mockResolvedValue(true);
  });

  it('hello says hello', async () => {
    expect(await resolverHandlers.hello?.({ payload: {}, context: {} })).toEqual({
      ok: true,
      schemaReady: true,
      data: { message: 'Hello from Salvage.' },
    });
  });

  it('ping writes one audit row, counts rows and queues a ping event', async () => {
    mocks.countAudit.mockResolvedValue(3);
    const result = await resolverHandlers.ping?.({ payload: {}, context: { accountId: ACCOUNT_ID } });
    expect(mocks.insertAudit).toHaveBeenCalledTimes(1);
    const entry = mocks.insertAudit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(entry).toMatchObject({ actor: ACCOUNT_ID, action: 'PING', jobId: null, details: { source: 'ui' } });
    const runId = entry.runId as string;
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.push).toHaveBeenCalledWith({ body: { kind: 'ping', runId } });
    expect(result).toEqual({ ok: true, schemaReady: true, data: { auditRows: 3, runId } });
  });

  it('ping reports INTERNAL when SQL fails', async () => {
    mocks.insertAudit.mockRejectedValue(Object.assign(new Error('boom'), { code: 'SQL_EXECUTION_ERROR' }));
    expect(await resolverHandlers.ping?.({ payload: {}, context: {} })).toEqual({ ok: false, error: 'INTERNAL' });
  });

  it('list-imports says so when there are no imports', async () => {
    mocks.listJobs.mockResolvedValue([]);
    runRepoMocks.listRuns?.mockResolvedValue([]);
    const reply = await actionHandlers['list-imports']?.({}, { principal: { accountId: ACCOUNT_ID } });
    expect(JSON.parse(reply ?? '')).toMatchObject({ imports: [], note: expect.stringContaining('No imports yet') as unknown });
  });

  it('never logs the account ID', async () => {
    const spy = logSpy();
    mocks.countAudit.mockResolvedValue(1);
    await resolverHandlers.ping?.({ payload: {}, context: { accountId: ACCOUNT_ID } });
    await actionHandlers['list-imports']?.({}, { principal: { accountId: ACCOUNT_ID } });
    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(ACCOUNT_ID);
  });
});
