import { randomUUID } from 'node:crypto';
import { appClient, JiraRejection } from '../adapters/jira/client';
import { fetchIssuesById } from '../adapters/jira/issues';
import { canEditQuietly, deleteProperty, editIssue, setProperty } from '../adapters/jira/writes';
import { insertAudit } from '../adapters/store/repos';
import { cellId, countCells, countIssues, readCellStatuses, readIssueBatch, writeCells, type RunRecord } from '../adapters/store/run-repo';
import type { WriteMode } from '../core/apply/drift';
import { DONE_STATUS, planIssue, settle, writingCells, type FieldWrite, type IssueWrites, type StoredCell } from '../core/apply/issue-writes';
import { log } from '../core/log';
import { mappedFieldIds, propertyKeys } from '../core/mapping/validate';
import { summarize } from '../core/plan/counts';
import type { PlannedCell } from '../core/plan/plan';
import { redact } from '../core/redact';
import { loadContext, RunDataError, type Work } from './work';

export const BATCH_ISSUES = 25;

const refusal = (error: JiraRejection, text: string | undefined) => {
  const message = redact(text ?? error.general);
  return message === '' ? `HTTP ${error.status}` : `HTTP ${error.status}: ${message}`;
};

/** One edit for all fields. If Jira names the fields it won't take, the others are sent again without them. */
async function writeFields(mode: WriteMode, plan: IssueWrites, quiet: boolean): Promise<PlannedCell[]> {
  const results: PlannedCell[] = [];
  let open: FieldWrite[] = plan.fields;
  while (open.length > 0) {
    try {
      await editIssue(appClient, plan.issueId, Object.fromEntries(open.map((f) => [f.fieldId, f.value])), quiet);
      return [...results, ...open.map((f) => settle(f.cell, DONE_STATUS[mode], null))];
    } catch (error) {
      if (!(error instanceof JiraRejection)) throw error;
      const named = open.filter((f) => Object.hasOwn(error.byField, f.fieldId));
      const refused = named.length > 0 ? named : open;
      results.push(...refused.map((f) => settle(f.cell, 'FAILED', 'JIRA_REJECTED', refusal(error, error.byField[f.fieldId]))));
      open = open.filter((f) => !refused.includes(f));
    }
  }
  return results;
}

async function writeProperties(mode: WriteMode, plan: IssueWrites): Promise<PlannedCell[]> {
  const results: PlannedCell[] = [];
  for (const { key, value, cells } of plan.properties) {
    try {
      if (value === undefined) await deleteProperty(appClient, plan.issueId, key);
      else await setProperty(appClient, plan.issueId, key, value);
      results.push(...cells.map((cell) => settle(cell, DONE_STATUS[mode], null)));
    } catch (error) {
      if (!(error instanceof JiraRejection)) throw error;
      results.push(...cells.map((cell) => settle(cell, 'FAILED', 'JIRA_REJECTED', refusal(error, undefined))));
    }
  }
  return results;
}

function byIssue(cells: readonly StoredCell[]): Map<string, StoredCell[]> {
  const groups = new Map<string, StoredCell[]>();
  for (const cell of cells) {
    const group = groups.get(cell.issueId);
    if (group === undefined) groups.set(cell.issueId, [cell]);
    else group.push(cell);
  }
  return groups;
}

/**
 * APPLY (SPEC §6) and ROLLBACK (§7). Per batch: read the current values, settle what drifted, store the
 * snapshot marked WRITING, write to Jira, then store the results. If it stops between the last two, the
 * next attempt finds the WRITING cells and compares them with Jira instead of writing blindly.
 */
export async function writeWork(run: RunRecord, mode: WriteMode): Promise<Work> {
  const source = run.parentRunId;
  if (source === null) throw new RunDataError('no earlier run');
  const ctx = await loadContext(run);
  const quietIn = new Map<string, boolean>();

  async function isQuiet(projectId: string): Promise<boolean> {
    const known = quietIn.get(projectId);
    if (known !== undefined) return known;
    const quiet = await canEditQuietly(appClient, projectId);
    quietIn.set(projectId, quiet);
    if (!quiet) {
      // SPEC §6: go on with notifications, and say so.
      log('run_notifies_watchers', { runId: run.id });
      await insertAudit({ id: randomUUID(), at: new Date(), actor: 'salvage', action: 'RUN_WARNING', jobId: run.jobId, runId: run.id, details: { code: 'WATCHERS_NOTIFIED', projectId } });
    }
    return quiet;
  }

  return {
    async step(cursor) {
      const batch = await readIssueBatch(source, mode, cursor, BATCH_ISSUES);
      if (batch === null) return null;
      const ids = [...new Set(batch.cells.map((c) => c.issueId))];
      const [statuses, issues] = await Promise.all([
        readCellStatuses(run.id, ids),
        fetchIssuesById(appClient, ids, mappedFieldIds(ctx.mapping), propertyKeys(ctx.mapping)),
      ]);
      // OK means WRITING here. Any other stored status is final.
      const open = batch.cells.filter((c) => (statuses.get(cellId(c)) ?? 'OK') === 'OK');
      const plans = [...byIssue(open)].map(([id, cells]) => planIssue(mode, ctx, id, cells, issues.get(id) ?? null, (c) => statuses.has(cellId(c))));
      for (const plan of plans) if (plan.projectId !== null && plan.fields.length > 0) await isQuiet(plan.projectId);
      await writeCells(run.id, plans.flatMap((p) => [...p.settled, ...writingCells(p)]));

      const results = await Promise.allSettled(
        plans.map(async (plan) => [
          ...(await writeFields(mode, plan, quietIn.get(plan.projectId ?? '') ?? false)),
          ...(await writeProperties(mode, plan)),
        ]),
      );
      await writeCells(run.id, results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
      const failed = results.find((r) => r.status === 'rejected');
      if (failed !== undefined) throw failed.reason;
      return { cursor: batch.lastRow, count: batch.cells.length };
    },
    async finish() {
      return summarize(await countCells(run.id), await countIssues(run.id, DONE_STATUS[mode]));
    },
  };
}
