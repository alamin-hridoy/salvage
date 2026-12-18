import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', async () => {
  const { fakeRoute } = await import('../../helpers/fake-jira');
  const methods = () => ({ requestJira });
  return { default: { asUser: methods, asApp: methods }, route: fakeRoute };
});

import { JiraClient, JiraError, MAX_CONCURRENT, MAX_TRIES, RateLimitedError } from '../../../src/adapters/jira/client';
import { fetchIssues } from '../../../src/adapters/jira/issues';
import { findUser } from '../../../src/adapters/jira/users';

const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => ({
  ok: status < 300,
  status,
  headers: new Headers(headers),
  json: () => Promise.resolve(body),
});
const waits: number[] = [];
const client = (maxWaitMs = 90_000) =>
  new JiraClient({ actor: 'app', maxWaitMs, random: () => 0.5, sleep: (ms) => Promise.resolve(void waits.push(ms)) });
const path = '/x' as never;
const Any = z.unknown();

beforeEach(() => {
  requestJira.mockReset();
  waits.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('JiraClient', () => {
  it('waits for Retry-After, then retries', async () => {
    requestJira.mockResolvedValueOnce(reply(429, {}, { 'Retry-After': '3' })).mockResolvedValueOnce(reply(200, { a: 1 }));
    expect(await client().get(path, Any)).toEqual({ a: 1 });
    expect(waits[0]).toBeGreaterThanOrEqual(3_000);
  });

  it('backs off exponentially without a header and gives up after the last try', async () => {
    requestJira.mockResolvedValue(reply(429));
    await expect(client().get(path, Any)).rejects.toMatchObject({ code: 'RATE_LIMITED_GAVE_UP' });
    expect(requestJira).toHaveBeenCalledTimes(MAX_TRIES);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it('gives up at once when the wait is longer than it can afford', async () => {
    requestJira.mockResolvedValue(reply(429, {}, { 'Retry-After': '1800' }));
    const error: unknown = await client().get(path, Any).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBeGreaterThanOrEqual(1800);
    expect(waits).toEqual([]);
  });

  it('retries 503 but not 403', async () => {
    requestJira.mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200, 1));
    expect(await client().get(path, Any)).toBe(1);
    requestJira.mockResolvedValueOnce(reply(403));
    await expect(client().get(path, Any)).rejects.toEqual(new JiraError(403));
  });

  it(`never has more than ${MAX_CONCURRENT} requests in flight`, async () => {
    let inFlight = 0;
    let peak = 0;
    requestJira.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return reply(200);
    });
    await Promise.all(Array.from({ length: 20 }, () => client().get(path, Any)));
    expect(peak).toBe(MAX_CONCURRENT);
    expect(requestJira).toHaveBeenCalledTimes(20);
  });
});

describe('fetchIssues', () => {
  const issue = (key: string) => ({ id: key, key, fields: { project: { id: '1' }, issuetype: { id: '2' }, f: 1 }, properties: { p: 2 } });

  it('asks for 100 issues at a time', async () => {
    requestJira.mockResolvedValue(reply(200, { issues: [] }));
    await fetchIssues(client(), Array.from({ length: 250 }, (_, i) => `A-${i + 1}`), ['f'], ['p']);
    expect(requestJira).toHaveBeenCalledTimes(3);
    const body = JSON.parse((requestJira.mock.calls[0]?.[1] as { body: string }).body) as Record<string, unknown>;
    expect(body).toMatchObject({ fields: ['project', 'issuetype', 'f'], properties: ['p'] });
  });

  it('finds a moved issue under its old key and leaves a missing one out', async () => {
    requestJira
      .mockResolvedValueOnce(reply(200, { issues: [issue('A-1'), issue('NEW-9')] }))
      .mockResolvedValueOnce(reply(200, issue('NEW-9')))
      .mockResolvedValueOnce(reply(404));
    const found = await fetchIssues(client(), ['A-1', 'OLD-1', 'GONE-1'], [], []);
    expect([...found].map(([key, state]) => [key, state.key])).toEqual([['A-1', 'A-1'], ['OLD-1', 'NEW-9']]);
  });

  it('fails rather than reporting an issue as missing when Jira had trouble reading it', async () => {
    requestJira.mockResolvedValue(reply(200, { issues: [], issueErrors: [{ id: '1', errorMessage: 'x' }] }));
    await expect(fetchIssues(client(), ['A-1'], [], [])).rejects.toMatchObject({ code: 'ISSUES_INCOMPLETE' });
  });
});

describe('findUser', () => {
  const person = (accountId: string, patch: Record<string, unknown> = {}) => ({ accountId, accountType: 'atlassian', active: true, displayName: accountId, ...patch });
  it.each([
    ['the exact email', [person('a', { emailAddress: 'A@x.io' }), person('b', { emailAddress: 'a@x.io.example' })], { kind: 'found', accountId: 'a' }],
    ['one hidden email', [person('a')], { kind: 'found', accountId: 'a' }],
    ['two hidden emails', [person('a'), person('b', { emailAddress: null })], { kind: 'ambiguous' }],
    ['only a longer visible email', [person('b', { emailAddress: 'a@x.io.example' })], { kind: 'unknown' }],
    ['an inactive account', [person('a', { active: false })], { kind: 'unknown' }],
    ['an app account', [person('a', { accountType: 'app' })], { kind: 'unknown' }],
    ['nobody', [], { kind: 'unknown' }],
  ])('%s', async (_name, users, expected) => {
    requestJira.mockResolvedValue(reply(200, users));
    expect(await findUser(client(), 'a@x.io')).toMatchObject(expected);
  });
});
