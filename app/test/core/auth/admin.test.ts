import { describe, expect, it } from 'vitest';
import { hasAdminister } from '../../../src/core/auth/admin';

const body = (havePermission: unknown) => ({
  permissions: { ADMINISTER: { key: 'ADMINISTER', type: 'GLOBAL', havePermission } },
});

describe('hasAdminister', () => {
  it('accepts an explicit havePermission: true', () => {
    expect(hasAdminister(body(true))).toBe(true);
  });

  it.each([
    ['havePermission false (e.g. anonymous caller)', body(false)],
    ['havePermission as the string "true"', body('true')],
    ['havePermission as 1', body(1)],
    ['havePermission missing', { permissions: { ADMINISTER: { key: 'ADMINISTER' } } }],
    ['ADMINISTER missing', { permissions: { BROWSE_PROJECTS: { havePermission: true } } }],
    ['empty permissions', { permissions: {} }],
    ['error body', { errorMessages: ['nope'] }],
    ['null', null],
    ['undefined', undefined],
    ['a string', 'ADMINISTER'],
    ['an array', [body(true)]],
  ])('rejects %s', (_label, input) => {
    expect(hasAdminister(input)).toBe(false);
  });
});
