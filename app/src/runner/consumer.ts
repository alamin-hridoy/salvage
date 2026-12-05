import type { AsyncEvent } from '@forge/events';
import { log } from '../core/log';
import { parseRunnerEvent } from '../core/runner/events';
import { runMigrations } from '../adapters/store/migrations';

/** Queue consumer for `salvage-runs` (function `runner`, timeoutSeconds 900, consumer-only). */
export async function handler(event: AsyncEvent): Promise<void> {
  const parsed = parseRunnerEvent(event.body);
  if (parsed === null) {
    // Malformed events are dropped, not retried: retrying can't fix them.
    log('runner_event_rejected', { queueJobId: event.jobId });
    return;
  }
  switch (parsed.kind) {
    case 'migrate':
      await runMigrations();
      return;
    case 'ping':
      log('runner_ping', { runId: parsed.runId, queueJobId: event.jobId });
      return;
  }
}
