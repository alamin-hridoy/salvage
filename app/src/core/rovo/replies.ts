import type { Profile } from '../csv/profile';
import { truncate } from '../csv/limits';
import type { FieldOption, SiteField } from '../fields/field';
import type { LookupKind } from '../lookups/lookup';
import { describeIssue } from '../mapping/issue-text';
import type { Mapping } from '../mapping/schema';
import type { Suggestion } from '../mapping/suggest';
import type { MappingIssue } from '../mapping/validate';
import type { RunCounts } from '../plan/counts';
import { DIALECT_NAMES, exportTips, RECIPES } from '../recipes/describe';
import type { RecipeInput } from '../recipes/params';
import { redact } from '../redact';
import { fitMost, fits } from './fit';

/**
 * What each Rovo action answers: short JSON under 8 KB. Cell values appear only under `samples`,
 * `values` and `examples`, cut to 50 characters with emails masked. The prompt names those keys as
 * untrusted data (05-SECURITY T2), so don't put a cell value anywhere else. A saved mapping can hold
 * old values in its option map; the prompt calls mappings and names data as well.
 */
const VALUE_LENGTH = 50;
const NAME_LENGTH = 80;
const value = (text: string) => redact(text, VALUE_LENGTH);
const name = (text: string) => redact(text, NAME_LENGTH);

export const WHERE = 'Jira settings > Apps > Salvage';

export interface RunInfo {
  id: string;
  jobId: string;
  jobName: string | null;
  kind: string;
  status: string;
  rowCount: number;
  cursorRow: number;
  counts: RunCounts | null;
  errorCode: string | null;
  startedAt: string;
}

export interface ImportInfo {
  job: { id: string; name: string; status: string; fileName: string; rowCount: number; mappingState: string | null; createdAt: Date };
  lastRun: RunInfo | null;
}

/** list-imports: newest first. */
export function importsReply(imports: readonly ImportInfo[]): string {
  if (imports.length === 0) return JSON.stringify({ imports: [], note: `No imports yet. An admin uploads a CSV file in ${WHERE}.` });
  return fitMost(imports.length, (count) => ({
    total: imports.length,
    shown: count,
    imports: imports.slice(0, count).map(({ job, lastRun }) => ({
      jobId: job.id,
      name: name(job.name),
      file: name(job.fileName),
      upload: job.status === 'NEW' ? 'not finished' : 'finished',
      rows: job.rowCount,
      mapping: job.mappingState ?? 'none',
      created: job.createdAt.toISOString(),
      lastRun:
        lastRun === null
          ? null
          : { runId: lastRun.id, kind: lastRun.kind, status: lastRun.status, cellsByStatus: lastRun.counts?.byStatus ?? null, problemsByCode: lastRun.counts?.problemsByCode ?? null },
    })),
  }));
}

export interface ProfileInfo {
  jobId: string;
  jobName: string;
  profile: Profile;
  lookups: Readonly<Record<LookupKind, number>>;
  current: { state: string; mapping: Mapping } | null;
  suggestion: Suggestion | null;
}

/** get-import-profile: the columns, plus the stored mapping or a suggestion to start from. */
export function profileReply({ jobId, jobName, profile, lookups, current, suggestion }: ProfileInfo): string {
  const build = (columns: number, examples: number, withMapping: boolean) => ({
    jobId,
    name: name(jobName),
    rows: profile.rowCount,
    totalColumns: profile.columns.length,
    shownColumns: columns,
    lookupMapEntries: lookups,
    columns: profile.columns.slice(0, columns).map((c) => ({
      // Exact, not shortened: the mapping has to name the column exactly.
      name: c.name,
      type: c.type,
      ...(c.dateFormat === null ? {} : { dateFormat: c.dateFormat, dayMonthUnclear: c.dateFormatAmbiguous }),
      emptyRows: c.emptyCount,
      distinct: c.distinctCount,
      values: c.top.slice(0, examples).map((t) => ({ value: value(t.value), rows: t.count })),
      // With this few different values, `values` already has them all.
      ...(c.distinctCount <= examples ? {} : { samples: c.samples.slice(0, examples).map(value) }),
    })),
    mappingState: current?.state ?? 'none',
    ...(withMapping
      ? current !== null
        ? { currentMapping: current.mapping }
        : { suggestedMapping: { version: 1, locator: suggestion?.locator ?? null, emptyCell: 'skip', targets: suggestion?.targets ?? [] } }
      : { note: `This import is too wide to show its mapping here. The admin can see it in ${WHERE}.` }),
  });
  for (const examples of [5, 3, 1, 0]) {
    const reply = build(profile.columns.length, examples, true);
    if (fits(reply)) return JSON.stringify(reply);
  }
  return fitMost(profile.columns.length, (count) => build(count, 1, false));
}

/** list-jira-fields: fields Salvage can write first. */
export function fieldsReply(fields: readonly SiteField[], search: string | undefined): string {
  const wanted = search?.toLowerCase() ?? '';
  const found = fields.filter((f) => f.name.toLowerCase().includes(wanted) || f.id.toLowerCase() === wanted);
  const sorted = [...found.filter((f) => f.kind !== null), ...found.filter((f) => f.kind === null)];
  return fitMost(sorted.length, (count) => ({
    total: sorted.length,
    shown: count,
    fields: sorted.slice(0, count).map((f) => ({ id: f.id, name: truncate(f.name, NAME_LENGTH), type: f.kind ?? f.typeName, supported: f.kind !== null })),
    ...(count < sorted.length ? { note: 'Not all fields fit. Use search with part of a field name.' } : {}),
  }));
}

