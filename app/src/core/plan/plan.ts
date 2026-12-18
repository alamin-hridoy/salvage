import { allOptions, contextFor, type FieldOption, type FieldSnapshot } from '../fields/field';
import type { Json } from '../json';
import { locate } from '../locate/locator';
import { lookupKey, type LookupKind } from '../lookups/lookup';
import type { Mapping, MappingTarget } from '../mapping/schema';
import { emailFor, transformCell, type TransformResult, type UserLookup } from '../transform/transform';
import type { CellCode, CellStatus } from './codes';
import { displayField, displayJson, normalizeField, valueKey, type ValueKind } from './normalize';
import { propertyAfter, propertyBefore } from './property';

export interface SourceRow {
  rowNo: number;
  cells: readonly string[];
}

export interface IssueState {
  id: string;
  key: string;
  projectId: string;
  issueTypeId: string;
  fields: Readonly<Record<string, Json>>;
  properties: Readonly<Record<string, Json>>;
}

/** Everything the planner knows about Jira, loaded beforehand by the adapters. */
export interface JiraState {
  issue: (key: string) => IssueState | null;
  user: (email: string) => UserLookup;
}

export type LookupMaps = Readonly<Record<LookupKind, ReadonlyMap<string, string>>>;

export interface PlanContext {
  header: readonly string[];
  mapping: Mapping;
  fields: ReadonlyMap<string, FieldSnapshot>;
}

export interface PlannedCell {
  rowNo: number;
  targetIdx: number;
  issueId: string | null;
  issueKey: string | null;
  status: CellStatus;
  code: CellCode | null;
  detail: string | null;
  /** Write form. `undefined` = absent (issue property) or not worked out. Set only on OK and ALREADY_EQUAL cells. */
  before: Json | undefined;
  after: Json | undefined;
  beforeText: string | null;
  afterText: string | null;
  /** Equal for equal values; used to compare duplicate rows. Null when the cell won't be written. */
  afterKey: string | null;
}

function columnReader(header: readonly string[]): (row: SourceRow, column: string) => string {
  const index = new Map(header.map((name, i) => [name, i]));
  return (row, column) => row.cells[index.get(column) ?? -1] ?? '';
}

/** Lookup-map keys a batch needs, so the runner loads only those entries. */
export function lookupKeysNeeded(ctx: PlanContext, rows: readonly SourceRow[]): Record<LookupKind, string[]> {
  const read = columnReader(ctx.header);
  const needed = { issueIdMap: new Set<string>(), userMap: new Set<string>() };
  const { locator, targets } = ctx.mapping;
  for (const row of rows) {
    if (locator.mode === 'dcIssueId') needed.issueIdMap.add(lookupKey('issueIdMap', read(row, locator.column)));
    for (const { column, transform } of targets) {
      if (column !== null && (transform.type === 'issueRef' || transform.type === 'user')) {
        needed[transform.lookup].add(lookupKey(transform.lookup, read(row, column)));
      }
    }
  }
  const keys = (set: Set<string>) => [...set].filter((key) => key !== '');
  return { issueIdMap: keys(needed.issueIdMap), userMap: keys(needed.userMap) };
}

/** Issues and people a batch needs from Jira, once its lookup entries are loaded. */
export function jiraRefsNeeded(ctx: PlanContext, rows: readonly SourceRow[], lookups: LookupMaps): { issueKeys: string[]; emails: string[] } {
  const read = columnReader(ctx.header);
  const issueKeys = new Set<string>();
  const emails = new Set<string>();
  for (const row of rows) {
    const located = locate(ctx.mapping.locator, read(row, ctx.mapping.locator.column), lookups.issueIdMap);
    if (located.ok) issueKeys.add(located.issueKey);
    for (const { column, transform } of ctx.mapping.targets) {
      const email = column !== null && transform.type === 'user' ? emailFor(read(row, column), lookups.userMap) : null;
      if (email !== null) emails.add(email);
    }
  }
  return { issueKeys: [...issueKeys], emails: [...emails] };
}

interface TargetOnIssue {
  kind: ValueKind;
  /** Null when the field doesn't apply to the issue's project or issue type. */
  options: readonly FieldOption[];
  inContext: boolean;
}

