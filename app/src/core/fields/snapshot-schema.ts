import { z } from 'zod';
import { FIELD_KINDS, type FieldSnapshot } from './field';

/** Reads back the field details stored with a run (`runs.fields_json`, ADR-010). */
const Snapshots: z.ZodType<FieldSnapshot[]> = z.array(
  z.strictObject({
    id: z.string(),
    name: z.string(),
    kind: z.enum(FIELD_KINDS),
    contexts: z
      .array(
        z.strictObject({
          id: z.string(),
          global: z.boolean(),
          projectIds: z.array(z.string()),
          anyIssueType: z.boolean(),
          issueTypeIds: z.array(z.string()),
          options: z.array(z.strictObject({ id: z.string(), value: z.string(), disabled: z.boolean() })),
        }),
      )
      .nullable(),
  }),
);

export function parseSnapshots(json: string): Map<string, FieldSnapshot> {
  return new Map(Snapshots.parse(JSON.parse(json)).map((f) => [f.id, f]));
}
