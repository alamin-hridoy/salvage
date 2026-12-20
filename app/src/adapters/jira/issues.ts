import { route } from '@forge/api';
import { z } from 'zod';
import type { Json } from '../../core/json';
import type { IssueState } from '../../core/plan/plan';
import { JiraError, type JiraClient } from './client';

/** Read-only issue access (FORGE-NOTES V9). Writes live in writes.ts. */

/** Also works for fields with several values, such as labels; larger requests don't. */
export const BULK_FETCH_ISSUES = 100;

const JsonValue = z.json() as z.ZodType<Json>;
const Issue = z.object({
  id: z.string(),
  key: z.string(),
  fields: z
    .object({ project: z.object({ id: z.string() }), issuetype: z.object({ id: z.string() }) })
    .catchall(JsonValue),
  properties: z.record(z.string(), JsonValue).optional(),
});
const BulkFetch = z.object({ issues: z.array(Issue), issueErrors: z.array(z.unknown()).optional() });

const toState = (issue: z.infer<typeof Issue>): IssueState => ({
  id: issue.id,
  key: issue.key,
  projectId: issue.fields.project.id,
  issueTypeId: issue.fields.issuetype.id,
  fields: issue.fields,
  properties: issue.properties ?? {},
});

export class IncompleteReadError extends Error {
  readonly code = 'ISSUES_INCOMPLETE';
}

/**
 * Current values for the given keys. A key that isn't in the result doesn't exist or isn't visible.
 * Moved issues come back under their new key, so leftovers are looked up one by one.
 */
export async function fetchIssues(
  client: JiraClient,
  keys: readonly string[],
  fieldIds: readonly string[],
  propertyKeys: readonly string[],
): Promise<Map<string, IssueState>> {
  const found = new Map<string, IssueState>();
  const fields = ['project', 'issuetype', ...fieldIds];
  const chunks = Array.from({ length: Math.ceil(keys.length / BULK_FETCH_ISSUES) }, (_, i) =>
    keys.slice(i * BULK_FETCH_ISSUES, (i + 1) * BULK_FETCH_ISSUES),
  );
  await Promise.all(
    chunks.map(async (chunk) => {
      const result = await client.post(
        route`/rest/api/3/issue/bulkfetch`,
        { issueIdsOrKeys: chunk, fields, properties: propertyKeys },
        BulkFetch,
      );
      // Jira lists issues it failed to read here. Treating them as missing would report a wrong error.
      if ((result.issueErrors ?? []).length > 0) throw new IncompleteReadError('Jira returned some issues with errors');
      const wanted = new Set(chunk);
      let moved = 0;
      for (const issue of result.issues) {
        const key = issue.key.toUpperCase();
        if (wanted.has(key)) found.set(key, toState(issue));
        else moved += 1;
      }
      if (moved === 0) return;
      const missing = chunk.filter((key) => !found.has(key));
      await Promise.all(
        missing.map(async (key) => {
          const issue = await fetchOne(client, key, fields, propertyKeys);
          if (issue !== null) found.set(key, issue);
        }),
      );
    }),
  );
  return found;
}

/** Current values by issue ID. An ID survives a move, so a missing one is deleted or not visible. */
export async function fetchIssuesById(
  client: JiraClient,
  ids: readonly string[],
  fieldIds: readonly string[],
  propertyKeys: readonly string[],
): Promise<Map<string, IssueState>> {
  if (ids.length > BULK_FETCH_ISSUES) throw new RangeError('too many issues for one call');
  const result = await client.post(
    route`/rest/api/3/issue/bulkfetch`,
    { issueIdsOrKeys: ids, fields: ['project', 'issuetype', ...fieldIds], properties: propertyKeys },
    BulkFetch,
  );
  if ((result.issueErrors ?? []).length > 0) throw new IncompleteReadError('Jira returned some issues with errors');
  return new Map(result.issues.map((issue) => [issue.id, toState(issue)]));
}

async function fetchOne(client: JiraClient, key: string, fields: readonly string[], properties: readonly string[]): Promise<IssueState | null> {
  try {
    const issue = await client.get(
      route`/rest/api/3/issue/${key}?fields=${fields.join(',')}&properties=${properties.join(',')}`,
      Issue,
    );
    return toState(issue);
  } catch (error) {
    if (error instanceof JiraError && error.status === 404) return null;
    throw error;
  }
}
