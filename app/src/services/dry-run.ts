import { userClient } from '../adapters/jira/client';
import { readSnapshots } from '../adapters/jira/fields';
import { getMapping, getMappingVersion } from '../adapters/store/mapping-repo';
import type { JobRecord } from '../adapters/store/repos';
import { hasActiveRun } from '../adapters/store/run-repo';
import { mappedFieldIds } from '../core/mapping/validate';
import type { StartRunData } from '../shared/resolver-types';
import { ResolverFailure } from './failure';
import type { Caller } from './jobs';
import { launchRun } from './launch';
import { checkMapping, readStored, siteFields } from './mapping';

/**
 * Starts a dry run of the approved mapping (SPEC §5). Reads the mapped fields as the admin and stores
 * them with the run, because the background job has no user (ADR-010). Writes nothing to Jira.
 */
export async function startDryRun(job: JobRecord, caller: Caller): Promise<StartRunData> {
  const stored = await getMapping(job.id);
  if (stored?.state !== 'APPROVED') throw new ResolverFailure('NOT_APPROVED');
  const version = await getMappingVersion(job.id, stored.hash);
  if (version === null) throw new ResolverFailure('NOT_APPROVED');
  if (await hasActiveRun(job.id)) throw new ResolverFailure('RUN_ACTIVE');
  const mapping = readStored(version.json);
  const fields = await siteFields();
  // Fields or lookup maps may have changed since the approval.
  if ((await checkMapping(job, mapping, fields)).length > 0) throw new ResolverFailure('MAPPING_INVALID');
  const used = new Set(mappedFieldIds(mapping));
  const snapshots = await readSnapshots(userClient, fields.filter((f) => used.has(f.id)));
  return launchRun(
    job,
    { kind: 'DRY_RUN', parentRunId: null, mappingHash: version.hash, fileSha256: job.fileSha256, fieldsJson: JSON.stringify(snapshots), rowCount: job.rowCount },
    caller,
  );
}
