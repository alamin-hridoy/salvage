import api, { route } from '@forge/api';
import { hasAdminister } from '../../core/auth/admin';
import { log } from '../../core/log';

export class ForbiddenError extends Error {
  readonly code = 'FORBIDDEN';
  constructor() {
    super('Jira administrator permission required');
    this.name = 'ForbiddenError';
  }
}

/**
 * Throws unless the calling user holds the Jira ADMINISTER global permission.
 * Runs as the user, so it reflects the real caller, not the app. Fails closed on any non-200,
 * malformed body, or anonymous answer (FORGE-NOTES V18).
 */
export async function assertAdmin(): Promise<void> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    log('admin_check', { ok: false, status: response.status });
    throw new ForbiddenError();
  }
  const body: unknown = await response.json();
  const ok = hasAdminister(body);
  log('admin_check', { ok, status: response.status });
  if (!ok) throw new ForbiddenError();
}
