import { LIMITS, truncate } from './limits';

/** SPEC §2 item 2. */
export type ColumnType =
  | 'empty'
  | 'integer'
  | 'decimal'
  | 'date'
  | 'datetime'
  | 'boolean'
  | 'issueKey'
  | 'dcIssueId'
  | 'email'
  | 'username-like'
  | 'text';

export type DateFormat = 'yyyy-MM-dd' | 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'dd.MM.yyyy';

export interface ValueCount {
  value: string;
  count: number;
}

export interface ColumnProfile {
  /** 0-based position in the header. */
  index: number;
  name: string;
  type: ColumnType;
  /** Set only when `type` is `date`. */
  dateFormat: DateFormat | null;
  /** True when every date also reads as the other day/month order (e.g. 03/04/2025). */
  dateFormatAmbiguous: boolean;
  emptyCount: number;
  /** emptyCount / rowCount, rounded to 4 decimals; 0 for a file with no rows. */
  nullRate: number;
  distinctCount: number;
  /** Non-empty values that don't fit `type` (0 for `text` and `empty`). */
  badCount: number;
  /** Most frequent non-empty values, truncated to 50 characters. */
  top: ValueCount[];
  /** First distinct non-empty values in row order, truncated to 50 characters. */
  samples: string[];
}

export interface Profile {
  version: 1;
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
}

/** A type wins when at least this share of the non-empty values fits it. */
export const TYPE_THRESHOLD = 0.9;

const BOOLEAN_RE = /^(true|false|yes|no)$/i;
const NUMBER_RE = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;
const POSITIVE_INT_RE = /^\+?0*[1-9]\d*$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]+-[1-9]\d*$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9._@-]{2,64}$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** Header looks like an ID column: `issue_id`, `parent-risk id`, `ID`, `issueId`. */
const ID_HEADER_RE = /(^|[_\s.-])id$/i;
const CAMEL_ID_HEADER_RE = /[a-z]Id$/;
/** Header names a person, so short tokens there are usernames even when capitalised. */
const PERSON_HEADER_RE = /owner|user|assignee|reporter|lead|author|creator|approver|reviewer|login/i;
/** A username column is mostly lowercase; `Low`/`High` option columns aren't. */
const USERNAME_LOWERCASE_SHARE = 0.8;

const DATE_PATTERNS: readonly { format: DateFormat; re: RegExp; order: 'ymd' | 'dmy' | 'mdy' }[] = [
  { format: 'yyyy-MM-dd', re: /^(\d{4})-(\d{1,2})-(\d{1,2})$/, order: 'ymd' },
  { format: 'dd/MM/yyyy', re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: 'dmy' },
  { format: 'MM/dd/yyyy', re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: 'mdy' },
  { format: 'dd.MM.yyyy', re: /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, order: 'dmy' },
];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return Number.isInteger(day) && day >= 1 && day <= days;
}

/** Parses a date in one of the supported formats; null when it doesn't match or isn't a real day. */
export function parseDate(value: string, format: DateFormat): { year: number; month: number; day: number } | null {
  const pattern = DATE_PATTERNS.find((p) => p.format === format);
  const match = pattern?.re.exec(value);
  if (pattern === undefined || !match) return null;
  const [a, b, c] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const [year, month, day] = pattern.order === 'ymd' ? [a, b, c] : pattern.order === 'dmy' ? [c, b, a] : [c, a, b];
  return isValidDate(year, month, day) ? { year, month, day } : null;
}

function isDateTime(value: string): boolean {
  const m = DATETIME_RE.exec(value);
  if (!m) return false;
  const [year, month, day, hour, minute] = [m[1], m[2], m[3], m[4], m[5]].map(Number) as [number, number, number, number, number];
  const second = m[6] === undefined ? 0 : Number(m[6]);
  return isValidDate(year, month, day) && hour < 24 && minute < 60 && second < 60;
}

