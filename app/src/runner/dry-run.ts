import { appClient } from '../adapters/jira/client';
import { fetchIssues } from '../adapters/jira/issues';
import { findUser } from '../adapters/jira/users';
import { countCells, countIssues, duplicateGroups, markGroup, readLookups, readRows, writeCells, type RunRecord } from '../adapters/store/run-repo';
import { mappedFieldIds, propertyKeys } from '../core/mapping/validate';
import { summarize } from '../core/plan/counts';
import { duplicateVerdict } from '../core/plan/duplicates';
import { jiraRefsNeeded, lookupKeysNeeded, planRows, type PlanContext, type SourceRow } from '../core/plan/plan';
import type { UserLookup } from '../core/transform/transform';
import { loadContext, type Work } from './work';

export const BATCH_ROWS = 500;

type UserCache = Map<string, UserLookup>;

async function planBatch(run: RunRecord, ctx: PlanContext, rows: readonly SourceRow[], users: UserCache): Promise<void> {
  const keys = lookupKeysNeeded(ctx, rows);
  const [issueIdMap, userMap] = await Promise.all([
    readLookups(run.jobId, 'issueIdMap', keys.issueIdMap),
    readLookups(run.jobId, 'userMap', keys.userMap),
  ]);
  const lookups = { issueIdMap, userMap };
  const refs = jiraRefsNeeded(ctx, rows, lookups);
  const newEmails = refs.emails.filter((email) => !users.has(email));
  const [issues] = await Promise.all([
    fetchIssues(appClient, refs.issueKeys, mappedFieldIds(ctx.mapping), propertyKeys(ctx.mapping)),
    ...newEmails.map(async (email) => users.set(email, await findUser(appClient, email))),
  ]);
  const cells = planRows(ctx, rows, lookups, {
    issue: (key) => issues.get(key) ?? null,
    user: (email) => users.get(email) ?? { kind: 'unknown' },
  });
  await writeCells(run.id, cells);
}

/** SPEC §5 step 2, over the whole run: duplicate rows can sit in different batches. */
async function markDuplicates(runId: string): Promise<void> {
  for (;;) {
    const groups = await duplicateGroups(runId);
    if (groups.length === 0) return;
    for (const group of groups) await markGroup(runId, group, duplicateVerdict(group));
  }
}

/** Plans every row (SPEC §5). Only reads from Jira. */
export async function dryRunWork(run: RunRecord): Promise<Work> {
  const ctx = await loadContext(run);
  const users: UserCache = new Map();
  return {
    async step(cursor) {
      const rows = await readRows(run.jobId, cursor, BATCH_ROWS);
      const last = rows.at(-1);
      if (last === undefined) return null;
      await planBatch(run, ctx, rows, users);
      return { cursor: last.rowNo, count: rows.length };
    },
    async finish() {
      await markDuplicates(run.id);
      return summarize(await countCells(run.id), await countIssues(run.id, 'OK'));
    },
  };
}
