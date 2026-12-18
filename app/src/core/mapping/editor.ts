import { LIMITS } from '../csv/limits';
import type { ColumnProfile } from '../csv/profile';
import type { FieldKind, FieldOption, SiteField } from '../fields/field';
import { canonicalJson } from '../json';
import { transformCell } from '../transform/transform';
import { defaultTransform, FIELD_TRANSFORMS, PROPERTY_TRANSFORMS } from './compat';
import type { Locator, Mapping, MappingTarget, PropertyTarget, Target, Transform, TransformType } from './schema';
import { words } from './suggest';

/**
 * State of the mapping screen: one row per column, plus extra rows for a second target or a fixed
 * value. No zod here, so the admin page doesn't bundle it; the server validates every save.
 */
export interface OptionPair {
  from: string;
  to: string;
}

export interface EditorRow {
  id: number;
  /** Null for a fixed value, which reads no column. */
  column: string | null;
  /** Null = the column is ignored. */
  target: Target | null;
  transform: Transform;
  /** The option map while it is being edited; half-filled pairs are allowed here. */
  optionPairs: OptionPair[];
}

export interface EditorState {
  locator: Locator | null;
  emptyCell: Mapping['emptyCell'];
  rows: EditorRow[];
}

type Draft = Pick<EditorState, 'locator'> & { emptyCell?: Mapping['emptyCell']; targets: readonly MappingTarget[] };

function toRow(id: number, { column, target, transform }: MappingTarget): EditorRow {
  if (transform.type !== 'option') return { id, column, target, transform, optionPairs: [] };
  const { optionMap = {}, ...rest } = transform;
  return { id, column, target, transform: rest, optionPairs: Object.entries(optionMap).map(([from, to]) => ({ from, to })) };
}

const blankRow = (id: number, column: string): EditorRow => ({ id, column, target: null, transform: { type: 'text' }, optionPairs: [] });

/** Opens a stored or suggested mapping. Columns without a target get an empty row, so all of them are listed. */
export function openEditor(header: readonly string[], draft: Draft | null): EditorState {
  const targets = draft?.targets ?? [];
  const rows: EditorRow[] = [];
  const add = (target: MappingTarget) => rows.push(toRow(rows.length + 1, target));
  for (const column of header) {
    const own = targets.filter((t) => t.column === column);
    if (own.length === 0) rows.push(blankRow(rows.length + 1, column));
    else own.forEach(add);
  }
  targets.filter((t) => t.column === null || !header.includes(t.column)).forEach(add);
  return { locator: draft?.locator ?? null, emptyCell: draft?.emptyCell ?? 'skip', rows };
}

/** The mapping to save, and which row each target came from. Null until there is a locator and a target. */
export function toMapping(state: EditorState): { mapping: Mapping; rowIds: number[] } | null {
  const used = state.rows.flatMap((row) => (row.target === null ? [] : [{ ...row, target: row.target }]));
  if (state.locator === null || used.length === 0) return null;
  const targets = used.map(({ column, target, transform, optionPairs }): MappingTarget => {
    const pairs = optionPairs.filter((p) => p.from.trim() !== '' || p.to !== '');
    if (transform.type !== 'option' || pairs.length === 0) return { column, target, transform };
    return { column, target, transform: { ...transform, optionMap: Object.fromEntries(pairs.map((p) => [p.from.trim(), p.to])) } };
  });
  return { mapping: { version: 1, locator: state.locator, emptyCell: state.emptyCell, targets }, rowIds: used.map((r) => r.id) };
}

/** Compares what would be saved, so opening and closing something isn't a change. */
export const sameMapping = (a: EditorState, b: EditorState): boolean =>
  canonicalJson(toMapping(a)?.mapping ?? null) === canonicalJson(toMapping(b)?.mapping ?? null) && a.locator?.column === b.locator?.column;

export function updateRow(state: EditorState, id: number, patch: Partial<Omit<EditorRow, 'id'>>): EditorState {
  return { ...state, rows: state.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) };
}

/** Adds a second target under its column, or a fixed value at the end. */
export function addRow(state: EditorState, column: string | null): EditorState {
  const id = Math.max(0, ...state.rows.map((r) => r.id)) + 1;
  const last = state.rows.map((r) => r.column).lastIndexOf(column);
  const at = column === null || last < 0 ? state.rows.length : last + 1;
  const row: EditorRow = column === null ? { ...blankRow(id, ''), column, transform: defaultTransform('constant', null) } : blankRow(id, column);
  return { ...state, rows: [...state.rows.slice(0, at), row, ...state.rows.slice(at)] };
}

export const removeRow = (state: EditorState, id: number): EditorState => ({ ...state, rows: state.rows.filter((r) => r.id !== id) });

export function kindOf(target: Target | null, fields: readonly SiteField[]): FieldKind | 'property' | null {
  if (target === null) return null;
  return target.kind === 'property' ? 'property' : (fields.find((f) => f.id === target.fieldId)?.kind ?? null);
}

/** Transforms that fit the target. A fixed value has only one; a column never has that one. */
export function allowedTransforms(kind: FieldKind | 'property' | null, fixedValue: boolean): TransformType[] {
  const all = kind === null ? [] : kind === 'property' ? PROPERTY_TRANSFORMS : FIELD_TRANSFORMS[kind];
  return all.filter((type) => (type === 'constant') === fixedValue);
}

