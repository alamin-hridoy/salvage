import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({
  insertAudit: vi.fn(),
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
}));
const users = vi.hoisted(() => ({ myEmail: vi.fn() }));
const runRepo = vi.hoisted(() => ({ hasActiveRun: vi.fn(() => Promise.resolve(false)) }));

vi.mock('../../src/guard', () => ({ guard: () => Promise.resolve('ok') }));
vi.mock('../../src/adapters/store/repos', () => repo);
vi.mock('../../src/adapters/store/run-repo', () => runRepo);
vi.mock('../../src/adapters/jira/users', () => users);

import { profileColumns } from '../../src/core/csv/profile';
import { jobResolvers } from '../../src/resolvers/jobs';
import { readFixture } from '../helpers/csv';

const JOB = '3f1c2a8e-6b5d-4c1e-9a7f-2b3c4d5e6f70';
const SHA = 'b'.repeat(64);
const ACCOUNT = 'acc-secret-123';
const { header, rows } = readFixture('risk-register-export.csv');

const call = (name: string, payload: unknown) => {
  const fn = jobResolvers[name];
  if (fn === undefined) throw new Error(`no resolver ${name}`);
  return fn({ payload, context: { accountId: ACCOUNT } });
};

const jobRecord = (patch: Record<string, unknown> = {}) => ({
  id: JOB,
  name: 'Risk',
  status: 'NEW',
  fileName: 'risk.csv',
  fileSha256: SHA,
  header,
  rowCount: 35,
  profileJson: null,
  createdBy: ACCOUNT,
  createdAt: new Date('2026-12-11T08:00:00Z'),
  updatedAt: new Date('2026-12-11T08:00:00Z'),
  ...patch,
});

let logs: string[];

beforeEach(() => {
  for (const m of [...Object.values(repo), ...Object.values(users)]) m.mockReset();
  repo.countLookups.mockResolvedValue({ issueIdMap: 0, userMap: 0 });
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
});

describe('createJob', () => {
  const valid = { name: 'Risk', fileName: 'risk.csv', fileSha256: SHA, fileBytes: 2048, header, rowCount: 35, source: 'ui' };

  it('creates a NEW job and audits counts and the hash only', async () => {
    const result = await call('createJob', valid);
    expect(result).toMatchObject({ ok: true, data: { jobId: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown } });
    expect(repo.insertJob).toHaveBeenCalledWith(expect.objectContaining({ header, rowCount: 35, createdBy: ACCOUNT }));
    expect(repo.insertAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'JOB_CREATED',
        actor: ACCOUNT,
        details: { rowCount: 35, columnCount: 7, fileBytes: 2048, fileSha256: SHA, source: 'ui' },
      }),
    );
  });

  it('rejects a duplicate column name with the header issues', async () => {
    expect(await call('createJob', { ...valid, header: ['a', 'a'] })).toEqual({
      ok: false,
      error: 'BAD_HEADER',
      detail: { issues: [{ code: 'DUPLICATE_COLUMN_NAME', column: 2, firstColumn: 1 }] },
    });
    expect(repo.insertJob).not.toHaveBeenCalled();
  });

  it('rejects invalid input without detail', async () => {
    expect(await call('createJob', { ...valid, rowCount: 20_001 })).toEqual({ ok: false, error: 'INVALID_INPUT' });
  });
});

