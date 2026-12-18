import type { ColumnType } from '../csv/profile';
import type { FieldKind } from '../fields/field';
import type { TransformType } from './schema';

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
  date: ['date'],
  datetime: ['datetime'],
  option: ['text', 'username-like', 'boolean', 'integer'],
  labels: ['text', 'username-like'],
  user: ['username-like', 'email'],
  url: ['text'],
};
