/**
 * Structured JSON logging that can only carry IDs, counts and codes (threat T6).
 * Keys outside the allowlist, and any non-primitive value, are dropped, so cell values, emails,
 * account IDs and before/after snapshots can't reach `forge logs` through this function.
 */
const ALLOWED_KEYS = [
  'jobId',
  'runId',
  'queueJobId',
  'entry',
  'kind',
  'ok',
  'status',
  'code',
  'count',
  'attempt',
  'ms',
  'missing',
  'applied',
  'hasAccountId',
] as const;

export type LogKey = (typeof ALLOWED_KEYS)[number];
export type LogValue = string | number | boolean | null;
export type LogFields = Partial<Record<LogKey, LogValue>>;

const MAX_STRING_LENGTH = 120;

export function logLine(event: string, fields: LogFields = {}): string {
  const out: Record<string, LogValue> = { event };
  const source = fields as Record<string, unknown>;
  for (const key of ALLOWED_KEYS) {
    const value = source[key];
    if (typeof value === 'string') {
      out[key] = value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    }
  }
  return JSON.stringify(out);
}

export function log(event: string, fields?: LogFields): void {
  console.log(logLine(event, fields));
}