function targetOnIssue(target: MappingTarget, ctx: PlanContext, issue: IssueState): TargetOnIssue {
  if (target.target.kind === 'property') return { kind: 'property', options: [], inContext: true };
  const field = ctx.fields.get(target.target.fieldId);
  if (field === undefined) throw new Error('FIELD_SNAPSHOT_MISSING');
  if (field.contexts === null) return { kind: field.kind, options: [], inContext: true };
  const context = contextFor(field.contexts, issue.projectId, issue.issueTypeId);
  // Out of context, the value is still checked against every option, so a bad value is reported first.
  return { kind: field.kind, options: context?.options ?? allOptions(field.contexts), inContext: context !== null };
}

/** Compares the wanted value with the issue and fills in status, before and after. */
function compare(target: MappingTarget, kind: ValueKind, issue: IssueState, result: Extract<TransformResult, { ok: true }> | null) {
  let before: Json | undefined;
  let after: Json | undefined;
  let beforeText: string;
  let afterText = result?.text ?? '';
  if (target.target.kind === 'property') {
    const current = Object.hasOwn(issue.properties, target.target.propertyKey) ? issue.properties[target.target.propertyKey] : undefined;
    before = propertyBefore(target.target, current);
    after = propertyAfter(target.target, current, result?.value);
    beforeText = displayJson(before);
  } else {
    const fieldKind = kind as Exclude<ValueKind, 'property'>;
    const raw = issue.fields[target.target.fieldId];
    before = normalizeField(fieldKind, raw);
    after = normalizeField(fieldKind, result?.value ?? null);
    beforeText = displayField(fieldKind, raw);
    if (target.transform.type === 'labels' && target.transform.labelsMode !== 'replace' && result !== null && Array.isArray(before) && Array.isArray(after)) {
      after = [...new Set([...before, ...after])];
      afterText = displayJson(after);
    }
  }
  const afterKey = valueKey(kind, after);
  const equal = afterKey === valueKey(kind, before);
  return {
    status: equal ? ('NOOP' as const) : ('OK' as const),
    code: equal ? ('ALREADY_EQUAL' as const) : null,
    before,
    after,
    beforeText,
    afterText,
    afterKey,
  };
}

const EMPTY = { before: undefined, after: undefined, beforeText: null, afterText: null, afterKey: null };

/**
 * Plans one batch of rows (SPEC §5), in the rule order of fixtures/README.md: locator, empty cell,
 * transform, field context, then comparison. Duplicates are marked later, over the whole run.
 */
export function planRows(ctx: PlanContext, rows: readonly SourceRow[], lookups: LookupMaps, jira: JiraState): PlannedCell[] {
  const read = columnReader(ctx.header);
  const { locator, targets, emptyCell } = ctx.mapping;
  return rows.flatMap((row) => {
    const located = locate(locator, read(row, locator.column), lookups.issueIdMap);
    const issue = located.ok ? jira.issue(located.issueKey) : null;
    return targets.map((target, targetIdx): PlannedCell => {
      const base = {
        rowNo: row.rowNo,
        targetIdx,
        issueId: issue?.id ?? null,
        issueKey: issue?.key ?? (located.ok ? located.issueKey : null),
        detail: null,
        ...EMPTY,
      };
      if (!located.ok) return { ...base, status: 'ERROR', code: located.code, detail: located.detail };
      if (issue === null) {
        return { ...base, status: 'ERROR', code: 'ISSUE_NOT_FOUND', detail: 'The issue doesn’t exist, or Salvage can’t see it.' };
      }
      const raw = target.column === null ? null : read(row, target.column);
      const empty = raw !== null && raw.trim() === '';
      if (empty && emptyCell === 'skip') return { ...base, status: 'SKIP', code: null };

      const { kind, options, inContext } = targetOnIssue(target, ctx, issue);
      let result: Extract<TransformResult, { ok: true }> | null = null;
      if (!empty) {
        const transformed = transformCell(target.transform, raw ?? '', { kind, options, ...lookups, user: jira.user });
        if (!transformed.ok) return { ...base, status: 'ERROR', code: transformed.code, detail: transformed.detail };
        result = transformed;
      }
      if (!inContext) {
        return { ...base, status: 'ERROR', code: 'FIELD_NOT_IN_CONTEXT', detail: 'The field doesn’t apply to this issue’s project or issue type.' };
      }
      return { ...base, ...compare(target, kind, issue, result) };
    });
  });
}
