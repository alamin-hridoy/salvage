import { assertAdmin } from './adapters/jira/permissions';
import { schemaReady } from './adapters/store/migrations';
import { errorCode } from './core/errors';
import { log } from './core/log';
import { pushMigrate } from './runner/queue';

export type GuardOutcome = 'ok' | 'forbidden' | 'not_ready';

/**
 * The first thing every resolver and Rovo action runs:
 * 1. ADMINISTER check as the calling user (fails closed on any error).
 * 2. Schema check; if migrations are pending, queue one (serialised by concurrency key) and stop.
 * Non-admins never reach step 2, so they can't trigger migrations.
 */
export async function guard(entry: string): Promise<GuardOutcome> {
  try {
    await assertAdmin();
  } catch (error) {
    log('guard_denied', { entry, code: errorCode(error) });
    return 'forbidden';
  }
  if (await schemaReady()) return 'ok';
  try {
    const queueJobId = await pushMigrate();
    log('migrate_queued', { entry, queueJobId });
  } catch (error) {
    log('migrate_queue_failed', { entry, code: errorCode(error) });
  }
  return 'not_ready';
}