function share(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

interface Inferred {
  type: ColumnType;
  dateFormat: DateFormat | null;
  dateFormatAmbiguous: boolean;
  badCount: number;
}

/** Picks the column type from its trimmed, non-empty values (SPEC §2; rules approved for M1). */
export function inferType(name: string, values: readonly string[]): Inferred {
  const total = values.length;
  const result = (type: ColumnType, matching: number): Inferred => ({
    type,
    dateFormat: null,
    dateFormatAmbiguous: false,
    badCount: total - matching,
  });
  if (total === 0) return result('empty', 0);
  const wins = (matching: number) => share(matching, total) >= TYPE_THRESHOLD;

  const booleans = values.filter((v) => BOOLEAN_RE.test(v)).length;
  if (wins(booleans)) return result('boolean', booleans);

  const numbers = values.filter((v) => NUMBER_RE.test(v));
  if (wins(numbers.length)) {
    if (numbers.some((v) => v.includes('.'))) return result('decimal', numbers.length);
    const idHeader = ID_HEADER_RE.test(name) || CAMEL_ID_HEADER_RE.test(name);
    if (idHeader && numbers.every((v) => POSITIVE_INT_RE.test(v))) return result('dcIssueId', numbers.length);
    return result('integer', numbers.length);
  }

  const dateCounts = DATE_PATTERNS.map((p) => ({
    format: p.format,
    count: values.filter((v) => parseDate(v, p.format) !== null).length,
  }));
  // Highest count wins; ties keep DATE_PATTERNS order (ISO, then day-first).
  const best = dateCounts.reduce((a, b) => (b.count > a.count ? b : a));
  if (wins(best.count)) {
    const dayFirst = dateCounts.find((d) => d.format === 'dd/MM/yyyy')?.count ?? 0;
    const monthFirst = dateCounts.find((d) => d.format === 'MM/dd/yyyy')?.count ?? 0;
    const slashFormat = best.format === 'dd/MM/yyyy' || best.format === 'MM/dd/yyyy';
    return {
      type: 'date',
      dateFormat: best.format,
      dateFormatAmbiguous: slashFormat && dayFirst === monthFirst,
      badCount: total - best.count,
    };
  }

  const datetimes = values.filter(isDateTime).length;
  if (wins(datetimes)) return result('datetime', datetimes);

  const keys = values.filter((v) => ISSUE_KEY_RE.test(v)).length;
  if (wins(keys)) return result('issueKey', keys);

  const emails = values.filter((v) => EMAIL_RE.test(v)).length;
  if (wins(emails)) return result('email', emails);

  const usernames = values.filter((v) => USERNAME_RE.test(v));
  if (wins(usernames.length)) {
    const lowercase = usernames.filter((v) => v === v.toLowerCase()).length;
    if (PERSON_HEADER_RE.test(name) || share(lowercase, usernames.length) >= USERNAME_LOWERCASE_SHARE) {
      return result('username-like', usernames.length);
    }
  }

  return result('text', total);
}

/**
 * Profiles every column. Rows are arrays in header order; missing cells count as empty.
 * Values are trimmed before counting. Runs in the browser (ADR-009) and in tests.
 */
export function profileColumns(header: readonly string[], rows: readonly (readonly string[])[]): Profile {
  const rowCount = rows.length;
  const columns = header.map((name, index): ColumnProfile => {
    const counts = new Map<string, number>();
    const nonEmpty: string[] = [];
    for (const row of rows) {
      const value = (row[index] ?? '').trim();
      if (value === '') continue;
      nonEmpty.push(value);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const emptyCount = rowCount - nonEmpty.length;
    // Map keeps insertion order, so equal counts stay in first-seen order (sort is stable).
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, LIMITS.topValues)
      .map(([value, count]) => ({ value: truncate(value), count }));
    const samples = [...counts.keys()].slice(0, LIMITS.samples).map((v) => truncate(v));
    return {
      index,
      name,
      ...inferType(name, nonEmpty),
      emptyCount,
      nullRate: rowCount === 0 ? 0 : Math.round((emptyCount / rowCount) * 10_000) / 10_000,
      distinctCount: counts.size,
      top,
      samples,
    };
  });
  return { version: 1, rowCount, columnCount: header.length, columns };
}
