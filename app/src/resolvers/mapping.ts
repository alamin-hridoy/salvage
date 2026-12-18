import { z } from 'zod';
import { userClient } from '../adapters/jira/client';
import { listFields, readSnapshots } from '../adapters/jira/fields';
import { approve, getMapping, lastApproved, saveDraft } from '../adapters/store/mapping-repo';
import { countLookups, type JobRecord } from '../adapters/store/repos';
import { allOptions, type SiteField } from '../core/fields/field';
import { mappingHash } from '../core/hash';
import { JobIdInput, ProfileSchema } from '../core/jobs/inputs';
import { canonicalJson } from '../core/json';
import { log } from '../core/log';
import type { Mapping } from '../core/mapping/schema';
import { suggestMapping } from '../core/mapping/suggest';
import { parseMapping, validateMapping, type MappingIssue } from '../core/mapping/validate';
import type { ApproveMappingData, FieldOptionsData, FieldsData, MappingData, SaveMappingData, SuggestData } from '../shared/resolver-types';
import { actor, audit, parse, requireJob } from './common';
import { guarded, ResolverFailure, type Handler } from './guarded';

const FieldIdInput = z.strictObject({ fieldId: z.string().regex(/^[a-zA-Z0-9_]{1,64}$/) });
const SaveInput = z.strictObject({ jobId: z.uuid(), mapping: z.unknown() });
const ApproveInput = z.strictObject({ jobId: z.uuid(), hash: z.string().regex(/^[0-9a-f]{64}$/) });

function requireProfiled(job: JobRecord): void {
  if (job.status === 'NEW') throw new ResolverFailure('WRONG_STATE');
}

/** A mapping Salvage stored itself. Unreadable means the stored text is damaged, so fail loudly. */
export function readStored(json: string): Mapping {
  const parsed = parseMapping(JSON.parse(json));
  if (!parsed.ok) throw new Error('STORED_MAPPING_UNREADABLE');
  return parsed.mapping;
}

export async function checkMapping(job: JobRecord, mapping: Mapping, fields: readonly SiteField[]): Promise<MappingIssue[]> {
  return validateMapping(mapping, {
    header: job.header,
    fields: new Map(fields.map((f) => [f.id, f.kind])),
    lookups: await countLookups(job.id),
  });
}

const listFieldsResolver = guarded<FieldsData>('listFields', async () => ({ fields: await listFields(userClient) }));

/** Options across every context of a select field, for the option map editor. */
const getFieldOptions = guarded<FieldOptionsData>('getFieldOptions', async (request) => {
  const { fieldId } = parse(FieldIdInput, request.payload);
  const field = (await listFields(userClient)).find((f) => f.id === fieldId);
  if (field === undefined) throw new ResolverFailure('NOT_FOUND');
  const [snapshot] = await readSnapshots(userClient, [field]);
  return { options: allOptions(snapshot?.contexts ?? []) };
});

const suggest = guarded<SuggestData>('suggestMapping', async (request) => {
  const { jobId } = parse(JobIdInput, request.payload);
  const job = await requireJob(jobId);
  requireProfiled(job);
  const profile = ProfileSchema.safeParse(JSON.parse(job.profileJson ?? 'null'));
  if (!profile.success) throw new ResolverFailure('WRONG_STATE');
  const suggestion = suggestMapping(profile.data, await listFields(userClient));
  log('mapping_suggested', { jobId, count: suggestion.targets.length });
  return suggestion;
});

const getMappingResolver = guarded<MappingData>('getMapping', async (request) => {
  const { jobId } = parse(JobIdInput, request.payload);
  const job = await requireJob(jobId);
  const [stored, approved] = await Promise.all([getMapping(job.id), lastApproved(job.id)]);
  return {
    mapping: stored === null ? null : readStored(stored.json),
    hash: stored?.hash ?? null,
    state: stored === null ? null : stored.state === 'APPROVED' ? 'APPROVED' : 'DRAFT',
    source: stored?.source ?? null,
    approved: approved === null ? null : { mapping: readStored(approved.json), hash: approved.hash, approvedAt: approved.approvedAt.toISOString() },
  };
});

/** Saves a valid mapping as DRAFT. An invalid one isn't stored; its problems come back instead. */
const saveDraftMapping = guarded<SaveMappingData>('saveDraftMapping', async (request) => {
  const input = parse(SaveInput, request.payload);
  const job = await requireJob(input.jobId);
  requireProfiled(job);
  const parsed = parseMapping(input.mapping);
  if (!parsed.ok) return { saved: false, issues: parsed.issues };
  const issues = await checkMapping(job, parsed.mapping, await listFields(userClient));
  if (issues.length > 0) return { saved: false, issues };
  const hash = mappingHash(parsed.mapping);
  await saveDraft(job.id, canonicalJson(parsed.mapping), hash, 'ui', new Date());
  await audit(request, 'MAPPING_SAVED', job.id, { mappingHash: hash, targetCount: parsed.mapping.targets.length, source: 'ui' });
  log('mapping_saved', { jobId: job.id, count: parsed.mapping.targets.length });
  return { saved: true, hash };
});

/** Only this resolver, behind a button, can approve (SPEC §2 item 4). It approves exactly the mapping the admin saw. */
const approveMapping = guarded<ApproveMappingData>('approveMapping', async (request) => {
  const input = parse(ApproveInput, request.payload);
  const job = await requireJob(input.jobId);
  const stored = await getMapping(job.id);
  if (stored === null) throw new ResolverFailure('WRONG_STATE');
  if (stored.hash !== input.hash) throw new ResolverFailure('STALE_MAPPING');
  const issues = await checkMapping(job, readStored(stored.json), await listFields(userClient));
  if (issues.length > 0) return { approved: false, issues };
  await approve(job.id, { hash: stored.hash, json: stored.json, approvedBy: actor(request), at: new Date() });
  await audit(request, 'MAPPING_APPROVED', job.id, { mappingHash: stored.hash, source: stored.source });
  log('mapping_approved', { jobId: job.id });
  return { approved: true, hash: stored.hash };
});

export const mappingResolvers: Readonly<Record<string, Handler<unknown>>> = {
  listFields: listFieldsResolver,
  getFieldOptions,
  suggestMapping: suggest,
  getMapping: getMappingResolver,
  saveDraftMapping,
  approveMapping,
};
