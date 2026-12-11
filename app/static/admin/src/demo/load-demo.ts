// The fictional fixtures (fixtures/README.md), bundled into the UI at build time (SPEC §2 item 9).
import exportCsv from '../../../../../fixtures/risk-register-export.csv?raw';
import issueIdMapCsv from '../../../../../fixtures/issue-id-map.csv?raw';
import userMapCsv from '../../../../../fixtures/user-map.csv?raw';
import { fillAdminEmail } from '../../../../src/core/lookups/lookup';
import type { JobDetail } from '../api';
import { readCsvFile, type ParsedCsv } from '../imports/read-file';
import { uploadImport, uploadLookupFile, type UploadProgress } from '../imports/upload';

export const DEMO_JOB_NAME = 'Demo: Risk Register DC 4.2';

async function parse(name: string, text: string): Promise<ParsedCsv> {
  const result = await readCsvFile(new File([text], name, { type: 'text/csv' }));
  // The bundled fixtures are known-good; a failure here is a build problem, not user input.
  if (!result.ok) throw new Error(`Demo file ${name} failed to read: ${result.error.code}`);
  return result.csv;
}

/**
 * Creates a demo import through exactly the same path as a real upload: the export, then the
 * issue ID map, then the user map with `{{ADMIN_EMAIL}}` replaced by the admin's own email.
 */
export async function loadDemoData(email: string, onProgress: (progress: UploadProgress) => void): Promise<JobDetail> {
  const exported = await parse('risk-register-export.csv', exportCsv);
  const job = await uploadImport(exported, DEMO_JOB_NAME, 'demo', onProgress);
  await uploadLookupFile(job.id, 'issueIdMap', await parse('issue-id-map.csv', issueIdMapCsv));
  await uploadLookupFile(job.id, 'userMap', await parse('user-map.csv', fillAdminEmail(userMapCsv, email)));
  return job;
}
