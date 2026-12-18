import { z } from 'zod';
import { LIMITS } from '../csv/limits';

/**
 * Mapping JSON v1 (03-DATA-MODEL). The UI, the Rovo `save-draft-mapping` action and the runner all
 * use this schema. The `externalIssueId` locator and the multi-value transforms were cut (ADR-008).
 */
const ColumnName = z.string().min(1).max(LIMITS.maxColumnNameLength);
/** SPEC §4: transforms trim first unless this is false. */
const trim = z.boolean().optional();
const DateFormatText = z.string().min(4).max(40);
const Delimiter = z.string().min(1).max(5);

export const PROPERTY_KEY_RE = /^[a-zA-Z0-9._-]{1,255}$/;
export const PROPERTY_PATH_RE = /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+){0,4}$/;

export const LocatorSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('issueKey'), column: ColumnName }),
  z.strictObject({ mode: z.literal('dcIssueId'), column: ColumnName, lookup: z.literal('issueIdMap') }),
]);

export const TransformSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), trim, maxLength: z.int().min(1).max(32_767).optional() }),
  z.strictObject({
    type: z.literal('number'),
    trim,
    decimal: z.enum(['.', ',']).optional(),
    thousands: z.enum([',', '.', ' ', "'"]).optional(),
  }),
  z.strictObject({ type: z.literal('date'), trim, format: DateFormatText }),
  z.strictObject({ type: z.literal('datetime'), trim, format: DateFormatText, timezone: z.string().min(1).max(64) }),
  z.strictObject({
    type: z.literal('option'),
    trim,
    caseInsensitive: z.boolean().optional(),
    optionMap: z.record(z.string().min(1).max(255), z.string().min(1).max(255)).optional(),
  }),
  z.strictObject({ type: z.literal('labels'), trim, delimiter: Delimiter.optional(), labelsMode: z.enum(['add', 'replace']).optional() }),
  z.strictObject({ type: z.literal('user'), trim, lookup: z.literal('userMap') }),
  z.strictObject({ type: z.literal('url'), trim }),
  z.strictObject({ type: z.literal('issueRef'), trim, lookup: z.literal('issueIdMap') }),
  z.strictObject({ type: z.literal('boolean'), trim }),
  z.strictObject({ type: z.literal('json'), trim }),
  z.strictObject({ type: z.literal('constant'), value: z.union([z.string().min(1).max(1_000), z.number(), z.boolean()]) }),
]);

export const TargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('field'), fieldId: z.string().regex(/^[a-zA-Z0-9_]{1,64}$/) }),
  z.strictObject({
    kind: z.literal('property'),
    propertyKey: z.string().regex(PROPERTY_KEY_RE),
    path: z.string().regex(PROPERTY_PATH_RE).optional(),
    mode: z.enum(['merge', 'replace']).optional(),
  }),
]);

export const MappingSchema = z.strictObject({
  version: z.literal(1),
  locator: LocatorSchema,
  emptyCell: z.enum(['skip', 'clear']),
  targets: z
    .array(z.strictObject({ column: ColumnName.nullable(), target: TargetSchema, transform: TransformSchema }))
    .min(1)
    .max(LIMITS.maxColumns * 2),
});

export type Locator = z.infer<typeof LocatorSchema>;
export type Transform = z.infer<typeof TransformSchema>;
export type TransformType = Transform['type'];
export type Target = z.infer<typeof TargetSchema>;
export type PropertyTarget = Extract<Target, { kind: 'property' }>;
export type Mapping = z.infer<typeof MappingSchema>;
export type MappingTarget = Mapping['targets'][number];
