import type { FieldKind } from '../fields/field';
import type { Locator, Mapping, MappingTarget, Target, Transform, TransformType } from './schema';

export const TRANSFORM_LABELS: Readonly<Record<TransformType, string>> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  datetime: 'Date and time',
  option: 'Option',
  labels: 'Labels',
  user: 'User',
  url: 'Web address',
  issueRef: 'Issue reference',
  boolean: 'Yes/no',
  json: 'JSON',
  constant: 'Fixed value',
};

export const FIELD_KIND_LABELS: Readonly<Record<FieldKind, string>> = {
  text: 'text',
  paragraph: 'paragraph',
  number: 'number',
  date: 'date',
  datetime: 'date and time',
  option: 'single choice',
  labels: 'labels',
  user: 'user',
  url: 'web address',
};

type Names = ReadonlyMap<string, string>;

export function describeTarget(target: Target, fieldNames: Names): string {
  if (target.kind === 'field') return fieldNames.get(target.fieldId) ?? target.fieldId;
  return `${target.propertyKey}${target.path === undefined ? '' : `.${target.path}`} (issue property${target.mode === 'replace' ? ', replaces the whole value' : ''})`;
}

function settings(transform: Transform): string[] {
  switch (transform.type) {
    case 'text':
      return transform.maxLength === undefined ? [] : [`at most ${transform.maxLength} characters`];
    case 'number':
      return [
        ...(transform.decimal === ',' ? ['decimal comma'] : []),
        ...(transform.thousands === undefined ? [] : [`thousands separator “${transform.thousands}”`]),
      ];
    case 'date':
      return [transform.format];
    case 'datetime':
      return [transform.format, transform.timezone];
    case 'option':
      return [...(transform.caseInsensitive === false ? ['exact case'] : []), ...Object.entries(transform.optionMap ?? {}).map(([from, to]) => `${from} → ${to}`)];
    case 'labels':
      return [`split on “${transform.delimiter ?? ';'}”`, transform.labelsMode === 'replace' ? 'replaces existing labels' : 'adds to existing labels'];
    case 'constant':
      return [`“${String(transform.value)}”`];
    default:
      return [];
  }
}

export function describeTransform(transform: Transform): string {
  const details = [...settings(transform), ...('trim' in transform && transform.trim === false ? ['keeps spaces at the ends'] : [])];
  return [TRANSFORM_LABELS[transform.type], ...details].join(', ');
}

export function describeLocator(locator: Locator): string {
  return locator.mode === 'issueKey' ? `${locator.column} (Cloud issue key)` : `${locator.column} (Data Center issue ID, through the issue ID map)`;
}

export interface MappingChange {
  change: 'added' | 'removed' | 'changed';
  what: string;
  /** New settings, or the old ones for a removed target. */
  now: string;
  was: string | null;
}

const targetId = (t: Target) => (t.kind === 'field' ? `f:${t.fieldId}` : `p:${t.propertyKey}:${t.path ?? ''}`);
const source = (t: MappingTarget) => (t.column === null ? describeTransform(t.transform) : `${t.column} (${describeTransform(t.transform)})`);

/** What approving changes, compared with the last approved mapping (05-SECURITY T3). No previous one = everything is new. */
export function diffMappings(before: Mapping | null, after: Mapping, fieldNames: Names): MappingChange[] {
  const changes: MappingChange[] = [];
  const compare = (what: string, was: string | null, now: string) => {
    if (was === null) changes.push({ change: 'added', what, now, was });
    else if (was !== now) changes.push({ change: 'changed', what, now, was });
  };
  const empty = (m: Mapping) => (m.emptyCell === 'clear' ? 'Clear the value in Jira' : 'Leave the value unchanged');
  compare('Finding the issue', before && describeLocator(before.locator), describeLocator(after.locator));
  compare('Empty cells', before && empty(before), empty(after));
  const old = new Map((before?.targets ?? []).map((t) => [targetId(t.target), t]));
  for (const entry of after.targets) {
    const was = old.get(targetId(entry.target));
    old.delete(targetId(entry.target));
    const label = describeTarget(entry.target, fieldNames);
    const mode = was && describeTarget(was.target, fieldNames) !== label ? `${describeTarget(was.target, fieldNames)}: ` : '';
    compare(label, was === undefined ? null : `${mode}${source(was)}`, source(entry));
  }
  for (const gone of old.values()) changes.push({ change: 'removed', what: describeTarget(gone.target, fieldNames), now: source(gone), was: null });
  return changes;
}
