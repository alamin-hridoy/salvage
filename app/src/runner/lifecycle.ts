import { log } from '../core/log';
import { pushMigrate } from './queue';

/** Trigger on avi:forge:installed:app and avi:forge:upgraded:app: queue the schema migration (ADR-007). */
export async function handler(): Promise<void> {
  const queueJobId = await pushMigrate();
  log('lifecycle_migrate_queued', { queueJobId });
}
