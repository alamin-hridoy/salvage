import type { ColumnProfile, Profile } from '../csv/profile';
import type { FieldKind, SiteField } from '../fields/field';
import { SUGGEST_TYPES } from './compat';
import type { Locator, MappingTarget, Transform } from './schema';

/** Names this similar count as the same name (M2 prompt). */
export const SIMILARITY = 0.88;

/** Jaro-Winkler similarity, 0 to 1. */
export function similarity(a: string, b: string): number {
  if (a === b) return a === '' ? 0 : 1;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const usedB = new Array<boolean>(b.length).fill(false);
  const matchedA: string[] = [];
  for (let i = 0; i < a.length; i += 1) {
    for (let j = Math.max(0, i - window); j <= Math.min(b.length - 1, i + window); j += 1) {
      if (usedB[j] !== true && a.charAt(i) === b.charAt(j)) {
        usedB[j] = true;
        matchedA.push(a.charAt(i));
        break;
      }
    }
  }
  const matches = matchedA.length;
  if (matches === 0) return 0;
  const matchedB = Array.from(b).filter((_, j) => usedB[j] === true);
  const swaps = matchedA.filter((ch, i) => ch !== matchedB[i]).length / 2;
  const jaro = (matches / a.length + matches / b.length + (matches - swaps) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && a.charAt(prefix) === b.charAt(prefix)) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

const squash = (name: string) => words(name).join('');

function defaultTransform(kind: FieldKind, column: ColumnProfile): Transform {
  switch (kind) {
    case 'text':
    case 'paragraph':
      return { type: 'text' };
    case 'number':
      return { type: 'number' };
    case 'date':
      return { type: 'date', format: column.dateFormat ?? 'yyyy-MM-dd' };
    case 'datetime':
      return { type: 'datetime', format: 'yyyy-MM-dd HH:mm:ss', timezone: 'UTC' };
    case 'option':
      return { type: 'option', caseInsensitive: true };
    case 'labels':
      return { type: 'labels', delimiter: ';', labelsMode: 'add' };
    case 'user':
      return { type: 'user', lookup: 'userMap' };
    case 'url':
      return { type: 'url' };
  }
}

export interface Suggestion {
  locator: Locator | null;
  targets: MappingTarget[];
}

const LOCATOR_NAMES = ['issuekey', 'issueid', 'dcissueid', 'issue', 'key', 'id'];

function suggestLocator(columns: readonly ColumnProfile[]): Locator | null {
  const candidates = columns.filter((c) => c.type === 'issueKey' || c.type === 'dcIssueId');
  const rank = (c: ColumnProfile) => {
    const named = LOCATOR_NAMES.indexOf(squash(c.name));
    return (named < 0 ? LOCATOR_NAMES.length : named) * 1_000 + c.index;
  };
  const best = [...candidates].sort((a, b) => rank(a) - rank(b))[0];
  if (best === undefined) return null;
  return best.type === 'issueKey'
    ? { mode: 'issueKey', column: best.name }
    : { mode: 'dcIssueId', column: best.name, lookup: 'issueIdMap' };
}

type WritableField = SiteField & { kind: FieldKind };

/**
 * Deterministic mapping suggestions, in two passes over fields whose type fits the column:
 * 1. nearly the same name (similarity ≥ 0.88), best pairs first;
 * 2. every word of the column name is in the field name ("owner" → "Risk owner"), only if exactly one field fits.
 * Ties are left for a person to decide.
 */
export function suggestMapping(profile: Profile, fields: readonly SiteField[]): Suggestion {
  const locator = suggestLocator(profile.columns);
  const columns = profile.columns.filter((c) => c.type !== 'empty' && c.name !== locator?.column);
  const writable = fields.filter((f): f is WritableField => f.kind !== null);
  const chosen = new Map<number, WritableField>();
  const usedFields = new Set<string>();
  const fits = (c: ColumnProfile, f: WritableField) => !chosen.has(c.index) && !usedFields.has(f.id) && SUGGEST_TYPES[f.kind].includes(c.type);
  const choose = (c: ColumnProfile, f: WritableField) => {
    chosen.set(c.index, f);
    usedFields.add(f.id);
  };

  const pairs = columns
    .flatMap((column) => writable.filter((f) => fits(column, f)).map((field) => ({ column, field, score: similarity(squash(column.name), squash(field.name)) })))
    .filter((p) => p.score >= SIMILARITY)
    .sort((a, b) => b.score - a.score || a.column.index - b.column.index);
  for (const { column, field, score } of pairs) {
    const tied = pairs.some((p) => p.column === column && p.field !== field && p.score === score && fits(column, p.field));
    if (!tied && fits(column, field)) choose(column, field);
  }

  for (const column of columns) {
    const wanted = words(column.name);
    if (chosen.has(column.index) || wanted.join('').length < 3) continue;
    const matches = writable.filter((f) => fits(column, f) && wanted.every((w) => words(f.name).includes(w)));
    const [only] = matches;
    if (only !== undefined && matches.length === 1) choose(column, only);
  }

  return {
    locator,
    targets: columns.flatMap((column): MappingTarget[] => {
      const field = chosen.get(column.index);
      if (field === undefined) return [];
      return [{ column: column.name, target: { kind: 'field', fieldId: field.id }, transform: defaultTransform(field.kind, column) }];
    }),
  };
}
