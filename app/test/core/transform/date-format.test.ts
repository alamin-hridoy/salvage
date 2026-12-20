import { describe, expect, it } from 'vitest';
import {
  isDateFormat,
  isDateTimeFormat,
  isTimeZone,
  normalizeJiraDateTime,
  parseDateText,
  parseDateTimeText,
} from '../../../src/core/transform/date-format';

describe('formats', () => {
  it.each([
    ['dd/MM/yyyy', true, false],
    ['yyyy-MM-dd', true, false],
    ["yyyy-MM-ddTHH:mm:ss.SSSXXX", false, true],
    ['yyyy-MM-dd HH:mm', true, true],
    ['yyyy-MM-dd HH:mm:ss', true, true],
    ['HH:mm:ss', false, false],
    ['MMM dd yyyy', false, false],
    ['dd/dd/yyyy', false, false],
    ['yyyy-MM', false, false],
  ])('%s: date %s, datetime %s', (format, date, datetime) => {
    expect(isDateFormat(format)).toBe(date);
    expect(isDateTimeFormat(format)).toBe(datetime);
  });

  it('checks time zones', () => {
    expect(isTimeZone('Asia/Dhaka')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('parseDateText', () => {
  it.each([
    ['29/02/2024', 'dd/MM/yyyy', '2024-02-29'],
    ['29/02/2025', 'dd/MM/yyyy', null],
    ['1/2/2025', 'dd/MM/yyyy', '2025-02-01'],
    ['2025.01.15', 'yyyy-MM-dd', null],
    ['2025-03-10 23:59:59', 'yyyy-MM-dd HH:mm:ss', '2025-03-10'],
    ['2025-03-10 24:00:00', 'yyyy-MM-dd HH:mm:ss', null],
    ['15/01/2025 x', 'dd/MM/yyyy', null],
  ])('%s as %s → %s', (text, format, expected) => {
    expect(parseDateText(text, format)).toBe(expected);
  });
});

describe('parseDateTimeText', () => {
  const f = 'yyyy-MM-dd HH:mm';
  it.each([
    ['winter', '2025-01-15 10:00', f, 'America/New_York', '2025-01-15T15:00:00.000+0000'],
    ['summer', '2025-07-15 10:00', f, 'America/New_York', '2025-07-15T14:00:00.000+0000'],
    ['a half-hour zone', '2025-01-15 10:00', f, 'Asia/Kolkata', '2025-01-15T04:30:00.000+0000'],
    ['skipped by the clock change', '2025-03-09 02:30', f, 'America/New_York', null],
    ['happening twice (the earlier one)', '2025-11-02 01:30', f, 'America/New_York', '2025-11-02T05:30:00.000+0000'],
    ['its own offset wins', '2025-01-15T10:00:00.5+0600', 'yyyy-MM-ddTHH:mm:ss.SSSXXX', 'UTC', '2025-01-15T04:00:00.500+0000'],
    ['Z', '2025-01-15T10:00:00Z', 'yyyy-MM-ddTHH:mm:ssXXX', 'Asia/Dhaka', '2025-01-15T10:00:00.000+0000'],
    ['a negative short offset', '2025-01-15T10:00:00-05', 'yyyy-MM-ddTHH:mm:ssXXX', 'UTC', '2025-01-15T15:00:00.000+0000'],
    ['hour 24', '2025-01-15 24:00', f, 'UTC', null],
  ])('%s', (_name, text, format, zone, expected) => {
    expect(parseDateTimeText(text, format, zone)).toBe(expected);
  });
});

describe('normalizeJiraDateTime', () => {
  it('brings any offset to UTC and leaves other text alone', () => {
    expect(normalizeJiraDateTime('2025-01-15T10:00:00.000+0600')).toBe('2025-01-15T04:00:00.000+0000');
    expect(normalizeJiraDateTime('soon')).toBe('soon');
  });
});
