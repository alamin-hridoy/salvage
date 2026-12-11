import { z } from 'zod';
import { LIMITS, truncate, utf8Length } from '../csv/limits';
import type { Profile } from '../csv/profile';
import { LOOKUP_KINDS } from '../lookups/lookup';

/**
 * zod schemas for every upload resolver input.
 * The browser checks the same limits first; these make a hand-made request fail the same way.
 */
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Uuid = z.uuid();

export const JobIdInput = z.strictObject({ jobId: Uuid });

export const CreateJobInput = z.strictObject({
  name: z.string().trim().min(1).max(200),
  fileName: z.string().trim().min(1).max(255),
  fileSha256: Sha256,
  fileBytes: z.int().min(1).max(LIMITS.maxFileBytes),
  header: z.array(z.string().max(LIMITS.maxColumnNameLength * 2)).min(1).max(LIMITS.maxColumns),
  rowCount: z.int().min(1).max(LIMITS.maxRows),
  source: z.enum(['ui', 'demo']),
});

export const AppendRowsInput = z
  .strictObject({
    jobId: Uuid,
    startRowNo: z.int().min(1).max(LIMITS.maxRows),
    rows: z.array(z.array(z.string()).max(LIMITS.maxColumns)).min(1).max(LIMITS.maxRows),
  })
  .refine((input) => input.startRowNo + input.rows.length - 1 <= LIMITS.maxRows, {
    error: 'rows past the row limit',
    path: ['rows'],
  })
  .refine((input) => input.rows.every((row) => utf8Length(JSON.stringify(row)) <= LIMITS.maxRowJsonBytes), {
    error: 'row too large',
    path: ['rows'],
  });

const COLUMN_TYPES = [
  'empty',
  'integer',
  'decimal',
  'date',
  'datetime',
  'boolean',
  'issueKey',
  'dcIssueId',
  'email',
  'username-like',
  'text',
] as const;
const DATE_FORMATS = ['yyyy-MM-dd', 'dd/MM/yyyy', 'MM/dd/yyyy', 'dd.MM.yyyy'] as const;
/** Loose on value length: `checkProfile` re-truncates, so a long value is cut, not rejected. */
const ProfileValue = z.string().max(1_000);

export const ProfileSchema = z.strictObject({
  version: z.literal(1),
  rowCount: z.int().min(1).max(LIMITS.maxRows),
  columnCount: z.int().min(1).max(LIMITS.maxColumns),
  columns: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(LIMITS.maxColumns - 1),
        name: z.string().max(LIMITS.maxColumnNameLength),
        type: z.enum(COLUMN_TYPES),
        dateFormat: z.enum(DATE_FORMATS).nullable(),
        dateFormatAmbiguous: z.boolean(),
        emptyCount: z.int().min(0).max(LIMITS.maxRows),
        nullRate: z.number().min(0).max(1),
        distinctCount: z.int().min(0).max(LIMITS.maxRows),
        badCount: z.int().min(0).max(LIMITS.maxRows),
        top: z.array(z.strictObject({ value: ProfileValue, count: z.int().min(1).max(LIMITS.maxRows) })).max(LIMITS.topValues),
        samples: z.array(ProfileValue).max(LIMITS.samples),
      }),
    )
    .min(1)
    .max(LIMITS.maxColumns),
});

export const FinishUploadInput = z.strictObject({ jobId: Uuid, profile: ProfileSchema });

const LookupValue = z.string().trim().min(1).max(LIMITS.maxLookupValueLength);

export const UploadLookupInput = z.strictObject({
  jobId: Uuid,
  kind: z.enum(LOOKUP_KINDS),
  /** 0 replaces any earlier map of this kind; later chunks append. */
  chunkIndex: z.int().min(0),
  final: z.boolean(),
  fileSha256: Sha256,
  totalEntries: z.int().min(1).max(LIMITS.maxLookupEntries),
  /** `[from, to]` pairs: the same shape `chunkRows` measures, so chunks stay under the invoke limit. */
  entries: z.array(z.tuple([LookupValue, LookupValue])).min(1).max(LIMITS.maxLookupEntries),
});

export type CheckedProfile = { ok: true; profile: Profile } | { ok: false; code: 'PROFILE_MISMATCH' };

/**
 * ADR-009: the browser computes the profile, so the server checks it describes this job (same
 * columns in header order, same row count, counts in range) and re-truncates every shown value.
 */
export function checkProfile(input: z.infer<typeof ProfileSchema>, header: readonly string[], rowCount: number): CheckedProfile {
  const fits =
    input.rowCount === rowCount &&
    input.columnCount === header.length &&
    input.columns.length === header.length &&
    input.columns.every(
      (c, i) =>
        c.index === i &&
        c.name === header[i] &&
        c.emptyCount <= rowCount &&
        c.badCount + c.emptyCount <= rowCount &&
        c.distinctCount <= rowCount - c.emptyCount &&
        (c.type === 'date') === (c.dateFormat !== null),
    );
  if (!fits) return { ok: false, code: 'PROFILE_MISMATCH' };
  return {
    ok: true,
    profile: {
      ...input,
      columns: input.columns.map((c) => ({
        ...c,
        nullRate: Math.round((c.emptyCount / rowCount) * 10_000) / 10_000,
        top: c.top.map((t) => ({ value: truncate(t.value), count: t.count })),
        samples: c.samples.map((s) => truncate(s)),
      })),
    },
  };
}
