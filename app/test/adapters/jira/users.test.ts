import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira }) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values),
}));

import { myEmail } from '../../../src/adapters/jira/users';

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

describe('myEmail', () => {
  let logs: string[];
  beforeEach(() => {
    requestJira.mockReset();
    logs = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  });

  it('asks Jira as the user and returns the email without logging it', async () => {
    requestJira.mockResolvedValue(reply(200, { accountId: 'x', emailAddress: 'admin@example.com' }));
    expect(await myEmail()).toBe('admin@example.com');
    expect(requestJira).toHaveBeenCalledWith('/rest/api/3/myself', expect.anything());
    expect(logs.join()).not.toContain('admin@example.com');
  });

  it.each([
    ['hidden by privacy settings', reply(200, { accountId: 'x', emailAddress: null })],
    ['missing', reply(200, { accountId: 'x' })],
    ['not an email', reply(200, { emailAddress: 'nope' })],
    ['a failed request', reply(401, {})],
  ])('returns null when the email is %s', async (_label, response) => {
    requestJira.mockResolvedValue(response);
    expect(await myEmail()).toBeNull();
  });
});
