import { describe, expect, it } from 'vitest';
import { actorAccountId } from '../../../src/core/auth/context';

describe('actorAccountId', () => {
  it('reads context.accountId (resolvers)', () => {
    expect(actorAccountId({ accountId: 'acc-1' })).toBe('acc-1');
  });

  it('reads context.principal.accountId (other modules)', () => {
    expect(actorAccountId({ principal: { accountId: 'acc-2' } })).toBe('acc-2');
  });

  it('prefers the direct accountId', () => {
    expect(actorAccountId({ accountId: 'a', principal: { accountId: 'b' } })).toBe('a');
  });

  it.each([null, undefined, 'acc', 42, {}, { accountId: '' }, { accountId: 7 }, { principal: null }, { principal: { accountId: '' } }])(
    'returns null for %j',
    (input) => {
      expect(actorAccountId(input)).toBeNull();
    },
  );
});
