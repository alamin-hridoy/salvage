import type { z } from 'zod';
import type { FieldKind } from '../fields/field';
import { LOOKUP_KINDS, type LookupKind } from '../lookups/lookup';
import { isDateFormat, isDateTimeFormat, isTimeZone } from '../transform/date-format';
import { FIELD_TRANSFORMS, PROPERTY_TRANSFORMS } from './compat';
import { MappingSchema, type Mapping, type MappingTarget, type TransformType } from './schema';

/** Bulk fetch returns at most 5 issue properties per call (FORGE-NOTES V9). */
export const MAX_PROPERTY_KEYS = 5;

/** One problem. `target` is the 0-based position in `targets`, or null for the locator or the whole mapping. */
export type MappingIssue = { target: number | null } & (
  | { code: 'SCHEMA'; path: string }
  | { code: 'UNKNOWN_COLUMN' | 'COLUMN_REQUIRED' | 'CONSTANT_TAKES_NO_COLUMN' }
  | { code: 'DUPLICATE_TARGET'; firstTarget: number }
  | { code: 'PROPERTY_OVERLAP'; firstTarget: number }
  | { code: 'TOO_MANY_PROPERTY_KEYS'; max: number }
  | { code: 'UNKNOWN_FIELD' | 'UNSUPPORTED_FIELD' }
  | { code: 'INCOMPATIBLE_TRANSFORM'; allowed: readonly TransformType[] }
  | { code: 'BAD_CONSTANT' }
  | { code: 'LOOKUP_NOT_LOADED'; lookup: LookupKind }
  | { code: 'BAD_DATE_FORMAT' | 'BAD_TIMEZONE' | 'BAD_SEPARATORS' }
);

export type ParsedMapping = { ok: true; mapping: Mapping } | { ok: false; issues: MappingIssue[] };

function schemaIssue(issue: z.core.$ZodIssue): MappingIssue {
  const [first, second] = issue.path;
  const target = first === 'targets' && typeof second === 'number' ? second : null;
  return { target, code: 'SCHEMA', path: issue.path.map(String).join('.') };
}

/** Shape check with zod. Only paths are reported, never values. */
export function parseMapping(input: unknown): ParsedMapping {
  const result = MappingSchema.safeParse(input);
  if (result.success) return { ok: true, mapping: result.data };
  return { ok: false, issues: result.error.issues.slice(0, 20).map(schemaIssue) };
}

export interface ValidationContext {
  header: readonly string[];
  /** Field ID → kind; null for a field that exists but isn't supported. */
  fields: ReadonlyMap<string, FieldKind | null>;
  /** Entries loaded on the job for each lookup map. */
  lookups: Readonly<Record<LookupKind, number>>;
}

function targetKey({ target }: MappingTarget): string {
  return target.kind === 'field' ? `field:${target.fieldId}` : `property:${target.propertyKey}:${target.path ?? ''}`;
}

/** Two targets on one property clash when either writes the whole value, or one path contains the other. */
function overlaps(a: MappingTarget['target'], b: MappingTarget['target']): boolean {
  if (a.kind !== 'property' || b.kind !== 'property' || a.propertyKey !== b.propertyKey) return false;
  if (a.path === undefined || b.path === undefined || a.mode === 'replace' || b.mode === 'replace') return true;
  return `${a.path}.`.startsWith(`${b.path}.`) || `${b.path}.`.startsWith(`${a.path}.`);
}

