import { z } from 'zod';
import { approve, getMapping, lastApproved } from '../adapters/store/mapping-repo';
import { JobIdInput } from '../core/jobs/inputs';
import { log } from '../core/log';
import { ResolverFailure } from '../services/failure';
import { requireJob } from '../services/jobs';
import { checkMapping, fieldOptions, readStored, saveDraftFor, siteFields, suggestFor } from '../services/mapping';
import type { ApproveMappingData, FieldOptionsData, FieldsData, MappingData, SaveMappingData, SuggestData } from '../shared/resolver-types';
import { actor, audit, caller, parse } from './common';
import { guarded, type Handler } from './guarded';

const FieldIdInput = z.strictObject({ fieldId: z.string().regex(/^[a-zA-Z0-9_]{1,64}$/) });
const SaveInput = z.strictObject({ jobId: z.uuid(), mapping: z.unknown() });
const ApproveInput = z.strictObject({ jobId: z.uuid(), hash: z.string().regex(/^[0-9a-f]{64}$/) });

const listFieldsResolver = guarded<FieldsData>('listFields', async () => ({ fields: await siteFields() }));

const getFieldOptions = guarded<FieldOptionsData>('getFieldOptions', async (request) => ({
  options: await fieldOptions(parse(FieldIdInput, request.payload).fieldId),
}));

const suggest = guarded<SuggestData>('suggestMapping', async (request) => suggestFor(await requireJob(parse(JobIdInput, request.payload).jobId)));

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

const saveDraftMapping = guarded<SaveMappingData>('saveDraftMapping', async (request) => {
  const input = parse(SaveInput, request.payload);
  return saveDraftFor(await requireJob(input.jobId), input.mapping, caller(request));
});

/** Only this resolver, behind a button, can approve (SPEC §2 item 4). It approves exactly the mapping the admin saw. */
const approveMapping = guarded<ApproveMappingData>('approveMapping', async (request) => {
  const input = parse(ApproveInput, request.payload);
  const job = await requireJob(input.jobId);
  const stored = await getMapping(job.id);
  if (stored === null) throw new ResolverFailure('WRONG_STATE');
  if (stored.hash !== input.hash) throw new ResolverFailure('STALE_MAPPING');
  const issues = await checkMapping(job, readStored(stored.json), await siteFields());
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
