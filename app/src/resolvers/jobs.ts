import { randomUUID } from 'node:crypto';
import type { Request } from '@forge/resolver';
import type { z } from 'zod';
import { myEmail } from '../adapters/jira/users';
import {
  clearLookup,
  countLookups,
  countRows,
  deleteJobData,
  getJob,
  insertAudit,
  insertJob,
  insertLookups,
  insertRows,
  listJobs,
  setProfile,
  type AuditAction,
  type AuditDetails,
  type JobRecord,
  type JobSummaryRecord,
} from '../adapters/store/repos';
import { actorAccountId } from '../core/auth/context';
import { validateHeader } from '../core/csv/header';
import {
  AppendRowsInput,
  checkProfile,
  CreateJobInput,
  FinishUploadInput,
  JobIdInput,
  ProfileSchema,
  UploadLookupInput,
} from '../core/jobs/inputs';
import { lookupKey } from '../core/lookups/lookup';
import { log } from '../core/log';
import type {
  AdminEmailData,
  AppendRowsData,
  CreateJobData,
  DeleteJobData,
  JobDetail,
  JobSummary,
  UploadLookupData,
} from '../shared/resolver-types';
import { guarded, ResolverFailure, type Handler } from './guarded';

function parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload);
  if (!result.success) throw new ResolverFailure('INVALID_INPUT');
  return result.data;
}

async function requireJob(jobId: string): Promise<JobRecord> {
  const job = await getJob(jobId);
  if (job === null) throw new ResolverFailure('NOT_FOUND');
  return job;
}

function actor(request: Request): string {
  return actorAccountId(request.context) ?? 'unknown';
}

async function audit(request: Request, action: AuditAction, jobId: string, details: AuditDetails): Promise<void> {
  await insertAudit({ id: randomUUID(), at: new Date(), actor: actor(request), action, jobId, runId: null, details });
}

