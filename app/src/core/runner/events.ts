import { z } from 'zod';

/** Every event body pushed to the `salvage-runs` queue. Later milestones add run batches. */
export const RunnerEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('migrate') }),
  z.strictObject({ kind: z.literal('ping'), runId: z.uuid() }),
]);

export type RunnerEvent = z.infer<typeof RunnerEventSchema>;

/** Returns the parsed event, or null for anything the runner doesn't understand. */
export function parseRunnerEvent(body: unknown): RunnerEvent | null {
  const result = RunnerEventSchema.safeParse(body);
  return result.success ? result.data : null;
}
