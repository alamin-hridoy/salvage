import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Call {
  query: string;
  params: unknown[];
}

const { calls, results } = vi.hoisted(() => ({
  calls: [] as Call[],
  /** Queued results for execute(); falls back to an empty SELECT. */
  results: [] as unknown[],
}));

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      const call: Call = { query, params: [] };
      const statement = {
        bindParams: (...params: unknown[]) => {
          call.params = params;
          return statement;
        },
        execute: () => {
          calls.push(call);
          return Promise.resolve(results.length > 0 ? results.shift() : { rows: [] });
        },
      };
      return statement;
    },
  },
}));

import {
  clearLookup,
  countLookups,
  countRows,
  deleteJobData,
  getJob,
  insertJob,
  insertLookups,
  insertRows,
  listJobs,
  setProfile,
} from '../../../src/adapters/store/repos';

import { DELETE_BATCH_ROWS, INSERT_BATCH_BYTES, INSERT_BATCH_ROWS, insertBatches } from '../../../src/adapters/store/sql-helpers';

const JOB = '3f1c2a8e-6b5d-4c1e-9a7f-2b3c4d5e6f70';
const placeholders = (query: string) => (query.match(/\?/g) ?? []).length;

beforeEach(() => {
  calls.length = 0;
  results.length = 0;
});

