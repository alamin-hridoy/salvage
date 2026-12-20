import { useCallback, useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import { listAudit, type AuditData, type AuditLine } from '../api';
import { describeError } from '../imports/messages';
import { ErrorMessage } from '../ui/ErrorMessage';
import { actionText, actorText, auditCsv, detailText } from './audit-text';

const PAGE = 50;
const EXPORT_PAGE = 100;

const HEAD = {
  cells: [
    { key: 'at', content: 'When', width: 18 },
    { key: 'who', content: 'Who', width: 16 },
    { key: 'what', content: 'What', width: 20 },
    { key: 'import', content: 'Import', width: 18 },
    { key: 'details', content: 'Details', width: 28 },
  ],
};

const wrap = (text: string) => <span style={{ overflowWrap: 'anywhere' }}>{text}</span>;

/** Who did what and when. Holds counts and hashes only, and outlives a deleted import. */
export function AuditTab() {
  const [lines, setLines] = useState<AuditLine[] | null>(null);
  const [next, setNext] = useState<AuditData['next']>(null);
  const [busy, setBusy] = useState<'more' | 'export' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const load = useCallback(async (after: AuditData['next']) => {
    setErrors([]);
    setBusy('more');
    try {
      const page = await listAudit(after, PAGE);
      setLines((current) => (after === null ? page.lines : [...(current ?? []), ...page.lines]));
      setNext(page.next);
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setBusy(null);
    }
  }, []);
  useEffect(() => void load(null), [load]);

  const onExport = async () => {
    setErrors([]);
    setBusy('export');
    try {
      const all: AuditLine[] = [];
      let after: AuditData['next'] = null;
      do {
        const page: AuditData = await listAudit(after, EXPORT_PAGE);
        all.push(...page.lines);
        after = page.next;
      } while (after !== null);
      const url = URL.createObjectURL(new Blob([auditCsv(all)], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'salvage-audit.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setBusy(null);
    }
  };

  const rows = (lines ?? []).map((line) => ({
    key: line.id,
    cells: [
      { key: 'at', content: new Date(line.at).toLocaleString() },
      { key: 'who', content: wrap(actorText(line)) },
      { key: 'what', content: actionText(line) },
      { key: 'import', content: wrap(line.jobName ?? (line.jobId === null ? '' : 'Deleted import')) },
      { key: 'details', content: wrap(detailText(line)) },
    ],
  }));
  return (
    <div style={{ display: 'grid', gap: 16, paddingTop: 16, width: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Heading size="small">Audit</Heading>
        <Button appearance="subtle" spacing="compact" isDisabled={busy !== null} onClick={() => void load(null)}>
          Refresh
        </Button>
        <Button spacing="compact" isLoading={busy === 'export'} isDisabled={busy !== null || rows.length === 0} onClick={() => void onExport()}>
          Export audit CSV
        </Button>
      </div>
      <p style={{ margin: 0 }}>Who did what, with counts only. Values from your files and issues are never stored here.</p>
      <ErrorMessage title="Audit not loaded" lines={errors} />
      <DynamicTable head={HEAD} rows={rows} isFixedSize isLoading={lines === null && errors.length === 0} emptyView={<p>Nothing has happened yet.</p>} />
      {next !== null && (
        <div>
          <Button isLoading={busy === 'more'} isDisabled={busy !== null} onClick={() => void load(next)}>
            Show older entries
          </Button>
        </div>
      )}
    </div>
  );
}
