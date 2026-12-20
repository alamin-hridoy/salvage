import { describe, expect, it } from 'vitest';
import type { ColumnProfile } from '../../../src/core/csv/profile';
import type { Mapping } from '../../../src/core/mapping/schema';
import { eraseFromColumn, eraseFromRow, isErasedUser, isPerson, personIn, reportFor, userColumn, userJson } from '../../../src/core/privacy/accounts';

describe('isPerson', () => {
  it('takes both forms of account ID, and nothing else', () => {
    expect(['5be24ad8b1653240376955d2', '712020:0b9f3c5e-8a4e-4c1b-9f5e-2d7a6c3b1e40'].every(isPerson)).toBe(true);
    expect(['', 'unknown', 'salvage', 'someone@corp.example', 'a b', 'a'.repeat(129)].some(isPerson)).toBe(false);
  });
});

describe('personIn', () => {
  it('reads a stored user value', () => {
    expect(personIn(userJson('5be2-a'))).toBe('5be2-a');
  });

  it('ignores other JSON, and people who are already erased', () => {
    for (const json of ['null', '"x"', '[1]', '{"id":"1"}', '{"accountId":1}', '{"accountId":"x","more":1}', userJson('unknown')]) expect(personIn(json)).toBeNull();
    expect(isErasedUser({ accountId: 'unknown' })).toBe(true);
    for (const value of [undefined, null, 'unknown', { accountId: 'x' }]) expect(isErasedUser(value)).toBe(false);
  });
});

describe('reportFor', () => {
  it('gives one line per person with the oldest time, without the app itself', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    const report = reportFor([
      { accountId: 'a', at: at(5) },
      { accountId: 'b', at: at(4) },
      { accountId: 'a', at: at(3) },
      { accountId: 'a', at: at(9) },
      { accountId: 'salvage', at: at(1) },
      { accountId: 'unknown', at: at(1) },
    ]);
    expect(report).toEqual([
      { accountId: 'a', updatedAt: '2026-12-03T00:00:00.000Z' },
      { accountId: 'b', updatedAt: '2026-12-04T00:00:00.000Z' },
    ]);
  });
});

describe('userColumn', () => {
  const mapping: Mapping = {
    version: 1,
    locator: { mode: 'issueKey', column: 'key' },
    emptyCell: 'skip',
    targets: [
      { column: 'owner', target: { kind: 'field', fieldId: 'customfield_1' }, transform: { type: 'user', lookup: 'userMap' } },
      { column: 'notes', target: { kind: 'field', fieldId: 'customfield_2' }, transform: { type: 'text' } },
      { column: 'gone', target: { kind: 'field', fieldId: 'customfield_3' }, transform: { type: 'user', lookup: 'userMap' } },
    ],
  };

  it('finds the column of a user target only', () => {
    expect([0, 1, 2, 3].map((i) => userColumn(mapping, ['key', 'notes', 'owner'], i))).toEqual([2, null, null, null]);
  });
});

describe('erasing names from the file', () => {
  const keys = new Set(['jdoe']);

  it('empties matching cells in user columns, whatever their case, and leaves other columns alone', () => {
    expect(eraseFromRow(['jdoe', ' JDoe ', 'x'], new Set([1]), keys)).toEqual(['jdoe', '', 'x']);
    expect(eraseFromRow(['jdoe', 'asmith', 'x'], new Set([1]), keys)).toBeNull();
  });

  it('drops them from the profile, also when the profile cut them', () => {
    const long = 'x'.repeat(60);
    const column = { name: 'owner', top: [{ value: 'JDoe', count: 3 }, { value: 'asmith', count: 1 }], samples: ['jdoe', `${'x'.repeat(49)}…`, 'asmith'] } as ColumnProfile;
    expect(eraseFromColumn(column, new Set(['jdoe', long]))).toEqual({ ...column, top: [{ value: 'asmith', count: 1 }], samples: ['asmith'] });
  });
});
