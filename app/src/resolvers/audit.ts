import { z } from 'zod';
import { userClient } from '../adapters/jira/client';
import { displayNames } from '../adapters/jira/users';
import { listAudit, listJobs } from '../adapters/store/repos';
import { errorCode } from '../core/errors';
import { log } from '../core/log';
import type { AuditData } from '../shared/resolver-types';
import { parse } from './common';
import { guarded, type Handler } from './guarded';

/** One page never has more people than `displayNames` can look up at once. */
export const AUDIT_PAGE = 100;
const AuditInput = z.strictObject({
  after: z.strictObject({ at: z.iso.datetime(), id: z.string().min(1).max(36) }).nullable(),
  limit: z.int().min(1).max(AUDIT_PAGE),
});

const isAccount = (actor: string) => actor !== 'salvage' && actor !== 'unknown';

/** One page of the audit trail, newest first. Names are looked up now and never stored. */
const listAuditResolver = guarded<AuditData>('listAudit', async (request) => {
  const { after, limit } = parse(AuditInput, request.payload);
  const [records, jobs] = await Promise.all([listAudit(after === null ? null : { at: new Date(after.at), id: after.id }, limit), listJobs()]);
  let names = new Map<string, string>();
  try {
    names = await displayNames(userClient, [...new Set(records.map((r) => r.actor).filter(isAccount))]);
  } catch (error) {
    // The trail is still useful without names.
    log('audit_names_failed', { code: errorCode(error) });
  }
  const jobNames = new Map(jobs.map((j) => [j.id, j.name]));
  const last = records.at(-1);
  return {
    lines: records.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      actorId: r.actor,
      actorName: names.get(r.actor) ?? null,
      action: r.action,
      jobId: r.jobId,
      jobName: r.jobId === null ? null : (jobNames.get(r.jobId) ?? null),
      runId: r.runId,
      details: r.details,
    })),
    next: last === undefined || records.length < limit ? null : { at: last.at.toISOString(), id: last.id },
  };
});

export const auditResolvers: Readonly<Record<string, Handler<unknown>>> = { listAudit: listAuditResolver };
