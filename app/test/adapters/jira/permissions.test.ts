import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values),
}));

import { assertAdmin, ForbiddenError } from '../../../src/adapters/jira/permissions';

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
const granted = (havePermission: boolean) => ({ permissions: { ADMINISTER: { havePermission } } });

describe('assertAdmin', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('asks Jira, as the user, for ADMINISTER', async () => {
    requestJira.mockResolvedValue(reply(200, granted(true)));
    await expect(assertAdmin()).resolves.toBeUndefined();
    expect(requestJira).toHaveBeenCalledWith('/rest/api/3/mypermissions?permissions=ADMINISTER', expect.anything());
  });

  it('rejects a user without ADMINISTER', async () => {
    requestJira.mockResolvedValue(reply(200, granted(false)));
    await expect(assertAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects on a non-2xx response', async () => {
    requestJira.mockResolvedValue(reply(401, { errorMessages: ['x'] }));
    await expect(assertAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects a malformed body', async () => {
    requestJira.mockResolvedValue(reply(200, { permissions: { ADMINISTER: { havePermission: 'true' } } }));
    await expect(assertAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('propagates platform errors such as a missing scope (the guard turns them into FORBIDDEN)', async () => {
    requestJira.mockRejectedValue(Object.assign(new Error('needs auth'), { name: 'NEEDS_AUTHENTICATION_ERR' }));
    await expect(assertAdmin()).rejects.toThrow('needs auth');
  });
});
