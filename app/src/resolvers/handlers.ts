import { randomUUID } from 'node:crypto';
import type { Request } from '@forge/resolver';
import { countAudit, insertAudit } from '../adapters/store/repos';
import { actorAccountId } from '../core/auth/context';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import { guard } from '../guard';
import { pushPing } from '../runner/queue';
import type { HelloData, PingData, ResolverResult } from '../shared/resolver-types';

type Handler<T> = (request: Request) => Promise<ResolverResult<T>>;

/** Wraps a resolver body so it only runs for admins, on a migrated schema (rule 5, ADR-007). */
function guarded<T>(entry: string, body: (request: Request) => Promise<T>): Handler<T> {
  return async (request) => {
    const outcome = await guard(entry);
    if (outcome === 'forbidden') return { ok: false, error: 'FORBIDDEN' };
    if (outcome === 'not_ready') return { ok: true, schemaReady: false };
    try {
      return { ok: true, schemaReady: true, data: await body(request) };
    } catch (error) {
      log('resolver_failed', { entry, code: errorCode(error) });
      return { ok: false, error: 'INTERNAL' };
    }
  };
}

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
export const resolverHandlers: Readonly<Record<string, Handler<unknown>>> = { hello, ping };
