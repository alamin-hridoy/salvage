import { log } from '../core/log';
import { pushPrivacyCheck } from './queue';

/** Scheduled trigger, weekly: queue the account check, so it has retries and never overlaps a run (ADR-014). */
export async function handler(): Promise<void> {
  const queueJobId = await pushPrivacyCheck();
  log('privacy_check_queued', { queueJobId });
}
