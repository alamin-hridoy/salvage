import api, { route } from '@forge/api';
import { z } from 'zod';
import { EMAIL_RE } from '../../core/csv/profile';
import { log } from '../../core/log';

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
