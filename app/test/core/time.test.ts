import { describe, expect, it } from 'vitest';
import { toSqlDateTime } from '../../src/core/time';

describe('toSqlDateTime', () => {
  it('formats in UTC without milliseconds', () => {
    expect(toSqlDateTime(new Date('2026-12-05T08:09:10.987Z'))).toBe('2026-12-05 08:09:10');
  });

  it('converts offsets to UTC', () => {
    expect(toSqlDateTime(new Date('2026-12-05T00:30:00+06:00'))).toBe('2026-12-04 18:30:00');
  });

  it('rejects an invalid date', () => {
    expect(() => toSqlDateTime(new Date('nope'))).toThrow(RangeError);
  });
});
