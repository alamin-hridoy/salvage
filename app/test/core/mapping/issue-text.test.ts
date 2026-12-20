import { describe, expect, it } from 'vitest';
import { describeIssue } from '../../../src/core/mapping/issue-text';
import type { MappingIssue } from '../../../src/core/mapping/validate';

const text = (issue: MappingIssue) => describeIssue(issue, (target) => `Row ${target + 1}`);
const schema = (path: string) => text({ target: 0, code: 'SCHEMA', path });

describe('describeIssue', () => {
  it.each([
    ['targets.0.transform.optionMap.Critical', 'option map'],
    ['targets.0.target.propertyKey', 'Property keys'],
    ['targets.0.target.path', 'Property paths'],
    ['targets.0.transform.value', 'fixed value'],
    ['targets.0.transform.format', 'date format'],
    ['targets.0.transform.timezone', 'time zone'],
    ['targets.0.transform.delimiter', 'delimiter'],
    ['targets.0.transform.maxLength', '32,767'],
    ['version', 'isn’t valid'],
  ])('explains the setting at %s', (path, expected) => {
    expect(schema(path)).toContain(expected);
  });

  it.each<[MappingIssue, string]>([
    [{ target: 0, code: 'UNKNOWN_COLUMN' }, 'isn’t in the file'],
    [{ target: 0, code: 'COLUMN_REQUIRED' }, 'Choose a column'],
    [{ target: 0, code: 'CONSTANT_TAKES_NO_COLUMN' }, 'can’t read a column'],
    [{ target: 1, code: 'DUPLICATE_TARGET', firstTarget: 0 }, 'Row 1 already writes'],
    [{ target: 1, code: 'PROPERTY_OVERLAP', firstTarget: 0 }, 'what Row 1 writes'],
    [{ target: null, code: 'TOO_MANY_PROPERTY_KEYS', max: 5 }, 'up to 5'],
    [{ target: 0, code: 'UNKNOWN_FIELD' }, 'no longer exists'],
    [{ target: 0, code: 'UNSUPPORTED_FIELD' }, 'can’t write'],
    [{ target: 0, code: 'INCOMPATIBLE_TRANSFORM', allowed: ['date'] }, 'needs: Date.'],
    [{ target: 0, code: 'BAD_CONSTANT' }, 'number field'],
    [{ target: 0, code: 'LOOKUP_NOT_LOADED', lookup: 'userMap' }, 'user map first'],
    [{ target: 0, code: 'BAD_DATE_FORMAT' }, 'yyyy'],
    [{ target: 0, code: 'BAD_TIMEZONE' }, 'Europe/Berlin'],
    [{ target: 0, code: 'BAD_SEPARATORS' }, 'must be different'],
  ])('explains %o', (issue, expected) => {
    expect(text(issue)).toContain(expected);
  });
});
