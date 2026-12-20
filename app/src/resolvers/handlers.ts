import { randomUUID } from 'node:crypto';
import { countAudit, insertAudit } from '../adapters/store/repos';
import { actorAccountId } from '../core/auth/context';
import { log } from '../core/log';
import { pushPing } from '../runner/queue';
import type { HelloData, PingData } from '../shared/resolver-types';
import { auditResolvers } from './audit';
import { guarded, type Handler } from './guarded';
import { jobResolvers } from './jobs';
import { mappingResolvers } from './mapping';
import { runResolvers } from './runs';

const hello = guarded<HelloData>('hello', () => Promise.resolve({ message: 'Hello from Salvage.' }));

/** M0 spike: one SQL insert + count, and one queue push the consumer logs. */
const ping = guarded<PingData>('ping', async (request) => {
  const runId = randomUUID();
  await insertAudit({
    id: randomUUID(),
    at: new Date(),
    actor: actorAccountId(request.context) ?? 'unknown',
    action: 'PING',
    jobId: null,
    runId,
    details: { source: 'ui' },
  });
  const auditRows = await countAudit();
  const queueJobId = await pushPing(runId);
  log('ping', { runId, count: auditRows, queueJobId });
  return { auditRows, runId };
});

/** Every resolver the Custom UI can call. The guard table test iterates this map. */
export const resolverHandlers: Readonly<Record<string, Handler<unknown>>> = {
  hello,
  ping,
  ...jobResolvers,
  ...mappingResolvers,
  ...runResolvers,
  ...auditResolvers,
};
