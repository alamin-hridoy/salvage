import type { ColumnProfile, ColumnType } from '../csv/profile';
import type { FieldKind } from '../fields/field';
import type { Transform, TransformType } from './schema';

/** Which transforms can write each field kind. The first one is the default in the UI and the suggester. */
export const FIELD_TRANSFORMS: Readonly<Record<FieldKind, readonly TransformType[]>> = {
  text: ['text', 'issueRef', 'constant'],
  paragraph: ['text', 'constant'],
  number: ['number', 'constant'],
  date: ['date'],
  datetime: ['datetime'],
  option: ['option'],
  labels: ['labels'],
  user: ['user'],
  url: ['url'],
};

/** Issue properties hold any JSON value. Options, labels and users only make sense in their fields. */
export const PROPERTY_TRANSFORMS: readonly TransformType[] = [
  'text',
  'number',
  'boolean',
  'date',
  'datetime',
  'issueRef',
  'url',
  'json',
  'constant',
];

/** Column types the suggester accepts for each field kind (it never guesses past these). */
export const SUGGEST_TYPES: Readonly<Record<FieldKind, readonly ColumnType[]>> = {
  text: ['text', 'username-like', 'email', 'integer', 'decimal', 'boolean', 'issueKey'],
  paragraph: ['text', 'username-like'],
  number: ['integer', 'decimal'],
  // Database exports print dates with a time (docs/08-DC-EXPORT-RECIPES.md).
  date: ['date', 'datetime'],
  datetime: ['datetime'],
  option: ['text', 'username-like', 'boolean', 'integer'],
  labels: ['text', 'username-like'],
  user: ['username-like', 'email'],
  url: ['text'],
};

/** Starting settings for a transform. Used by the suggester and by the mapping editor. */
export function defaultTransform(type: TransformType, column: Pick<ColumnProfile, 'dateFormat' | 'type'> | null): Transform {
  switch (type) {
    case 'date':
      return { type, format: column?.dateFormat ?? (column?.type === 'datetime' ? 'yyyy-MM-dd HH:mm:ss' : 'yyyy-MM-dd') };
    case 'datetime':
      return { type, format: 'yyyy-MM-dd HH:mm:ss', timezone: 'UTC' };
    case 'option':
      return { type, caseInsensitive: true };
    case 'labels':
      return { type, delimiter: ';', labelsMode: 'add' };
    case 'user':
      return { type, lookup: 'userMap' };
    case 'issueRef':
      return { type, lookup: 'issueIdMap' };
    case 'constant':
      return { type, value: '' };
    default:
      return { type };
  }
}
