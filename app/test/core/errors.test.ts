import { describe, expect, it } from 'vitest';
import { errorCode } from '../../src/core/errors';

describe('errorCode', () => {
  it('prefers a code property', () => {
    expect(errorCode(Object.assign(new Error('secret value'), { code: 'SQL_EXECUTION_ERROR' }))).toBe('SQL_EXECUTION_ERROR');
  });

  it('falls back to the error name', () => {
    expect(errorCode(new TypeError('secret value'))).toBe('TypeError');
  });

  it('never returns the message', () => {
    expect(errorCode({ code: 'has spaces and a value: alice@example.com' , name: 'Bad Name!' })).toBe('UNKNOWN');
  });

  it.each([null, undefined, 'boom', 42])('returns UNKNOWN for %j', (input) => {
    expect(errorCode(input)).toBe('UNKNOWN');
  });
});
