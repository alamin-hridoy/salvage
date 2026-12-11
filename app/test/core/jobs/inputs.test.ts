import { describe, expect, it } from 'vitest';
import { profileColumns } from '../../../src/core/csv/profile';
import {
  AppendRowsInput,
  checkProfile,
  CreateJobInput,
  FinishUploadInput,
  JobIdInput,
  ProfileSchema,
  UploadLookupInput,
} from '../../../src/core/jobs/inputs';
import { readFixture } from '../../helpers/csv';

const JOB = '3f1c2a8e-6b5d-4c1e-9a7f-2b3c4d5e6f70';
const SHA = 'a'.repeat(64);

describe('CreateJobInput', () => {
  const valid = {
    name: 'Risk register',
    fileName: 'export.csv',
    fileSha256: SHA,
    fileBytes: 1234,
    header: ['issue_id', 'owner'],
    rowCount: 35,
    source: 'ui',
  };

  it('accepts a valid request and trims names', () => {
    expect(CreateJobInput.parse({ ...valid, name: '  Risk register ' }).name).toBe('Risk register');
  });

  it.each([
    ['an uppercase hash', { fileSha256: 'A'.repeat(64) }],
    ['a file over 25 MB', { fileBytes: 25 * 1024 * 1024 + 1 }],
    ['more than 20,000 rows', { rowCount: 20_001 }],
    ['no rows', { rowCount: 0 }],
    ['51 columns', { header: Array.from({ length: 51 }, (_, i) => `c${i}`) }],
    ['an unknown source', { source: 'rovo' }],
    ['a blank name', { name: '   ' }],
  ])('rejects %s', (_label, patch) => {
    expect(CreateJobInput.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it('rejects unknown keys', () => {
    expect(CreateJobInput.safeParse({ ...valid, extra: 1 }).success).toBe(false);
  });
});

describe('AppendRowsInput', () => {
  it('accepts a chunk', () => {
    expect(AppendRowsInput.safeParse({ jobId: JOB, startRowNo: 1, rows: [['1', 'a']] }).success).toBe(true);
  });

  it('rejects rows past the 20,000-row limit', () => {
    expect(AppendRowsInput.safeParse({ jobId: JOB, startRowNo: 20_000, rows: [['1'], ['2']] }).success).toBe(false);
  });

  it('rejects a row too big to store', () => {
    expect(AppendRowsInput.safeParse({ jobId: JOB, startRowNo: 1, rows: [['x'.repeat(60_001)]] }).success).toBe(false);
  });

  it('rejects a bad job ID and an empty chunk', () => {
    expect(AppendRowsInput.safeParse({ jobId: 'nope', startRowNo: 1, rows: [['1']] }).success).toBe(false);
    expect(AppendRowsInput.safeParse({ jobId: JOB, startRowNo: 1, rows: [] }).success).toBe(false);
  });
});

describe('UploadLookupInput and JobIdInput', () => {
  const valid = {
    jobId: JOB,
    kind: 'userMap',
    chunkIndex: 0,
    final: true,
    fileSha256: SHA,
    totalEntries: 1,
    entries: [['jdoe', 'a@example.com']],
  };

  it('accepts a chunk and trims values', () => {
    const parsed = UploadLookupInput.parse({ ...valid, entries: [[' jdoe ', ' a@example.com ']] });
    expect(parsed.entries[0]).toEqual(['jdoe', 'a@example.com']);
  });

  it('rejects an unknown kind, an empty value, a value over 255 characters and a 3-item entry', () => {
    expect(UploadLookupInput.safeParse({ ...valid, entries: [['a', 'b', 'c']] }).success).toBe(false);
    expect(UploadLookupInput.safeParse({ ...valid, kind: 'optionMap' }).success).toBe(false);
    expect(UploadLookupInput.safeParse({ ...valid, entries: [[' ', 'x']] }).success).toBe(false);
    expect(UploadLookupInput.safeParse({ ...valid, entries: [['a', 'x'.repeat(256)]] }).success).toBe(false);
  });

  it('checks job IDs', () => {
    expect(JobIdInput.safeParse({ jobId: JOB }).success).toBe(true);
    expect(JobIdInput.safeParse({ jobId: JOB, x: 1 }).success).toBe(false);
  });
});

describe('checkProfile', () => {
  const { header, rows } = readFixture('risk-register-export.csv');
  const profile = profileColumns(header, rows);

  it('accepts the profile the browser computes for the same file', () => {
    const parsed = FinishUploadInput.parse({ jobId: JOB, profile });
    expect(checkProfile(parsed.profile, header, 35)).toEqual({ ok: true, profile });
  });

  it('re-truncates values and recomputes the null rate', () => {
    const tampered = ProfileSchema.parse({
      ...profile,
      columns: profile.columns.map((c, i) =>
        i === 5 ? { ...c, nullRate: 0.9, samples: ['y'.repeat(300)], top: [{ value: 'z'.repeat(300), count: 1 }] } : c,
      ),
    });
    const result = checkProfile(tampered, header, 35);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const notes = result.profile.columns[5];
    expect(notes?.samples[0]).toHaveLength(50);
    expect(notes?.top[0]?.value).toHaveLength(50);
    expect(notes?.nullRate).toBe(0.0286);
  });

  it.each([
    ['a different row count', (p: typeof profile) => ({ ...p, rowCount: 34 })],
    ['a renamed column', (p: typeof profile) => ({ ...p, columns: p.columns.map((c, i) => (i === 0 ? { ...c, name: 'x' } : c)) })],
    ['columns out of order', (p: typeof profile) => ({ ...p, columns: [...p.columns].reverse() })],
    ['a missing column', (p: typeof profile) => ({ ...p, columnCount: 6, columns: p.columns.slice(0, 6) })],
    ['impossible counts', (p: typeof profile) => ({ ...p, columns: p.columns.map((c, i) => (i === 0 ? { ...c, distinctCount: 35, emptyCount: 1 } : c)) })],
    ['a date format on a non-date column', (p: typeof profile) => ({ ...p, columns: p.columns.map((c, i) => (i === 0 ? { ...c, dateFormat: 'dd/MM/yyyy' as const } : c)) })],
  ])('rejects %s', (_label, change) => {
    expect(checkProfile(ProfileSchema.parse(change(profile)), header, 35)).toEqual({ ok: false, code: 'PROFILE_MISMATCH' });
  });

  it('rejects an unknown column type at the schema', () => {
    const bad = { ...profile, columns: profile.columns.map((c, i) => (i === 0 ? { ...c, type: 'uuid' } : c)) };
    expect(ProfileSchema.safeParse(bad).success).toBe(false);
  });
});
