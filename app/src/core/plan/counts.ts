import { z } from 'zod';

/** Totals of a finished run. Counts only, so they can go to the audit log and to Rovo. */
const Counts = z.strictObject({
  cells: z.int(),
  byStatus: z.record(z.string(), z.int()),
  /** Errors and conflicts only, as in fixtures/expected-dry-run.json. */
  problemsByCode: z.record(z.string(), z.int()),
  issuesWithChanges: z.int(),
});
export type RunCounts = z.infer<typeof Counts>;

const PROBLEMS: readonly string[] = ['ERROR', 'CONFLICT', 'DRIFT', 'FAILED'];

export const isProblem = (status: string): boolean => PROBLEMS.includes(status);

export function summarize(groups: readonly { status: string; code: string | null; count: number }[], issuesWithChanges: number): RunCounts {
  const counts: RunCounts = { cells: 0, byStatus: {}, problemsByCode: {}, issuesWithChanges };
  for (const { status, code, count } of groups) {
    counts.cells += count;
    counts.byStatus[status] = (counts.byStatus[status] ?? 0) + count;
    if (isProblem(status) && code !== null) counts.problemsByCode[code] = (counts.problemsByCode[code] ?? 0) + count;
  }
  return counts;
}

export function parseCounts(json: string | null): RunCounts | null {
  if (json === null) return null;
  const parsed = Counts.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
}
