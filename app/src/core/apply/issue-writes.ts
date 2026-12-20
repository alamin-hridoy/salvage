import type { FieldSnapshot } from '../fields/field';
import type { Json } from '../json';
import type { Mapping, MappingTarget } from '../mapping/schema';
import type { CellCode, CellStatus } from '../plan/codes';
import { normalizeField, type ValueKind } from '../plan/normalize';
import type { IssueState, PlannedCell } from '../plan/plan';
import { propertyBefore, writesPathOnly } from '../plan/property';
import { isErasedUser } from '../privacy/accounts';
import { judge, type WriteMode } from './drift';
import { composeProperty, pathBlocked, type PropertyChange } from './property-write';

/** A cell of the earlier run (the dry run for APPLY, the apply run for ROLLBACK). */
export interface StoredCell {
  rowNo: number;
  targetIdx: number;
  issueId: string;
  issueKey: string | null;
  before: Json | undefined;
  after: Json | undefined;
  beforeText: string | null;
  afterText: string | null;
}

export interface WriteContext {
  mapping: Mapping;
  fields: ReadonlyMap<string, FieldSnapshot>;
}

export interface FieldWrite {
  fieldId: string;
  value: Json;
  cell: PlannedCell;
}

export interface PropertyWrite {
  key: string;
  /** Undefined deletes the property. */
  value: Json | undefined;
  cells: PlannedCell[];
}

export interface IssueWrites {
  issueId: string;
  projectId: string | null;
  /** Cells that need no request: drift, or nothing left to do. */
  settled: PlannedCell[];
  fields: FieldWrite[];
  properties: PropertyWrite[];
}

export const DONE_STATUS = { APPLY: 'APPLIED', ROLLBACK: 'ROLLED_BACK' } as const satisfies Record<WriteMode, CellStatus>;

export const settle = (cell: PlannedCell, status: CellStatus, code: CellCode | null, detail: string | null = null): PlannedCell => ({
  ...cell,
  status,
  code,
  detail,
});

/** What this run does to the cell. A rollback is the earlier run's change in reverse. */
function toWrite(mode: WriteMode, c: StoredCell): PlannedCell {
  const forward = mode === 'APPLY';
  return {
    rowNo: c.rowNo,
    targetIdx: c.targetIdx,
    issueId: c.issueId,
    issueKey: c.issueKey,
    status: 'OK',
    code: 'WRITING',
    detail: null,
    before: forward ? c.before : c.after,
    after: forward ? c.after : c.before,
    beforeText: forward ? c.beforeText : c.afterText,
    afterText: forward ? c.afterText : c.beforeText,
    afterKey: null,
  };
}

function readTarget({ target }: MappingTarget, fields: WriteContext['fields'], issue: IssueState): { kind: ValueKind; current: Json | undefined } {
  if (target.kind === 'property') {
    const whole = Object.hasOwn(issue.properties, target.propertyKey) ? issue.properties[target.propertyKey] : undefined;
    return { kind: 'property', current: propertyBefore(target, whole) };
  }
  const field = fields.get(target.fieldId);
  if (field === undefined) throw new Error('FIELD_SNAPSHOT_MISSING');
  return { kind: field.kind, current: normalizeField(field.kind, issue.fields[target.fieldId]) };
}

/**
 * Decides every cell of one issue against its current values, and groups the rest into requests: one
 * edit for all fields, then one per property. `resumed` says which cells this run was already writing.
 */
export function planIssue(
  mode: WriteMode,
  ctx: WriteContext,
  issueId: string,
  stored: readonly StoredCell[],
  issue: IssueState | null,
  resumed: (cell: StoredCell) => boolean,
): IssueWrites {
  const plan: IssueWrites = { issueId, projectId: issue?.projectId ?? null, settled: [], fields: [], properties: [] };
  const changes = new Map<string, { changes: PropertyChange[]; cells: PlannedCell[] }>();
  for (const source of stored) {
    const cell = toWrite(mode, source);
    if (issue === null) {
      plan.settled.push(settle(cell, 'FAILED', 'ISSUE_NOT_FOUND'));
      continue;
    }
    const mapped = ctx.mapping.targets[source.targetIdx];
    if (mapped === undefined) throw new Error('TARGET_MISSING');
    const { kind, current } = readTarget(mapped, ctx.fields, issue);
    const verdict = judge(mode, kind, { current, expected: cell.before, wanted: cell.after }, resumed(source));
    if (verdict === 'DRIFT') {
      plan.settled.push(settle(cell, 'DRIFT', mode === 'APPLY' ? 'CHANGED_AFTER_DRY_RUN' : 'CHANGED_AFTER_APPLY'));
    } else if (verdict === 'ALREADY_WRITTEN') {
      plan.settled.push(settle(cell, DONE_STATUS[mode], null));
    } else if (verdict === 'ALREADY_EQUAL') {
      plan.settled.push(settle(cell, 'NOOP', 'ALREADY_EQUAL'));
    } else if (isErasedUser(cell.after)) {
      plan.settled.push(settle(cell, 'FAILED', 'ACCOUNT_CLOSED'));
    } else if (mapped.target.kind === 'field') {
      // The snapshot is the value read just now, not the dry run's copy (SPEC §6).
      plan.fields.push({ fieldId: mapped.target.fieldId, value: cell.after ?? null, cell: { ...cell, before: current } });
    } else {
      const { target } = mapped;
      if (writesPathOnly(target) && pathBlocked(issue.properties[target.propertyKey], target.path)) {
        plan.settled.push(settle(cell, 'FAILED', 'PROPERTY_NOT_OBJECT'));
        continue;
      }
      const group = changes.get(target.propertyKey) ?? { changes: [], cells: [] };
      group.changes.push({ target, value: cell.after });
      group.cells.push({ ...cell, before: current });
      changes.set(target.propertyKey, group);
    }
  }
  for (const [key, group] of changes) {
    plan.properties.push({ key, value: composeProperty(issue?.properties[key], group.changes), cells: group.cells });
  }
  return plan;
}

/** Every cell the plan will send to Jira, marked WRITING. Stored before the first request. */
export const writingCells = (plan: IssueWrites): PlannedCell[] => [...plan.fields.map((f) => f.cell), ...plan.properties.flatMap((p) => p.cells)];
