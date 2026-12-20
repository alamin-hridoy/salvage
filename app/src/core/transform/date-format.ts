import { isValidDate } from '../csv/profile';

/**
 * Explicit date patterns (SPEC §4): `yyyy MM dd HH mm ss SSS XXX` plus literal separators. Nothing
 * is ever guessed with `new Date(text)`. `XXX` is an offset such as `Z`, `+06:00` or `+0600`.
 */
const TOKENS = {
  yyyy: { re: '(\\d{4})', part: 'year' },
  MM: { re: '(\\d{1,2})', part: 'month' },
  dd: { re: '(\\d{1,2})', part: 'day' },
  HH: { re: '(\\d{1,2})', part: 'hour' },
  mm: { re: '(\\d{2})', part: 'minute' },
  ss: { re: '(\\d{2})', part: 'second' },
  SSS: { re: '(\\d{1,3})', part: 'ms' },
  XXX: { re: '(Z|[+-]\\d{2}(?::?\\d{2})?)', part: 'offset' },
} as const;

type Part = (typeof TOKENS)[keyof typeof TOKENS]['part'];

interface Compiled {
  re: RegExp;
  parts: Part[];
}

const TOKEN_RE = /yyyy|MM|dd|HH|mm|ss|SSS|XXX|[^]/g;

/** Null when the pattern has unknown letters or repeats a part. `T` is allowed as a literal. */
export function compileDateFormat(format: string): Compiled | null {
  const parts: Part[] = [];
  let source = '';
  for (const [piece] of format.matchAll(TOKEN_RE)) {
    if (Object.hasOwn(TOKENS, piece)) {
      const token = TOKENS[piece as keyof typeof TOKENS];
      if (parts.includes(token.part)) return null;
      parts.push(token.part);
      source += token.re;
    } else if (piece === 'T' || !/[A-Za-z]/.test(piece)) {
      source += piece.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
    } else {
      return null;
    }
  }
  return { re: new RegExp(`^${source}$`), parts };
}

const DATE_PARTS: readonly Part[] = ['year', 'month', 'day'];

/**
 * A date pattern needs year, month and day. It may have a time, which is dropped: database exports
 * print dates as `2025-03-10 00:00:00`. An offset isn't allowed, because it could change the day.
 */
export function isDateFormat(format: string): boolean {
  const compiled = compileDateFormat(format);
  return compiled !== null && DATE_PARTS.every((p) => compiled.parts.includes(p)) && !compiled.parts.includes('offset');
}

/** A datetime pattern needs at least year, month, day, hour and minute. */
export function isDateTimeFormat(format: string): boolean {
  const compiled = compileDateFormat(format);
  return compiled !== null && [...DATE_PARTS, 'hour' as const, 'minute' as const].every((p) => compiled.parts.includes(p));
}

export function isTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

interface Fields {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
  offset: string | null;
}

function parseFields(value: string, format: string): Fields | null {
  const compiled = compileDateFormat(format);
  const match = compiled?.re.exec(value);
  if (compiled === null || !match) return null;
  const fields: Fields = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, ms: 0, offset: null };
  compiled.parts.forEach((part, i) => {
    const text = match[i + 1] ?? '';
    if (part === 'offset') fields.offset = text;
    else if (part === 'ms') fields.ms = Number(text.padEnd(3, '0'));
    else fields[part] = Number(text);
  });
  if (!isValidDate(fields.year, fields.month, fields.day)) return null;
  return fields.hour < 24 && fields.minute < 60 && fields.second < 60 ? fields : null;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `yyyy-MM-dd`, or null when the text doesn't match or isn't a real day (31/02). */
export function parseDateText(value: string, format: string): string | null {
  const f = parseFields(value, format);
  return f === null ? null : `${pad(f.year, 4)}-${pad(f.month)}-${pad(f.day)}`;
}

function offsetMinutes(offset: string): number | null {
  if (offset === 'Z') return 0;
  const match = /^([+-])(\d{2}):?(\d{2})?$/.exec(offset);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '-' ? -minutes : minutes;
}

/** Minutes ahead of UTC in `timezone` at a moment. */
function zoneOffsetMinutes(timezone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((local - Math.floor(at / 1000) * 1000) / 60_000);
}

/** The form Salvage writes and compares: UTC with milliseconds, `2025-01-15T04:00:00.000+0000`. */
export function toJiraDateTime(epochMs: number): string {
  return new Date(epochMs).toISOString().replace('Z', '+0000');
}

/**
 * Parses a local time in `timezone` (or at its own offset when the pattern has `XXX`). A local time
 * skipped by a daylight-saving change is an error; one that happens twice takes the earlier moment.
 */
export function parseDateTimeText(value: string, format: string, timezone: string): string | null {
  const f = parseFields(value, format);
  if (f === null) return null;
  const local = Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second, f.ms);
  if (f.offset !== null) {
    const minutes = offsetMinutes(f.offset);
    return minutes === null ? null : toJiraDateTime(local - minutes * 60_000);
  }
  const day = 86_400_000;
  const offsets = new Set([zoneOffsetMinutes(timezone, local - day), zoneOffsetMinutes(timezone, local + day)]);
  const moments = [...offsets]
    .map((minutes) => ({ at: local - minutes * 60_000, minutes }))
    .filter(({ at, minutes }) => zoneOffsetMinutes(timezone, at) === minutes)
    .map(({ at }) => at);
  return moments.length === 0 ? null : toJiraDateTime(Math.min(...moments));
}

const JIRA_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/;

/** Jira returns datetimes at the reader's offset; this brings them to the form we write. */
export function normalizeJiraDateTime(value: string): string {
  if (!JIRA_DATETIME_RE.test(value)) return value;
  const epoch = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(epoch) ? value : toJiraDateTime(epoch);
}
