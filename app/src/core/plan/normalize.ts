import type { FieldKind } from '../fields/field';
import { canonicalJson, isJsonObject, type Json } from '../json';
import { adfToText, normalizeAdf } from '../transform/adf';
import { normalizeJiraDateTime } from '../transform/date-format';

export type ValueKind = FieldKind | 'property';

/** Longest before/after text kept for the report. */
export const DISPLAY_LENGTH = 200;

export function displayText(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(oneLine);
  return chars.length <= DISPLAY_LENGTH ? oneLine : `${chars.slice(0, DISPLAY_LENGTH - 1).join('')}…`;
}

/** Jira's read form of a field value → the form Salvage writes (SPEC §5 step 5). Empty is null, or [] for labels. */
export function normalizeField(kind: FieldKind, raw: Json | undefined): Json {
  if (kind === 'labels') return Array.isArray(raw) ? raw : [];
  if (raw === undefined || raw === null || raw === '') return null;
  switch (kind) {
    case 'option':
      return isJsonObject(raw) && (typeof raw.id === 'string' || typeof raw.id === 'number') ? { id: String(raw.id) } : raw;
    case 'user':
      return isJsonObject(raw) && raw.accountId !== undefined ? { accountId: raw.accountId } : raw;
    case 'paragraph': {
      const doc = normalizeAdf(raw);
      return isJsonObject(doc) && Array.isArray(doc.content) && doc.content.length === 0 ? null : doc;
    }
    case 'datetime':
      return typeof raw === 'string' ? normalizeJiraDateTime(raw) : raw;
    default:
      return raw;
  }
}

/**
 * Text that is equal exactly when two values are equal for this kind. Label order doesn't matter.
 * `undefined` means "absent" (an issue property path that isn't there).
 */
export function valueKey(kind: ValueKind, value: Json | undefined): string {
  if (value === undefined) return 'absent';
  if (kind === 'labels' && Array.isArray(value)) return canonicalJson([...value].sort());
  return canonicalJson(kind === 'paragraph' ? normalizeAdf(value) : value);
}

/** Readable text for a value as Jira returns it (option names and people, not IDs). */
export function displayField(kind: FieldKind, raw: Json | undefined): string {
  if (raw === undefined || raw === null) return '';
  if (kind === 'option' && isJsonObject(raw) && typeof raw.value === 'string') return displayText(raw.value);
  if (kind === 'user' && isJsonObject(raw)) return displayText(typeof raw.displayName === 'string' ? raw.displayName : 'user');
  if (kind === 'paragraph') return displayText(adfToText(raw));
  return displayJson(raw);
}

export function displayJson(value: Json | undefined): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return displayText(value.join(', '));
  return displayText(typeof value === 'object' ? canonicalJson(value) : String(value));
}
