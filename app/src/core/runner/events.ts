import { z } from 'zod';

/** Every event body pushed to the `salvage-runs` queue. */
export const RunnerEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('migrate') }),
  /** Continue this run from its stored position. Carries no data, so a repeated event is harmless. */
  z.strictObject({ kind: z.literal('run'), runId: z.uuid() }),
  /** Weekly: report stored accounts to Atlassian and erase the closed ones (ADR-014). */
  z.strictObject({ kind: z.literal('privacy') }),
]);

export type RunnerEvent = z.infer<typeof RunnerEventSchema>;

/** Returns the parsed event, or null for anything the runner doesn't understand. */
export function parseRunnerEvent(body: unknown): RunnerEvent | null {
  const result = RunnerEventSchema.safeParse(body);
  return result.success ? result.data : null;
}