describe('jobs', () => {
  it('inserts a NEW job with every value bound', async () => {
    await insertJob({
      id: JOB,
      name: 'Risk',
      fileName: 'a.csv',
      fileSha256: 'f'.repeat(64),
      header: ['issue_id', 'owner'],
      rowCount: 35,
      createdBy: 'acct',
      at: new Date('2026-12-11T08:00:00Z'),
    });
    const [call] = calls;
    expect(call?.query).toMatch(/^INSERT INTO jobs \(/);
    expect(placeholders(call?.query ?? '')).toBe(call?.params.length);
    expect(call?.params).toEqual([JOB, 'Risk', 'NEW', 'a.csv', 'f'.repeat(64), '["issue_id","owner"]', 35, 'acct', '2026-12-11 08:00:00', '2026-12-11 08:00:00']);
  });

  it('reads a job back, parsing header, counts and dates', async () => {
    results.push({
      rows: [
        {
          id: JOB,
          name: 'Risk',
          status: 'PROFILED',
          file_name: 'a.csv',
          file_sha256: 'f'.repeat(64),
          header_json: '["issue_id"]',
          row_count: '35',
          mapping_state: 'DRAFT',
          profile_json: '{}',
          created_by: 'acct',
          created_at: '2026-12-11 08:00:00',
          updated_at: '2026-12-11 08:05:00',
        },
      ],
    });
    const job = await getJob(JOB);
    expect(job).toMatchObject({ header: ['issue_id'], rowCount: 35, status: 'PROFILED', mappingState: 'DRAFT', profileJson: '{}' });
    expect(job?.updatedAt.toISOString()).toBe('2026-12-11T08:05:00.000Z');
    expect(calls[0]?.params).toEqual([JOB]);
  });

  it('returns null for an unknown job', async () => {
    expect(await getJob(JOB)).toBeNull();
  });

  it('lists newest first without the large columns', async () => {
    results.push({
      rows: [{ id: JOB, name: 'Risk', status: 'NEW', file_name: 'a.csv', row_count: 3, created_at: '2026-12-11 08:00:00', updated_at: '2026-12-11 08:00:00' }],
    });
    const jobs = await listJobs();
    expect(jobs).toHaveLength(1);
    expect(calls[0]?.query).toMatch(/ORDER BY created_at DESC, id LIMIT 50$/);
    expect(calls[0]?.query).not.toMatch(/profile_json|header_json|mapping_json/);
  });

  it('stores the profile and marks the job PROFILED', async () => {
    await setProfile(JOB, '{"version":1}', new Date('2026-12-11T09:00:00Z'));
    expect(calls[0]?.query).toBe("UPDATE jobs SET profile_json = ?, status = 'PROFILED', updated_at = ? WHERE id = ?");
    expect(calls[0]?.params).toEqual(['{"version":1}', '2026-12-11 09:00:00', JOB]);
  });
});

describe('source rows', () => {
  it('inserts rows with numbered positions, safe to retry', async () => {
    await insertRows(JOB, 101, [['a', 'b'], ['c', 'd']]);
    const [call] = calls;
    expect(call?.query).toBe(
      'INSERT INTO source_rows (job_id, row_no, data_json) VALUES (?, ?, ?), (?, ?, ?) ON DUPLICATE KEY UPDATE data_json = VALUES(data_json)',
    );
    expect(call?.params).toEqual([JOB, 101, '["a","b"]', JOB, 102, '["c","d"]']);
  });

  it(`splits large chunks into INSERTs of at most ${INSERT_BATCH_ROWS} rows`, async () => {
    const rows = Array.from({ length: INSERT_BATCH_ROWS * 2 + 1 }, (_, i) => [String(i)]);
    await insertRows(JOB, 1, rows);
    expect(calls).toHaveLength(3);
    expect(calls.map((c) => c.params.length / 3)).toEqual([INSERT_BATCH_ROWS, INSERT_BATCH_ROWS, 1]);
    for (const c of calls) expect(placeholders(c.query)).toBe(c.params.length);
    expect(calls[2]?.params[1]).toBe(INSERT_BATCH_ROWS * 2 + 1);
  });

  it('also ends a batch before it gets too large for one request', () => {
    const big = 'x'.repeat(INSERT_BATCH_BYTES / 2);
    expect(insertBatches([[big], [big], [big]]).map((b) => b.length)).toEqual([1, 1, 1]);
    expect(insertBatches([])).toEqual([]);
  });

  it('counts rows (BIGINT comes back as a string)', async () => {
    results.push({ rows: [{ n: '35' }] });
    expect(await countRows(JOB)).toBe(35);
  });
});

describe('lookups', () => {
  it('inserts entries for one kind', async () => {
    await insertLookups(JOB, 'userMap', [{ from: 'jdoe', to: 'a@example.com' }]);
    expect(calls[0]?.query).toMatch(/^INSERT INTO lookups \(job_id, kind, from_value, to_value\) VALUES \(\?, \?, \?, \?\) ON DUPLICATE KEY UPDATE to_value = VALUES\(to_value\)$/);
    expect(calls[0]?.params).toEqual([JOB, 'userMap', 'jdoe', 'a@example.com']);
  });

  it('clears one kind in batches until a short batch', async () => {
    results.push({ rows: { affectedRows: DELETE_BATCH_ROWS } }, { rows: { affectedRows: 7 } });
    expect(await clearLookup(JOB, 'issueIdMap')).toBe(DELETE_BATCH_ROWS + 7);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.query).toBe(`DELETE FROM lookups WHERE job_id = ? AND kind = ? LIMIT ${DELETE_BATCH_ROWS}`);
    expect(calls[0]?.params).toEqual([JOB, 'issueIdMap']);
  });

  it('counts each kind and ignores unknown kinds', async () => {
    results.push({ rows: [{ kind: 'issueIdMap', n: '32' }, { kind: 'other', n: '9' }] });
    expect(await countLookups(JOB)).toEqual({ issueIdMap: 32, userMap: 0 });
  });
});

describe('deleteJobData', () => {
  it('deletes plans, runs, mappings, rows and lookups, then the job, and never touches audit', async () => {
    const none = { rows: { affectedRows: 0 } };
    results.push({ rows: [{ id: 'run-1' }] }, { rows: { affectedRows: 245 } }, none, none, none, { rows: { affectedRows: 35 } }, { rows: { affectedRows: 36 } }, { rows: { affectedRows: 1 } });
    expect(await deleteJobData(JOB)).toEqual({ rows: 35, lookups: 36, runs: 1 });
    expect(calls.map((c) => c.query)).toEqual([
      'SELECT id FROM runs WHERE job_id = ?',
      `DELETE FROM cells WHERE run_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      `DELETE FROM runs WHERE job_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      // Again: a cancelled run may have stored one more batch.
      `DELETE FROM cells WHERE run_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      `DELETE FROM mapping_versions WHERE job_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      `DELETE FROM source_rows WHERE job_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      `DELETE FROM lookups WHERE job_id = ? LIMIT ${DELETE_BATCH_ROWS}`,
      'DELETE FROM jobs WHERE id = ?',
    ]);
    expect(calls.every((c) => !c.query.includes('audit'))).toBe(true);
  });
});
