import api, { route } from '@forge/api';
import { z } from 'zod';
import { EMAIL_RE } from '../../core/csv/profile';
import { log } from '../../core/log';
import type { UserLookup } from '../../core/transform/transform';
import type { JiraClient } from './client';

const Myself = z.object({ emailAddress: z.string().nullish() });

/**
 * The calling admin's own email, for the demo user map (SPEC §2 item 9). Needs `read:jira-user`
 * (FORGE-NOTES V23). Jira returns null when the profile hides it, and so do we on any failure.
 * The email is never logged.
 */
export async function myEmail(): Promise<string | null> {
  const response = await api.asUser().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    log('myself_failed', { status: response.status });
    return null;
  }
  const parsed = Myself.safeParse(await response.json());
  const email = parsed.success ? parsed.data.emailAddress : null;
  const ok = typeof email === 'string' && EMAIL_RE.test(email);
  log('myself_read', { ok });
  return ok ? email : null;
}

const Users = z.array(
  z.object({
    accountId: z.string(),
    accountType: z.string().optional(),
    active: z.boolean().optional(),
    displayName: z.string().optional(),
    emailAddress: z.string().nullish(),
  }),
);

/**
 * Email → account (SPEC §4 `user`). Jira's search also matches name and email prefixes, so a visible
 * email must be identical. If the profile hides the email, a single match is accepted.
 */
export async function findUser(client: JiraClient, email: string): Promise<UserLookup> {
  const users = await client.get(route`/rest/api/3/user/search?query=${email}&maxResults=20`, Users);
  const people = users.filter((u) => u.active !== false && (u.accountType ?? 'atlassian') === 'atlassian');
  const exact = people.filter((u) => u.emailAddress?.toLowerCase() === email.toLowerCase());
  const matches = exact.length > 0 ? exact : people.filter((u) => (u.emailAddress ?? '') === '');
  const [only] = matches;
  if (only === undefined) return { kind: 'unknown' };
  if (matches.length > 1) return { kind: 'ambiguous' };
  return { kind: 'found', accountId: only.accountId, displayName: only.displayName ?? 'user' };
}

/** Most accounts one audit page can ask for; also the page size Jira is asked to return. */
export const MAX_NAMES = 100;

/** Account ID → display name, for the Audit tab. People Jira doesn't return are left out. Names are never stored or logged. */
export async function displayNames(client: JiraClient, accountIds: readonly string[]): Promise<Map<string, string>> {
  const ids = accountIds.slice(0, MAX_NAMES);
  if (ids.length === 0) return new Map();
  const query = new URLSearchParams([...ids.map((id) => ['accountId', id]), ['maxResults', String(MAX_NAMES)]]);
  const { values } = await client.get(route`/rest/api/3/user/bulk?${query}`, z.object({ values: Users }));
  return new Map(values.flatMap((u) => (u.displayName === undefined ? [] : [[u.accountId, u.displayName] as const])));
}