/** Sets a row's target and keeps its transform if it still fits; otherwise starts with the default one. */
export function chooseTarget(row: EditorRow, target: Target | null, fields: readonly SiteField[], column: ColumnProfile | null): EditorRow {
  const allowed = allowedTransforms(kindOf(target, fields), row.column === null);
  const [first] = allowed;
  const keep = row.target !== null && allowed.includes(row.transform.type);
  const transform = first === undefined || keep ? row.transform : defaultTransform(first, column);
  return { ...row, target, transform, optionPairs: transform.type === 'option' && target?.kind === 'field' && row.target?.kind === 'field' && row.target.fieldId === target.fieldId ? row.optionPairs : [] };
}

/**
 * Fills ignored columns with suggestions. Never replaces a target or locator someone already chose,
 * and never gives two columns the same field. `added` counts the columns it filled.
 */
export function applySuggestion(state: EditorState, suggestion: Pick<Draft, 'locator' | 'targets'>): { state: EditorState; added: number } {
  const taken = new Set(state.rows.flatMap((r) => (r.target?.kind === 'field' ? [r.target.fieldId] : [])));
  const mapped = new Set(state.rows.flatMap((r) => (r.target === null ? [] : [r.column])));
  let added = 0;
  const rows = state.rows.map((row) => {
    const entry = suggestion.targets.find((t) => t.column === row.column);
    if (row.target !== null || entry === undefined || mapped.has(row.column)) return row;
    if (entry.target.kind === 'field' && taken.has(entry.target.fieldId)) return row;
    mapped.add(row.column);
    added += 1;
    return toRow(row.id, entry);
  });
  return { state: { ...state, locator: state.locator ?? suggestion.locator, rows }, added };
}

const camel = (text: string): string =>
  words(text)
    .map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '');

/** Words in an import's name that say nothing about the data. */
const FILLER = new Set(['demo', 'dc', 'data', 'center', 'export', 'import', 'csv']);
const subject = (name: string): string => words(name).filter((w) => !FILLER.has(w) && !/^\d+$/.test(w)).join(' ');

/** Starting key and path for an issue property: the key already used in this mapping, else one from the import's name. */
export function suggestProperty(state: EditorState, jobName: string, column: string | null): PropertyTarget {
  const used = state.rows.flatMap((r) => (r.target?.kind === 'property' ? [r.target.propertyKey] : []))[0];
  const propertyKey = used ?? `salvage.${camel(subject(jobName)).slice(0, 60) || 'import'}`;
  return { kind: 'property', propertyKey, path: camel(column ?? '').slice(0, 60) || 'value', mode: 'merge' };
}

export interface PreviewLine {
  from: string;
  to: string;
  ok: boolean;
}

/** Profile values are cut to 50 characters; a cut value can't be previewed as a date, number or JSON. */
const isCut = (value: string) => value.endsWith('…') && Array.from(value).length >= LIMITS.sampleLength;

const sampleValues = (column: ColumnProfile): string[] => [...new Set([...column.top.map((t) => t.value), ...column.samples])];

const EMPTY: ReadonlyMap<string, string> = new Map();
const convert = (row: EditorRow, kind: FieldKind | 'property', options: readonly FieldOption[], value: string) => {
  const transform = toMapping({ locator: { mode: 'issueKey', column: 'x' }, emptyCell: 'skip', rows: [row] })?.mapping.targets[0]?.transform ?? row.transform;
  return transformCell(transform, value, { kind, options, issueIdMap: EMPTY, userMap: EMPTY, user: () => ({ kind: 'unknown' }) });
};

/**
 * What the transform does to sample values, problems first. Empty for people and issue references,
 * which need the lookup maps and are checked in the dry run. `options` is null while they load.
 */
export function preview(row: EditorRow, kind: FieldKind | 'property' | null, options: readonly FieldOption[] | null, column: ColumnProfile | null, max = 3): PreviewLine[] {
  const { type } = row.transform;
  if (kind === null || column === null || type === 'user' || type === 'issueRef' || type === 'constant') return [];
  if (type === 'option' && options === null) return [];
  const lines = sampleValues(column)
    .filter((value) => type === 'text' || !isCut(value))
    .map((from): PreviewLine => {
      const result = convert(row, kind, options ?? [], from);
      return result.ok ? { from, to: result.text, ok: true } : { from, to: result.detail, ok: false };
    });
  return [...lines.filter((l) => !l.ok), ...lines.filter((l) => l.ok)].slice(0, max);
}

/** Sample values with no matching option yet, to offer as option map entries. */
export function unmatchedOptions(row: EditorRow, options: readonly FieldOption[], column: ColumnProfile | null): string[] {
  if (row.transform.type !== 'option' || column === null) return [];
  const named = new Set(row.optionPairs.map((p) => p.from.trim().toLowerCase()));
  return sampleValues(column).filter((value) => {
    if (isCut(value) || named.has(value.trim().toLowerCase())) return false;
    const result = convert(row, 'option', options, value);
    return !result.ok && result.code === 'UNKNOWN_OPTION';
  });
}