export const MAX_OPTIONS = 200;

/** get-field-options. Values are exact, because an option map has to name them exactly. */
export function optionsReply(fieldId: string, options: readonly FieldOption[]): string {
  const enabled = options.filter((o) => !o.disabled);
  if (options.length === 0) return JSON.stringify({ fieldId, total: 0, values: [], note: 'This field has no options to choose from.' });
  return fitMost(Math.min(enabled.length, MAX_OPTIONS), (count) => ({
    fieldId,
    total: enabled.length,
    shown: count,
    disabled: options.length - enabled.length,
    values: enabled.slice(0, count).map((o) => o.value),
  }));
}

/** The mapping text as JSON, or undefined if it isn't JSON. */
export function readMappingText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export const NOT_JSON_REPLY = JSON.stringify({ saved: false, problems: [{ where: 'mapping', message: 'mappingJson isn’t valid JSON. Send only the JSON text, without a code block around it.' }] });

const clearsEmptyCells = (mapping: unknown) => typeof mapping === 'object' && mapping !== null && 'emptyCell' in mapping && mapping.emptyCell === 'clear';
const position = (target: number) => `targets[${target}]`;

/** save-draft-mapping: every problem with its place in the JSON, or what the admin has to do next. */
export function draftReply(result: { saved: true } | { saved: false; issues: readonly MappingIssue[] }, mapping: unknown): string {
  if (!result.saved) {
    const { issues } = result;
    return fitMost(issues.length, (count) => ({
      saved: false,
      totalProblems: issues.length,
      problems: issues.slice(0, count).map((issue) => ({
        where: issue.code === 'SCHEMA' && issue.path !== '' ? truncate(issue.path, NAME_LENGTH) : issue.target === null ? 'mapping' : position(issue.target),
        code: issue.code,
        message: describeIssue(issue, position),
        ...(issue.code === 'INCOMPATIBLE_TRANSFORM' ? { allowedTransforms: issue.allowed } : {}),
      })),
    }));
  }
  return JSON.stringify({
    saved: true,
    state: 'DRAFT',
    next: `Nothing has changed in Jira. An admin has to review and approve this mapping in ${WHERE} before a dry run can start.`,
    ...(clearsEmptyCells(mapping) ? { warning: 'emptyCell is "clear": every empty cell will delete the value that is in Jira now. Point this out to the admin.' } : {}),
  });
}

export function startedReply(runId: string): string {
  return JSON.stringify({ started: true, runId, next: 'A dry run only reads. Nothing changes in Jira. Call get-dry-run-report with this runId to see the result.' });
}

export interface ReportInfo {
  run: RunInfo;
  targets: readonly { column: string | null; label: string }[];
  problems: readonly {
    status: string;
    code: string;
    count: number;
    hint: string;
    examples: readonly { rowNo: number; issueKey: string | null; targetIdx: number; detail: string | null }[];
  }[];
}

const runFacts = (run: RunInfo) => ({
  runId: run.id,
  jobId: run.jobId,
  import: run.jobName === null ? null : name(run.jobName),
  status: run.status,
  started: run.startedAt,
});

/** get-dry-run-report while the run is still going: no totals yet. */
export function progressReply(run: RunInfo): string {
  return JSON.stringify({ ...runFacts(run), rowsDone: run.cursorRow, rows: run.rowCount, next: 'The dry run isn’t finished. Ask again in a moment.' });
}

/** get-dry-run-report: totals, then problems by code with the fix and a few examples. */
export function reportReply({ run, targets, problems }: ReportInfo): string {
  const build = (groups: number, examples: number) => ({
    ...runFacts(run),
    rows: run.rowCount,
    ...(run.errorCode === null ? {} : { stoppedBecause: run.errorCode }),
    issuesWithChanges: run.counts?.issuesWithChanges ?? null,
    cellsByStatus: run.counts?.byStatus ?? null,
    totalProblemGroups: problems.length,
    shownProblemGroups: groups,
    problems: problems.slice(0, groups).map((p) => ({
      code: p.code,
      status: p.status,
      cells: p.count,
      fix: p.hint,
      examples: p.examples.slice(0, examples).map((e) => {
        const target = targets[e.targetIdx];
        return {
          row: e.rowNo,
          issue: e.issueKey,
          column: target?.column == null ? null : truncate(target.column, NAME_LENGTH),
          target: target === undefined ? null : truncate(target.label, NAME_LENGTH),
          // A sentence from Salvage; the value quoted in it is already cut to 50 characters.
          detail: e.detail === null ? null : redact(e.detail),
        };
      }),
    })),
  });
  for (const examples of [3, 2, 1]) {
    const reply = build(problems.length, examples);
    if (fits(reply)) return JSON.stringify(reply);
  }
  return fitMost(problems.length, (count) => build(count, 1));
}

/** generate-export-sql: the script, or what's missing. */
export function recipeReply(recipe: RecipeInput, sql: string): string {
  const { name: title, next } = RECIPES[recipe.kind];
  const reply = { recipe: title, database: DIALECT_NAMES[recipe.dialect], sql, next, tips: exportTips(recipe.dialect) };
  if (fits(reply)) return JSON.stringify(reply);
  return JSON.stringify({ recipe: title, note: `This SQL is too long for a chat answer. Ask for fewer fields, or use the Recipes tab in ${WHERE}.` });
}

export const recipeProblemsReply = (problems: readonly string[]): string => JSON.stringify({ sql: null, problems });
