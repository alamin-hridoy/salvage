import { route } from '@forge/api';
import { z } from 'zod';
import type { Json } from '../../core/json';
import { JiraError, type JiraClient } from './client';

/**
 * The only file that can change a Jira issue. Only the apply and rollback runner may import it
 * (ADR-003); test/write-access.test.ts checks that. API facts: FORGE-NOTES V33–V35.
 */

/** Sets fields in write form. `quiet` asks Jira not to email the watchers; check `canEditQuietly` first. */
export async function editIssue(client: JiraClient, issueId: string, fields: Readonly<Record<string, Json>>, quiet: boolean): Promise<void> {
  const path = quiet ? route`/rest/api/3/issue/${issueId}?notifyUsers=false` : route`/rest/api/3/issue/${issueId}`;
  await client.write('PUT', path, { fields });
}

export async function setProperty(client: JiraClient, issueId: string, key: string, value: Json): Promise<void> {
  await client.write('PUT', route`/rest/api/3/issue/${issueId}/properties/${key}`, value);
}

export async function deleteProperty(client: JiraClient, issueId: string, key: string): Promise<void> {
  await client.write('DELETE', route`/rest/api/3/issue/${issueId}/properties/${key}`);
}

const Permissions = z.object({ permissions: z.record(z.string(), z.object({ havePermission: z.boolean().optional() })) });

/**
 * Whether the caller may edit without emailing watchers: that needs Administer Jira or Administer
 * Projects. Without it Jira "ignores the request", so Salvage asks first instead of finding out.
 */
export async function canEditQuietly(client: JiraClient, projectId: string): Promise<boolean> {
  try {
    const { permissions } = await client.get(
      route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=ADMINISTER,ADMINISTER_PROJECTS`,
      Permissions,
    );
    return Object.values(permissions).some((p) => p.havePermission === true);
  } catch (error) {
    if (error instanceof JiraError && (error.status === 403 || error.status === 404)) return false;
    throw error;
  }
}
