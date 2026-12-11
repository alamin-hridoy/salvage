/** Formats a Date as a Forge SQL DATETIME value in UTC: `YYYY-MM-DD HH:MM:SS`. */
export function toSqlDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid date');
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

const SQL_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** Reads a Forge SQL DATETIME string (returned as text, FORGE-NOTES V3d) as a UTC Date. */
export function fromSqlDateTime(value: string): Date {
  const date = SQL_DATETIME_RE.test(value) ? new Date(`${value.replace(' ', 'T')}Z`) : new Date(Number.NaN);
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid SQL DATETIME');
  return date;
}
