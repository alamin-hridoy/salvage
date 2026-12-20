import { privacy } from '@forge/api';
import { z } from 'zod';
import type { AccountReport } from '../../core/privacy/accounts';
import { RateLimitedError } from '../jira/client';

/** Accounts per request (FORGE-NOTES V46). The helper in `@forge/api` would send all requests at once. */
export const REPORT_BATCH = 90;
const DEFAULT_WAIT_S = 60;

const Updates = z.array(z.object({ accountId: z.string(), status: z.enum(['updated', 'closed']) }));
export type AccountUpdate = z.infer<typeof Updates>[number];

/** Atlassian refused the report. Holds the status only: the answer may name accounts. */
export class ReportError extends Error {
  readonly code: string;
  constructor(status: number) {
    super('account report refused');
    this.name = 'ReportError';
    this.code = `REPORT_HTTP_${status}`;
  }
}

/** The helper rejects with the response itself when the status isn't 200 or 204. */
function readable(error: unknown): unknown {
  if (typeof error !== 'object' || error === null || !('status' in error) || typeof error.status !== 'number') return error;
  if (error.status !== 429) return new ReportError(error.status);
  const wait = Number((error as Partial<Response>).headers?.get('retry-after'));
  return new RateLimitedError(wait > 0 ? wait : DEFAULT_WAIT_S);
}

/** Tells Atlassian whose personal data this installation stores. Returns the people it has to update or erase. */
export async function reportAccounts(accounts: readonly AccountReport[]): Promise<AccountUpdate[]> {
  const updates: AccountUpdate[] = [];
  for (let i = 0; i < accounts.length; i += REPORT_BATCH) {
    try {
      updates.push(...Updates.parse(await privacy.reportPersonalData(accounts.slice(i, i + REPORT_BATCH))));
    } catch (error) {
      throw readable(error);
    }
  }
  return updates;
}
