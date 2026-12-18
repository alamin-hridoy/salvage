import { TRANSFORM_LABELS } from '../../../../src/core/mapping/describe';
import type { MappingIssue } from '../api';

const MAPS = { issueIdMap: 'issue ID map', userMap: 'user map' } as const;

/** Zod paths look like `targets.0.transform.optionMap.Critical`. */
function schemaText(path: string): string {
  if (path.includes('optionMap')) return 'Fill in both sides of every option map line.';
  if (path.endsWith('propertyKey')) return 'Property keys use letters, digits, dots, dashes and underscores.';
  if (path.endsWith('.path')) return 'Property paths use letters, digits and underscores, with dots between up to 5 levels.';
  if (path.includes('transform.value')) return 'Enter the fixed value.';
  if (path.endsWith('format')) return 'Enter the date format, for example dd/MM/yyyy.';
  if (path.endsWith('timezone')) return 'Enter a time zone, for example Europe/Berlin.';
  if (path.endsWith('delimiter')) return 'Enter a delimiter of 1 to 5 characters.';
  if (path.endsWith('maxLength')) return 'The longest allowed text is between 1 and 32,767 characters.';
  return 'This setting isn’t valid.';
}

/** What to fix, in plain words. `rowName` names the row with the given target position. */
export function describeIssue(issue: MappingIssue, rowName: (target: number) => string): string {
  switch (issue.code) {
    case 'SCHEMA':
      return schemaText(issue.path);
    case 'UNKNOWN_COLUMN':
      return 'This column isn’t in the file.';
    case 'COLUMN_REQUIRED':
      return 'Choose a column.';
    case 'CONSTANT_TAKES_NO_COLUMN':
      return 'A fixed value can’t read a column.';
    case 'DUPLICATE_TARGET':
      return `${rowName(issue.firstTarget)} already writes to this target.`;
    case 'PROPERTY_OVERLAP':
      return `This would overwrite what ${rowName(issue.firstTarget)} writes to the same property. Use a different path.`;
    case 'TOO_MANY_PROPERTY_KEYS':
      return `A mapping can use up to ${issue.max} property keys. Put several values in one property with different paths.`;
    case 'UNKNOWN_FIELD':
      return 'This field no longer exists in Jira.';
    case 'UNSUPPORTED_FIELD':
      return 'Salvage can’t write this type of field yet.';
    case 'INCOMPATIBLE_TRANSFORM':
      return `This field needs: ${issue.allowed.map((t) => TRANSFORM_LABELS[t]).join(', ')}.`;
    case 'BAD_CONSTANT':
      return 'Enter a number for a number field, and text for a text field.';
    case 'LOOKUP_NOT_LOADED':
      return `Upload the ${MAPS[issue.lookup]} first (Data tab, Lookup maps).`;
    case 'BAD_DATE_FORMAT':
      return 'Use yyyy, MM, dd, HH, mm and ss, for example dd/MM/yyyy.';
    case 'BAD_TIMEZONE':
      return 'Use a time zone name such as Europe/Berlin or UTC.';
    case 'BAD_SEPARATORS':
      return 'The decimal and thousands separators must be different.';
  }
}