describe('appendRows', () => {
  it('stores a chunk', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    expect(await call('appendRows', { jobId: JOB, startRowNo: 1, rows })).toEqual({ ok: true, schemaReady: true, data: { stored: 35 } });
    expect(repo.insertRows).toHaveBeenCalledWith(JOB, 1, rows);
  });

  it('refuses an unknown job, a profiled job, extra rows and short rows', async () => {
    repo.getJob.mockResolvedValueOnce(null);
    expect(await call('appendRows', { jobId: JOB, startRowNo: 1, rows: [rows[0]] })).toEqual({ ok: false, error: 'NOT_FOUND' });

    repo.getJob.mockResolvedValueOnce(jobRecord({ status: 'PROFILED' }));
    expect(await call('appendRows', { jobId: JOB, startRowNo: 1, rows: [rows[0]] })).toEqual({ ok: false, error: 'WRONG_STATE' });

    repo.getJob.mockResolvedValueOnce(jobRecord());
    expect(await call('appendRows', { jobId: JOB, startRowNo: 35, rows: [rows[0], rows[1]] })).toEqual({
      ok: false,
      error: 'ROW_MISMATCH',
      detail: { rowNo: 36, expected: 35 },
    });

    repo.getJob.mockResolvedValueOnce(jobRecord());
    expect(await call('appendRows', { jobId: JOB, startRowNo: 3, rows: [rows[0], ['only', 'three', 'cells']] })).toEqual({
      ok: false,
      error: 'ROW_MISMATCH',
      detail: { rowNo: 4, expected: 7 },
    });
    expect(repo.insertRows).not.toHaveBeenCalled();
  });
});

describe('finishUpload', () => {
  const profile = profileColumns(header, rows);

  it('stores the checked profile once every row is in', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    repo.countRows.mockResolvedValue(35);
    repo.countLookups.mockResolvedValue({ issueIdMap: 0, userMap: 0 });
    const result = await call('finishUpload', { jobId: JOB, profile });
    expect(result).toMatchObject({ ok: true, data: { status: 'PROFILED', rowCount: 35, profile } });
    expect(repo.setProfile).toHaveBeenCalledWith(JOB, expect.any(String), expect.any(Date));
    const stored = repo.setProfile.mock.calls[0]?.[1] as string;
    expect(JSON.parse(stored)).toEqual(profile);
  });

  it('refuses when rows are missing', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    repo.countRows.mockResolvedValue(34);
    expect(await call('finishUpload', { jobId: JOB, profile })).toEqual({
      ok: false,
      error: 'UPLOAD_INCOMPLETE',
      detail: { expected: 35, received: 34 },
    });
    expect(repo.setProfile).not.toHaveBeenCalled();
  });

  it('refuses a profile for a different file', async () => {
    repo.getJob.mockResolvedValue(jobRecord({ rowCount: 35, header: [...header.slice(0, 6), 'other'] }));
    repo.countRows.mockResolvedValue(35);
    expect(await call('finishUpload', { jobId: JOB, profile })).toEqual({ ok: false, error: 'PROFILE_MISMATCH' });
  });

  it('refuses a job in another state', async () => {
    repo.getJob.mockResolvedValue(jobRecord({ status: 'MAPPED' }));
    expect(await call('finishUpload', { jobId: JOB, profile })).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('uploadLookup', () => {
  const base = { jobId: JOB, kind: 'userMap', fileSha256: SHA, totalEntries: 3 };

  it('replaces on chunk 0, lowercases user keys, and audits on the final chunk', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    expect(await call('uploadLookup', { ...base, chunkIndex: 0, final: false, entries: [['JDoe', 'a@example.com']] })).toMatchObject({
      ok: true,
      data: { final: false, count: 1 },
    });
    expect(repo.clearLookup).toHaveBeenCalledWith(JOB, 'userMap');
    expect(repo.insertLookups).toHaveBeenCalledWith(JOB, 'userMap', [{ from: 'jdoe', to: 'a@example.com' }]);

    repo.countLookups.mockResolvedValue({ issueIdMap: 0, userMap: 3 });
    const final = await call('uploadLookup', {
      ...base,
      chunkIndex: 1,
      final: true,
      entries: [
        ['asmith', 'b@example.com'],
        ['bwayne', 'c@example.com'],
      ],
    });
    expect(final).toMatchObject({ ok: true, data: { kind: 'userMap', count: 3, final: true } });
    expect(repo.clearLookup).toHaveBeenCalledTimes(1);
    expect(repo.insertAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'LOOKUP_UPLOADED', details: { kind: 'userMap', count: 3, fileSha256: SHA } }),
    );
  });

  it('refuses a final chunk when the stored count differs', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    repo.countLookups.mockResolvedValue({ issueIdMap: 0, userMap: 2 });
    expect(await call('uploadLookup', { ...base, chunkIndex: 0, final: true, entries: [['a', 'b']] })).toEqual({
      ok: false,
      error: 'LOOKUP_INCOMPLETE',
      detail: { expected: 3, received: 2 },
    });
    expect(repo.insertAudit).not.toHaveBeenCalled();
  });
});

