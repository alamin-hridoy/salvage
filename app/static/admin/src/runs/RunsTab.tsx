import { useCallback, useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { listRuns, type RunSummary } from '../api';
import { describeError } from '../imports/messages';
import { ErrorMessage } from '../ui/ErrorMessage';
import { RunDetail } from './RunDetail';
import { isActive, kindName, runLook } from './status';

const HEAD = {
  cells: [
    { key: 'import', content: 'Import' },
    { key: 'kind', content: 'Run' },
    { key: 'status', content: 'Status' },
    { key: 'problems', content: 'Problems' },
    { key: 'started', content: 'Started' },
    { key: 'actions', content: '' },
  ],
};

function problems(run: RunSummary): string {
  if (run.counts === null) return isActive(run.status) ? '…' : '—';
  return String(Object.values(run.counts.problemsByCode).reduce((sum, n) => sum + n, 0));
}

/** The Runs tab: every run, newest first, and the selected one. */
export function RunsTab({ selectedId, onSelect }: { selectedId: string | null; onSelect: (runId: string) => void }) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const load = useCallback(async () => {
    setErrors([]);
    try {
      setRuns(await listRuns());
    } catch (error) {
      setErrors(describeError(error));
    }
  }, []);
  // Also when a new run is selected, so a run started on the Mapping tab shows up.
  useEffect(() => void load(), [load, selectedId]);

  /** Undefined until the list has the run, and again once its import is deleted. */
  const selected = runs?.find((r) => r.id === selectedId);
  const rows = (runs ?? []).map((run) => ({
    key: run.id,
    isHighlighted: run.id === selectedId,
    cells: [
      { key: 'import', content: run.jobName ?? 'Deleted import' },
      { key: 'kind', content: kindName(run.kind) },
      { key: 'status', content: <Lozenge appearance={runLook(run.status).look}>{runLook(run.status).label}</Lozenge> },
      { key: 'problems', content: problems(run) },
      { key: 'started', content: new Date(run.startedAt).toLocaleString() },
      {
        key: 'actions',
        content: (
          <Button appearance="subtle" onClick={() => onSelect(run.id)}>
            View
          </Button>
        ),
      },
    ],
  }));
  return (
    <div style={{ display: 'grid', gap: 24, paddingTop: 16, width: '100%' }}>
      <section style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Heading size="small">Runs</Heading>
          <Button appearance="subtle" spacing="compact" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
        <DynamicTable head={HEAD} rows={rows} isLoading={runs === null && errors.length === 0} emptyView={<p>No runs yet. Approve a mapping, then start a dry run.</p>} />
      </section>
      <ErrorMessage title="Runs not loaded" lines={errors} />
      {selected !== undefined && <RunDetail key={selected.id} runId={selected.id} jobName={selected.jobName} onFinished={load} onStarted={onSelect} />}
    </div>
  );
}
