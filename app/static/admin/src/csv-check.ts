import Papa from 'papaparse';

/**
 * M0 spike for FORGE-NOTES V17: proves papaparse runs under the default Custom UI CSP
 * (bundled, main thread, no workers). Replaced by the real upload flow in M1.
 */
export function papaparseWorks(): boolean {
  const result = Papa.parse<Record<string, string>>('issue_key,score\nACME-1,7\n', {
    header: true,
    skipEmptyLines: true,
    worker: false,
  });
  return result.errors.length === 0 && result.data.length === 1 && result.data[0]?.score === '7';
}
