import { InvocationError, InvocationErrorCode, type AsyncEvent } from '@forge/events';
import { RateLimitedError } from '../adapters/jira/client';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import { parseRunnerEvent } from '../core/runner/events';
import { runMigrations, schemaReady } from '../adapters/store/migrations';
import { checkPeople } from './privacy';
import { failRun, processRun } from './run';

/** Docs give 4 retries for app errors in one place and "until the window ends" in another, so stop before either. */
export const MAX_RETRIES = 3;

/** Waits as long as Atlassian asks; any other failure is thrown, and Forge retries soon. */
function retryLater(error: unknown): InvocationError {
  if (!(error instanceof RateLimitedError)) throw error;
  return new InvocationError({
    retryAfter: Math.min(900, error.retryAfterSeconds),
    retryReason: InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED,
  });
}

/** Runs or resumes a run. A failure is retried from the stored position; the last one marks the run FAILED. */
async function continueRun(runId: string, retryCount: number): Promise<InvocationError | undefined> {
  try {
    await processRun(runId);
    return undefined;
  } catch (error) {
    log('run_interrupted', { runId, code: errorCode(error), attempt: retryCount + 1 });
    if (retryCount >= MAX_RETRIES) {
      await failRun(runId, errorCode(error));
      return undefined;
    }
    return retryLater(error);
  }
}

/** The weekly account check. After the last failed attempt it waits for next week's trigger. */
async function continuePrivacyCheck(retryCount: number): Promise<InvocationError | undefined> {
  if (!(await schemaReady())) return undefined;
  try {
    await checkPeople();
    return undefined;
  } catch (error) {
    log('privacy_check_failed', { code: errorCode(error), attempt: retryCount + 1 });
    return retryCount >= MAX_RETRIES ? undefined : retryLater(error);
  }
}

/**
 * Forge writes the message of an unhandled error to the app logs, and a database error may quote a
 * value. So only the code gets out (05-SECURITY T6).
 */
class RunnerError extends Error {
  override readonly name = 'RunnerError';
  constructor(error: unknown) {
    super(errorCode(error));
  }
}

/** Queue consumer for `salvage-runs` (function `runner`, timeoutSeconds 900, consumer-only). Throws to be retried. */
export async function handler(event: AsyncEvent): Promise<InvocationError | undefined> {
  try {
    return await handle(event);
  } catch (error) {
    throw new RunnerError(error);
  }
}

async function handle(event: AsyncEvent): Promise<InvocationError | undefined> {
  const parsed = parseRunnerEvent(event.body);
  if (parsed === null) {
    // Malformed events are dropped, not retried: retrying can't fix them.
    log('runner_event_rejected', { queueJobId: event.jobId });
    return undefined;
  }
  switch (parsed.kind) {
    case 'migrate':
      await runMigrations();
      return undefined;
    case 'run':
      return continueRun(parsed.runId, event.retryContext?.retryCount ?? 0);
    case 'privacy':
      return continuePrivacyCheck(event.retryContext?.retryCount ?? 0);
  }
}
