/** Cell statuses and codes (03-DATA-MODEL "Status codes"). */
export const CELL_STATUSES = [
  'OK',
  'NOOP',
  'SKIP',
  'ERROR',
  'CONFLICT',
  'DRIFT',
  'APPLIED',
  'FAILED',
  'ROLLED_BACK',
] as const;
export type CellStatus = (typeof CELL_STATUSES)[number];

export type ErrorCode =
  | 'NOT_IN_ID_MAP'
  | 'ISSUE_NOT_FOUND'
  | 'FIELD_NOT_IN_CONTEXT'
  | 'UNKNOWN_OPTION'
  | 'OPTION_DISABLED'
  | 'UNKNOWN_USER'
  | 'AMBIGUOUS_USER'
  | 'BAD_DATE'
  | 'BAD_NUMBER'
  | 'BAD_BOOLEAN'
  | 'BAD_JSON'
  | 'BAD_URL'
  | 'BAD_LABEL'
  | 'TOO_LONG';

export type CellCode = ErrorCode | 'ALREADY_EQUAL' | 'DUPLICATE_SAME' | 'DUPLICATE_DIFFERENT';

/** What to do about each problem. Shared by the run report and, later, the Rovo agent. */
export const HINTS: Readonly<Record<ErrorCode | 'DUPLICATE_DIFFERENT', string>> = {
  NOT_IN_ID_MAP: 'Add the Data Center issue ID to the issue ID map, then upload the map again.',
  ISSUE_NOT_FOUND: 'The Cloud issue doesn’t exist, or Salvage can’t see it. Check the key and the project permissions.',
  FIELD_NOT_IN_CONTEXT: 'The field doesn’t apply to this project or issue type. Extend the field’s context in Jira, or leave these rows out.',
  UNKNOWN_OPTION: 'Add an option map entry in the mapping, or add the option to the field in Jira.',
  OPTION_DISABLED: 'Enable the option in Jira, or map the value to another option.',
  UNKNOWN_USER: 'Add the user to the user map with the email of an active Jira account.',
  AMBIGUOUS_USER: 'More than one account matches. Use the exact email address in the user map.',
  BAD_DATE: 'The value isn’t a real date in the chosen format. Fix it in the file, or change the date format in the mapping.',
  BAD_NUMBER: 'The value isn’t a number in the chosen format. Fix it in the file, or set the decimal and thousands separators.',
  BAD_BOOLEAN: 'Use true/false, yes/no, y/n or 1/0.',
  BAD_JSON: 'The cell isn’t valid JSON. Fix it in the file, or use the text transform.',
  BAD_URL: 'Use a full address that starts with http:// or https://.',
  BAD_LABEL: 'Jira labels can’t contain spaces. Check the delimiter in the mapping.',
  TOO_LONG: 'The value is longer than the limit in the mapping. Shorten it, or raise the limit.',
  DUPLICATE_DIFFERENT: 'Several rows give this issue different values for the same target. Keep one row and upload the file again.',
};
