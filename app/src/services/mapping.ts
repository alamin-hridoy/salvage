import { userClient } from '../adapters/jira/client';
import { listFields, readSnapshots } from '../adapters/jira/fields';
import { getMapping, saveDraft } from '../adapters/store/mapping-repo';
import { countLookups, type JobRecord } from '../adapters/store/repos';
import type { Profile } from '../core/csv/profile';
import { allOptions, type FieldOption, type SiteField } from '../core/fields/field';
import { mappingHash } from '../core/hash';
import { ProfileSchema } from '../core/jobs/inputs';
import { canonicalJson } from '../core/json';
import { log } from '../core/log';
import type { LookupKind } from '../core/lookups/lookup';
import type { Mapping } from '../core/mapping/schema';
import { suggestMapping, type Suggestion } from '../core/mapping/suggest';
import { parseMapping, validateMapping, type MappingIssue } from '../core/mapping/validate';
import type { SaveMappingData } from '../shared/resolver-types';
import { ResolverFailure } from './failure';
import { writeAudit, type Caller } from './jobs';

/** Mapping work the admin page and the Rovo agent share. Nothing here can approve a mapping. */

export function requireProfile(job: JobRecord): Profile {
  if (job.status === 'NEW') throw new ResolverFailure('WRONG_STATE');
  const profile = ProfileSchema.safeParse(JSON.parse(job.profileJson ?? 'null'));
  if (!profile.success) throw new ResolverFailure('WRONG_STATE');
  return profile.data;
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

export const siteFields = (): Promise<SiteField[]> => listFields(userClient);

/** Options across every context of a select field. */
export async function fieldOptions(fieldId: string): Promise<FieldOption[]> {
  const field = (await siteFields()).find((f) => f.id === fieldId);
  if (field === undefined) throw new ResolverFailure('NOT_FOUND');
  const [snapshot] = await readSnapshots(userClient, [field]);
  return allOptions(snapshot?.contexts ?? []);
}

export async function suggestFor(job: JobRecord): Promise<Suggestion> {
  const suggestion = suggestMapping(requireProfile(job), await siteFields());
  log('mapping_suggested', { jobId: job.id, count: suggestion.targets.length });
  return suggestion;
}

export interface MappingOverview {
  profile: Profile;
  lookups: Record<LookupKind, number>;
  current: { state: string; mapping: Mapping } | null;
  /** Only when nothing is stored yet. */
  suggestion: Suggestion | null;
}

/** What the agent needs to start a mapping or carry on with one. */
export async function mappingOverview(job: JobRecord): Promise<MappingOverview> {
  const profile = requireProfile(job);
  const [stored, lookups] = await Promise.all([getMapping(job.id), countLookups(job.id)]);
  return {
    profile,
    lookups,
    current: stored === null ? null : { state: stored.state, mapping: readStored(stored.json) },
    suggestion: stored === null ? await suggestFor(job) : null,
  };
}

/** Saves a valid mapping as DRAFT. An invalid one isn't stored; its problems come back instead. */
export async function saveDraftFor(job: JobRecord, input: unknown, caller: Caller): Promise<SaveMappingData> {
  if (job.status === 'NEW') throw new ResolverFailure('WRONG_STATE');
  const parsed = parseMapping(input);
  if (!parsed.ok) return { saved: false, issues: parsed.issues };
  const issues = await checkMapping(job, parsed.mapping, await siteFields());
  if (issues.length > 0) return { saved: false, issues };
  const hash = mappingHash(parsed.mapping);
  await saveDraft(job.id, canonicalJson(parsed.mapping), hash, caller.source, new Date());
  await writeAudit(caller.accountId, 'MAPPING_SAVED', job.id, { mappingHash: hash, targetCount: parsed.mapping.targets.length, source: caller.source });
  log('mapping_saved', { jobId: job.id, count: parsed.mapping.targets.length });
  return { saved: true, hash };
}