function transformIssues(entry: MappingTarget, target: number, ctx: ValidationContext): MappingIssue[] {
  const { transform } = entry;
  const issues: MappingIssue[] = [];
  let kind: FieldKind | null = null;
  let allowed: readonly TransformType[] = PROPERTY_TRANSFORMS;
  if (entry.target.kind === 'field') {
    const known = ctx.fields.get(entry.target.fieldId);
    if (known === undefined) return [{ target, code: 'UNKNOWN_FIELD' }];
    if (known === null) return [{ target, code: 'UNSUPPORTED_FIELD' }];
    kind = known;
    allowed = FIELD_TRANSFORMS[known];
  }
  if (!allowed.includes(transform.type)) return [{ target, code: 'INCOMPATIBLE_TRANSFORM', allowed }];
  if (transform.type === 'constant' && kind !== null && (kind === 'number') !== (typeof transform.value === 'number')) {
    issues.push({ target, code: 'BAD_CONSTANT' });
  }
  if ((transform.type === 'user' || transform.type === 'issueRef') && ctx.lookups[transform.lookup] === 0) {
    issues.push({ target, code: 'LOOKUP_NOT_LOADED', lookup: transform.lookup });
  }
  if (transform.type === 'date' && !isDateFormat(transform.format)) issues.push({ target, code: 'BAD_DATE_FORMAT' });
  if (transform.type === 'datetime') {
    if (!isDateTimeFormat(transform.format)) issues.push({ target, code: 'BAD_DATE_FORMAT' });
    if (!isTimeZone(transform.timezone)) issues.push({ target, code: 'BAD_TIMEZONE' });
  }
  if (transform.type === 'number' && transform.thousands !== undefined && transform.thousands === (transform.decimal ?? '.')) {
    issues.push({ target, code: 'BAD_SEPARATORS' });
  }
  return issues;
}

/** Semantic checks against the job and the site (03-DATA-MODEL "Validation rules"). Empty = valid. */
export function validateMapping(mapping: Mapping, ctx: ValidationContext): MappingIssue[] {
  const issues: MappingIssue[] = [];
  const columns = new Set(ctx.header);
  if (!columns.has(mapping.locator.column)) issues.push({ target: null, code: 'UNKNOWN_COLUMN' });
  if (mapping.locator.mode === 'dcIssueId' && ctx.lookups.issueIdMap === 0) {
    issues.push({ target: null, code: 'LOOKUP_NOT_LOADED', lookup: 'issueIdMap' });
  }
  const seen = new Map<string, number>();
  mapping.targets.forEach((entry, i) => {
    const constant = entry.transform.type === 'constant';
    if (entry.column === null && !constant) issues.push({ target: i, code: 'COLUMN_REQUIRED' });
    else if (entry.column !== null && constant) issues.push({ target: i, code: 'CONSTANT_TAKES_NO_COLUMN' });
    else if (entry.column !== null && !columns.has(entry.column)) issues.push({ target: i, code: 'UNKNOWN_COLUMN' });

    const key = targetKey(entry);
    const first = seen.get(key);
    if (first !== undefined) {
      issues.push({ target: i, code: 'DUPLICATE_TARGET', firstTarget: first });
    } else {
      seen.set(key, i);
      const clash = mapping.targets.findIndex((other, j) => j < i && overlaps(other.target, entry.target));
      if (clash >= 0) issues.push({ target: i, code: 'PROPERTY_OVERLAP', firstTarget: clash });
    }
    issues.push(...transformIssues(entry, i, ctx));
  });
  if (propertyKeys(mapping).length > MAX_PROPERTY_KEYS) {
    issues.push({ target: null, code: 'TOO_MANY_PROPERTY_KEYS', max: MAX_PROPERTY_KEYS });
  }
  return issues;
}

export function mappedFieldIds(mapping: Mapping): string[] {
  return [...new Set(mapping.targets.flatMap(({ target }) => (target.kind === 'field' ? [target.fieldId] : [])))];
}

export function propertyKeys(mapping: Mapping): string[] {
  return [...new Set(mapping.targets.flatMap(({ target }) => (target.kind === 'property' ? [target.propertyKey] : [])))];
}

/** Lookup maps the mapping reads. */
export function lookupsUsed(mapping: Mapping): LookupKind[] {
  const used = new Set<LookupKind>();
  if (mapping.locator.mode === 'dcIssueId') used.add(mapping.locator.lookup);
  for (const { transform } of mapping.targets) {
    if (transform.type === 'user' || transform.type === 'issueRef') used.add(transform.lookup);
  }
  return LOOKUP_KINDS.filter((kind) => used.has(kind));
}
