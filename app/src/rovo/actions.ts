import type { z } from 'zod';
import { actorAccountId } from '../core/auth/context';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import { DraftInput, FieldsInput, ImportInput, inputHelp, NoInput, OptionsInput, RecipeActionInput, ReportInput } from '../core/rovo/inputs';
import { buildRecipe } from '../core/recipes/build';
import { parseRecipe } from '../core/recipes/params';
import { draftReply, fieldsReply, importsReply, NOT_JSON_REPLY, optionsReply, profileReply, progressReply, readMappingText, recipeProblemsReply, recipeReply, reportReply, startedReply } from '../core/rovo/replies';
import { guard } from '../guard';
import { startDryRun } from '../services/dry-run';
import { ResolverFailure } from '../services/failure';
import { requireJob, type Caller } from '../services/jobs';
import { fieldOptions, mappingOverview, saveDraftFor, siteFields } from '../services/mapping';
import { buildReport, importsWithRuns, latestDryRun, requireRun, summary } from '../services/report';
import { failureText } from './failure-text';

/**
 * The Rovo agent's actions (ADR-003). They read, save a DRAFT mapping and start a dry run. None can
 * approve a mapping, apply or roll back, and test/write-access.test.ts keeps it that way.
 */

export const ADMIN_ONLY_REPLY = 'Salvage actions are available to Jira administrators only.';
export const NOT_READY_REPLY = 'Salvage is still setting up its storage. Try again in a minute.';

type Action = (payload: unknown, context: unknown) => Promise<string>;

/** Runs the shared guard, checks the inputs, then the action. Identity comes from `context`, never from inputs. */
function guardedAction<S extends z.ZodType>(entry: string, schema: S, body: (input: z.infer<S>, caller: Caller) => Promise<string>): Action {
  return async (payload, context) => {
    const accountId = actorAccountId(context);
    log('action_invoked', { entry, hasAccountId: accountId !== null });
    const outcome = await guard(entry);
    if (outcome === 'forbidden') return ADMIN_ONLY_REPLY;
    if (outcome === 'not_ready') return NOT_READY_REPLY;
    const input = schema.safeParse(payload ?? {});
    if (!input.success) {
      log('action_refused', { entry, code: 'INVALID_INPUT' });
      return inputHelp(input.error);
    }
    try {
      return await body(input.data, { accountId: accountId ?? 'unknown', source: 'rovo' });
    } catch (error) {
      if (error instanceof ResolverFailure) log('action_refused', { entry, code: error.error });
      else log('action_failed', { entry, code: errorCode(error) });
      return failureText(error);
    }
  };
}

export const listImports = guardedAction('list-imports', NoInput, async () => importsReply(await importsWithRuns()));

export const getImportProfile = guardedAction('get-import-profile', ImportInput, async ({ jobId }) => {
  const job = await requireJob(jobId);
  return profileReply({ jobId, jobName: job.name, ...(await mappingOverview(job)) });
});

export const listJiraFields = guardedAction('list-jira-fields', FieldsInput, async ({ search }) => fieldsReply(await siteFields(), search));

export const getFieldOptions = guardedAction('get-field-options', OptionsInput, async ({ fieldId }) => optionsReply(fieldId, await fieldOptions(fieldId)));

export const saveDraftMapping = guardedAction('save-draft-mapping', DraftInput, async ({ jobId, mappingJson }, caller) => {
  const job = await requireJob(jobId);
  const mapping = readMappingText(mappingJson);
  if (mapping === undefined) return NOT_JSON_REPLY;
  return draftReply(await saveDraftFor(job, mapping, caller), mapping);
});

export const runDryRun = guardedAction('run-dry-run', ImportInput, async ({ jobId }, caller) => {
  const { runId } = await startDryRun(await requireJob(jobId), caller);
  return startedReply(runId);
});

const NO_DRY_RUN = 'There’s no dry run yet. It needs an approved mapping; then run-dry-run can start one.';
const NOT_A_DRY_RUN = 'That run isn’t a dry run. Leave out runId to get the latest dry run.';

export const getDryRunReport = guardedAction('get-dry-run-report', ReportInput, async ({ jobId, runId }) => {
  const run = runId !== undefined ? await requireRun(runId) : await latestDryRun(jobId === undefined ? null : (await requireJob(jobId)).id);
  if (run === null) return NO_DRY_RUN;
  if (run.kind !== 'DRY_RUN') return NOT_A_DRY_RUN;
  if (run.status === 'QUEUED' || run.status === 'RUNNING') return progressReply(summary(run, (await requireJob(run.jobId)).name));
  return reportReply(await buildReport(run));
});

/** Only writes text: Salvage has no connection to the Data Center database. */
export const generateExportSql = guardedAction('generate-export-sql', RecipeActionInput, (input) => {
  const parsed = parseRecipe({
    kind: input.recipe,
    dialect: input.database,
    fieldNames: input.fieldNames ?? '',
    projectKeys: input.projectKeys ?? '',
    keyRenames: input.keyRenames ?? '',
    includeInactive: input.includeInactiveUsers ?? false,
    pluginKey: input.pluginKey ?? '',
    propertyKey: input.propertyKey ?? '',
  });
  return Promise.resolve(parsed.ok ? recipeReply(parsed.recipe, buildRecipe(parsed.recipe, new Date().toISOString().slice(0, 10))) : recipeProblemsReply(parsed.problems));
});

/** Every action handler by its manifest key. The guard table test iterates this map. */
export const actionHandlers: Readonly<Record<string, Action>> = {
  'list-imports': listImports,
  'get-import-profile': getImportProfile,
  'list-jira-fields': listJiraFields,
  'get-field-options': getFieldOptions,
  'save-draft-mapping': saveDraftMapping,
  'run-dry-run': runDryRun,
  'get-dry-run-report': getDryRunReport,
  'generate-export-sql': generateExportSql,
};
