/** Formats a Date as a Forge SQL DATETIME value in UTC: `YYYY-MM-DD HH:MM:SS`. */
export function toSqlDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid date');
  return date.toISOString().slice(0, 19).replace('T', ' ');
}