describe('listJobs, getJob, deleteJob, adminEmail', () => {
  it('lists jobs with ISO dates', async () => {
    repo.listJobs.mockResolvedValue([jobRecord()]);
    expect(await call('listJobs', {})).toMatchObject({ ok: true, data: [{ id: JOB, createdAt: '2026-12-11T08:00:00.000Z' }] });
  });

  it('returns a job with its profile and lookup counts, or NOT_FOUND', async () => {
    const profile = profileColumns(header, rows);
    repo.getJob.mockResolvedValueOnce(jobRecord({ status: 'PROFILED', profileJson: JSON.stringify(profile) }));
    repo.countLookups.mockResolvedValue({ issueIdMap: 32, userMap: 3 });
    expect(await call('getJob', { jobId: JOB })).toMatchObject({ ok: true, data: { profile, lookups: { issueIdMap: 32, userMap: 3 } } });
    repo.getJob.mockResolvedValueOnce(null);
    expect(await call('getJob', { jobId: JOB })).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('returns a null profile when the stored one is unreadable', async () => {
    repo.getJob.mockResolvedValue(jobRecord({ profileJson: '{"version":2}' }));
    expect(await call('getJob', { jobId: JOB })).toMatchObject({ ok: true, data: { profile: null } });
  });

  it('deletes the job and keeps one audit line with counts and the hash', async () => {
    repo.getJob.mockResolvedValue(jobRecord());
    repo.deleteJobData.mockResolvedValue({ rows: 35, lookups: 35 });
    expect(await call('deleteJob', { jobId: JOB })).toEqual({ ok: true, schemaReady: true, data: { deleted: true } });
    expect(repo.insertAudit).toHaveBeenCalledTimes(1);
    expect(repo.insertAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'JOB_DELETED', jobId: JOB, details: { rowCount: 35, lookupCount: 35, fileSha256: SHA } }),
    );
  });

  it('returns the admin email', async () => {
    users.myEmail.mockResolvedValue('admin@example.com');
    expect(await call('adminEmail', {})).toEqual({ ok: true, schemaReady: true, data: { email: 'admin@example.com' } });
  });

  it('turns an unexpected failure into INTERNAL', async () => {
    repo.listJobs.mockRejectedValue(Object.assign(new Error('boom'), { code: 'SQL_EXECUTION_ERROR' }));
    expect(await call('listJobs', {})).toEqual({ ok: false, error: 'INTERNAL' });
  });
});

describe('logging (05-SECURITY T6)', () => {
  it('never logs cell values, emails or the account ID', async () => {
    const profile = profileColumns(header, rows);
    repo.getJob.mockResolvedValue(jobRecord());
    repo.countRows.mockResolvedValue(35);
    repo.countLookups.mockResolvedValue({ issueIdMap: 0, userMap: 1 });
    users.myEmail.mockResolvedValue('admin@example.com');
    await call('createJob', { name: 'Risk', fileName: 'risk.csv', fileSha256: SHA, fileBytes: 1, header, rowCount: 35, source: 'ui' });
    await call('appendRows', { jobId: JOB, startRowNo: 1, rows });
    await call('finishUpload', { jobId: JOB, profile });
    await call('uploadLookup', { jobId: JOB, kind: 'userMap', chunkIndex: 0, final: true, fileSha256: SHA, totalEntries: 1, entries: [['jdoe', 'admin@example.com']] });
    await call('adminEmail', {});
    expect(logs.length).toBeGreaterThan(0);
    const all = logs.join('\n');
    for (const secret of [ACCOUNT, 'admin@example.com', 'jdoe', 'Vendor contract review', 'Critical']) expect(all).not.toContain(secret);
  });
});
