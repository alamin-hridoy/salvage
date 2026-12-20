import { JiraError, RateLimitedError } from '../adapters/jira/client';
import { WHERE } from '../core/rovo/replies';
import { ResolverFailure } from '../services/failure';

const TEXTS: Readonly<Partial<Record<ResolverFailure['error'], string>>> = {
  NOT_FOUND: 'Salvage didn’t find that ID. Call list-imports for imports and their latest runs, or list-jira-fields for fields.',
  WRONG_STATE: `The file of this import wasn’t uploaded completely. An admin has to upload it again in ${WHERE}.`,
  NOT_APPROVED: `The dry run didn’t start, because the mapping isn’t approved. An admin has to review and approve it in ${WHERE} first.`,
  RUN_ACTIVE: 'The dry run didn’t start, because another run of this import is still going.',
  MAPPING_INVALID: `The dry run didn’t start, because the approved mapping no longer fits the file, the lookup maps or the Jira fields. An admin has to check and approve it again in ${WHERE}.`,
};

/** A failure in one or two sentences the agent can pass on. Never contains a value. */
export function failureText(error: unknown): string {
  if (error instanceof ResolverFailure) return TEXTS[error.error] ?? `Salvage refused this request (${error.error}).`;
  if (error instanceof RateLimitedError) return 'Jira is limiting requests right now. Try again in a minute.';
  if (error instanceof JiraError) return `Jira didn’t answer a request Salvage needs (HTTP ${error.status}). Try again in a minute.`;
  return 'Something went wrong in Salvage. Nothing was changed in Jira. Try again in a minute.';
}