function summary(job: JobSummaryRecord): JobSummary {
  return {
    id: job.id,
    name: job.name,
    status: job.status,
    fileName: job.fileName,
    rowCount: job.rowCount,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

async function detail(job: JobRecord): Promise<JobDetail> {
  let profile: JobDetail['profile'] = null;
  if (job.profileJson !== null) {
    const parsed = ProfileSchema.safeParse(JSON.parse(job.profileJson));
    if (parsed.success) profile = parsed.data;
    else log('profile_unreadable', { jobId: job.id });
  }
  return { ...summary(job), fileSha256: job.fileSha256, header: job.header, profile, lookups: await countLookups(job.id) };
}

/** Starts an upload: stores the header and expected row count, status NEW. */
const createJob = guarded<CreateJobData>('createJob', async (request) => {
  const input = parse(CreateJobInput, request.payload);
  const header = validateHeader(input.header);
  if (!header.ok) throw new ResolverFailure('BAD_HEADER', { issues: header.issues });
  const jobId = randomUUID();
  await insertJob({
    id: jobId,
    name: input.name,
    fileName: input.fileName,
    fileSha256: input.fileSha256,
    header: header.header,
    rowCount: input.rowCount,
    createdBy: actor(request),
    at: new Date(),
  });
  await audit(request, 'JOB_CREATED', jobId, {
    rowCount: input.rowCount,
    columnCount: header.header.length,
    fileBytes: input.fileBytes,
    fileSha256: input.fileSha256,
    source: input.source,
  });
  log('job_created', { jobId, count: input.rowCount });
  return { jobId };
});

/** Stores one chunk of rows. Safe to retry: the same row numbers are overwritten. */
const appendRows = guarded<AppendRowsData>('appendRows', async (request) => {
  const input = parse(AppendRowsInput, request.payload);
  const job = await requireJob(input.jobId);
  if (job.status !== 'NEW') throw new ResolverFailure('WRONG_STATE');
  const lastRowNo = input.startRowNo + input.rows.length - 1;
  if (lastRowNo > job.rowCount) throw new ResolverFailure('ROW_MISMATCH', { rowNo: lastRowNo, expected: job.rowCount });
  const badIndex = input.rows.findIndex((row) => row.length !== job.header.length);
  if (badIndex >= 0) {
    throw new ResolverFailure('ROW_MISMATCH', { rowNo: input.startRowNo + badIndex, expected: job.header.length });
  }
  await insertRows(job.id, input.startRowNo, input.rows);
  log('rows_appended', { jobId: job.id, count: input.rows.length });
  return { stored: input.rows.length };
});

/** Checks every row arrived, then stores the browser's profile after re-checking it (ADR-009). */
const finishUpload = guarded<JobDetail>('finishUpload', async (request) => {
  const input = parse(FinishUploadInput, request.payload);
  const job = await requireJob(input.jobId);
  if (job.status !== 'NEW' && job.status !== 'PROFILED') throw new ResolverFailure('WRONG_STATE');
  const stored = await countRows(job.id);
  if (stored !== job.rowCount) throw new ResolverFailure('UPLOAD_INCOMPLETE', { expected: job.rowCount, received: stored });
  const checked = checkProfile(input.profile, job.header, job.rowCount);
  if (!checked.ok) throw new ResolverFailure('PROFILE_MISMATCH');
  const at = new Date();
  await setProfile(job.id, JSON.stringify(checked.profile), at);
  log('upload_finished', { jobId: job.id, count: stored });
  return detail({ ...job, status: 'PROFILED', profileJson: JSON.stringify(checked.profile), updatedAt: at });
});

/** Stores one chunk of a lookup map; chunk 0 replaces the old map, the final chunk checks the count. */
const uploadLookup = guarded<UploadLookupData>('uploadLookup', async (request) => {
  const input = parse(UploadLookupInput, request.payload);
  const job = await requireJob(input.jobId);
  if (input.chunkIndex === 0) await clearLookup(job.id, input.kind);
  await insertLookups(
    job.id,
    input.kind,
    input.entries.map(([from, to]) => ({ from: lookupKey(input.kind, from), to })),
  );
  if (!input.final) {
    log('lookup_chunk', { jobId: job.id, kind: input.kind, count: input.entries.length });
    return { kind: input.kind, count: input.entries.length, final: false };
  }
  const count = (await countLookups(job.id))[input.kind];
  if (count !== input.totalEntries) {
    throw new ResolverFailure('LOOKUP_INCOMPLETE', { expected: input.totalEntries, received: count });
  }
  await audit(request, 'LOOKUP_UPLOADED', job.id, { kind: input.kind, count, fileSha256: input.fileSha256 });
  log('lookup_uploaded', { jobId: job.id, kind: input.kind, count });
  return { kind: input.kind, count, final: true };
});

const listJobsResolver = guarded<JobSummary[]>('listJobs', async () => (await listJobs()).map(summary));

const getJobResolver = guarded<JobDetail>('getJob', async (request) => {
  const { jobId } = parse(JobIdInput, request.payload);
  return detail(await requireJob(jobId));
});

/** SPEC §2 item 8: removes rows and lookups, keeps one audit line with counts and the hash. */
const deleteJob = guarded<DeleteJobData>('deleteJob', async (request) => {
  const { jobId } = parse(JobIdInput, request.payload);
  const job = await requireJob(jobId);
  const removed = await deleteJobData(job.id);
  await audit(request, 'JOB_DELETED', job.id, {
    rowCount: removed.rows,
    lookupCount: removed.lookups,
    fileSha256: job.fileSha256,
  });
  log('job_deleted', { jobId: job.id, count: removed.rows });
  return { deleted: true };
});

/** For "Load demo data": the caller's own email, or null if Jira hides it. */
const adminEmail = guarded<AdminEmailData>('adminEmail', async () => ({ email: await myEmail() }));

export const jobResolvers: Readonly<Record<string, Handler<unknown>>> = {
  createJob,
  appendRows,
  finishUpload,
  uploadLookup,
  listJobs: listJobsResolver,
  getJob: getJobResolver,
  deleteJob,
  adminEmail,
};
