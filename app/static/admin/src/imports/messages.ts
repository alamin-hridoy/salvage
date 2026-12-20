import type { HeaderIssue } from '../../../../src/core/csv/header';
import type { LookupIssue } from '../../../../src/core/lookups/lookup';
import { ApiError } from '../api';
import type { ReadError } from './read-file';
import { UploadFailure } from './upload';

const MB = 1024 * 1024;

function headerIssue(issue: HeaderIssue): string {
  switch (issue.code) {
    case 'EMPTY_HEADER':
      return 'The first row (the header) is empty.';
    case 'TOO_MANY_COLUMNS':
      return `The file has ${issue.count} columns; Salvage accepts up to ${issue.max}.`;
    case 'BLANK_COLUMN_NAME':
      return `Column ${issue.column} has no name in the header row.`;
    case 'COLUMN_NAME_TOO_LONG':
      return `Column ${issue.column} has a name longer than ${issue.max} characters.`;
    case 'DUPLICATE_COLUMN_NAME':
      return `Column ${issue.column} has the same name as column ${issue.firstColumn}.`;
  }
}

function lookupIssue(issue: LookupIssue): string {
  switch (issue.code) {
    case 'BAD_HEADER':
      return `The header must be exactly: ${issue.expected}`;
    case 'TOO_MANY_ENTRIES':
      return `The map has ${issue.count} rows; Salvage accepts up to ${issue.max}.`;
    case 'WRONG_CELL_COUNT':
      return `Row ${issue.rowNo} doesn't have exactly 2 cells.`;
    case 'EMPTY_VALUE':
      return `Row ${issue.rowNo} has an empty cell.`;
    case 'VALUE_TOO_LONG':
      return `Row ${issue.rowNo} has a value longer than ${issue.max} characters.`;
    case 'CONFLICTING_DUPLICATE':
      return `Row ${issue.rowNo} maps the same key as row ${issue.firstRowNo} to a different value.`;
  }
}

/** One or more plain-language lines for a file that couldn't be read. Never includes cell values. */
export function describeReadError(error: ReadError): string[] {
  switch (error.code) {
    case 'FILE_TOO_LARGE':
      return [`The file is larger than ${error.max / MB} MB.`];
    case 'EMPTY_FILE':
      return ['The file is empty.'];
    case 'NOT_UTF8':
      return ['Only UTF-8 files are supported. Export the file again as UTF-8 (CSV UTF-8 in Excel).'];
    case 'PARSE_ERROR':
      return [
        error.rowNo === null
          ? 'The file could not be read as CSV. Check the quotes and the delimiter.'
          : `The file could not be read as CSV near row ${error.rowNo}. Check the quotes and the delimiter.`,
      ];
    case 'BAD_HEADER':
      return error.issues.map(headerIssue);
    case 'NO_ROWS':
      return ['The file has a header but no data rows.'];
    case 'TOO_MANY_ROWS':
      return [`The file has ${error.count} rows; Salvage accepts up to ${error.max} per import.`];
    case 'TOO_MANY_CELLS':
      return [`Row ${error.rowNo} has ${error.cells} cells but the header has ${error.expected}. Check the delimiter and the quotes.`];
  }
}

function describeApiError(error: ApiError): string {
  const d = error.detail;
  switch (error.code) {
    case 'FORBIDDEN':
      return 'Salvage is available to Jira administrators only.';
    case 'NOT_READY':
      return 'Salvage is still setting up its storage. Try again in a minute.';
    case 'NETWORK':
      return 'Jira could not be reached. Check your connection and try again.';
    case 'NOT_FOUND':
      return 'That import no longer exists. Refresh the list.';
    case 'WRONG_STATE':
      return 'That import has already been completed. Start a new import instead.';
    case 'BAD_HEADER':
      return (d?.issues ?? []).map(headerIssue).join(' ') || 'The header row is not valid.';
    case 'ROW_MISMATCH':
      return `Row ${d?.rowNo ?? '?'} doesn't match the header. Upload the file again.`;
    case 'UPLOAD_INCOMPLETE':
      return `Only ${d?.received ?? '?'} of ${d?.expected ?? '?'} rows arrived. Delete this import and upload the file again.`;
    case 'PROFILE_MISMATCH':
      return 'The column profile did not match the stored rows. Delete this import and upload the file again.';
    case 'LOOKUP_INCOMPLETE':
      return `Only ${d?.received ?? '?'} of ${d?.expected ?? '?'} map rows were stored. Upload the map again.`;
    case 'JIRA_UNAVAILABLE':
      return d?.received === 401 || d?.received === 403
        ? "Jira didn't let Salvage read the field settings. Ask a site admin to approve the app's latest permissions, then try again."
        : `Jira didn't answer as expected${d?.received === undefined ? '' : ` (HTTP ${d.received})`}. Wait a minute, then try again.`;
    case 'NOT_APPROVED':
      return 'Approve the mapping before you start a dry run.';
    case 'STALE_MAPPING':
      return 'The mapping changed after you opened it. Reload it, then check it again.';
    case 'MAPPING_INVALID':
      return 'The mapping no longer fits this import or the Jira fields. Open the mapping, fix the problems and approve it again.';
    case 'RUN_ACTIVE':
      return 'A run is still in progress for this import. Wait for it to finish, or cancel it.';
    case 'RUN_OUTDATED':
      return 'The mapping changed after this dry run. Approve it, start a new dry run, then apply that one.';
    case 'RUN_NOT_USABLE':
      return 'That run can’t be used for this. Refresh the list of runs and choose a finished one.';
    case 'NOTHING_TO_WRITE':
      return 'That run has no changes to write.';
    case 'INVALID_INPUT':
      return 'Salvage rejected the request. Reload the page and try again.';
    case 'INTERNAL':
      return 'Something went wrong in Salvage. Check the app logs, then try again.';
  }
}

/** Plain-language lines for any error thrown while uploading or calling Salvage. */
export function describeError(error: unknown): string[] {
  if (error instanceof UploadFailure) {
    const f = error.failure;
    switch (f.code) {
      case 'ROW_TOO_LARGE':
        return [`Row ${f.rowNo} is too large to store (over 60 KB). Shorten its long text cells.`];
      case 'LOOKUP_INVALID': {
        const lines = f.issues.map(lookupIssue);
        if (f.issueCount > f.issues.length) lines.push(`…and ${f.issueCount - f.issues.length} more problems.`);
        return lines;
      }
      case 'API':
        return [describeApiError(f.error)];
    }
  }
  if (error instanceof ApiError) return [describeApiError(error)];
  return ['Something went wrong. Reload the page and try again.'];
}
