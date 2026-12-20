import { useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { getRunCells, type RunCellsData, type RunReport } from '../api';
import { describeError } from '../imports/messages';
import { Choice } from '../ui/Choice';
import { ErrorMessage } from '../ui/ErrorMessage';
import { cellLook, reasonText, statusChoices } from './status';

const PAGE = 50;
const START = { afterRow: 0, afterTarget: -1 };

export interface CellFilter {
  status: string;
  code: string;
}

const VALUES: Readonly<Record<string, [string, string]>> = { DRY_RUN: ['In Jira now', 'New value'], APPLY: ['Old value', 'New value'], ROLLBACK: ['Imported value', 'Restored value'] };

const head = (kind: string) => ({
  cells: [
    { key: 'row', content: 'Row', width: 6 },
    { key: 'issue', content: 'Issue', width: 11 },
    { key: 'target', content: 'Target', width: 18 },
    { key: 'status', content: 'Status', width: 12 },
    { key: 'before', content: VALUES[kind]?.[0] ?? 'Before', width: 18 },
    { key: 'after', content: VALUES[kind]?.[1] ?? 'After', width: 18 },
    { key: 'why', content: 'Reason', width: 17 },
  ],
});

const wrap = (text: string | null) => <span style={{ overflowWrap: 'anywhere' }}>{text ?? ''}</span>;

/** Every cell of a run that has ended, 50 at a time, filtered by status and code. */
export function CellsTable({ report, filter, onFilter }: { report: RunReport; filter: CellFilter; onFilter: (filter: CellFilter) => void }) {
  const { run, targets } = report;
  const counts = run.counts?.byStatus ?? {};
  /** Where each page starts; the last one is on screen. */
  const [starts, setStarts] = useState([START]);
  const [data, setData] = useState<RunCellsData | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const start = starts.at(-1) ?? START;

  useEffect(() => setStarts([START]), [run.id, filter.status, filter.code]);
  useEffect(() => {
    let active = true;
    setErrors([]);
    getRunCells({ runId: run.id, status: filter.status || null, code: filter.code || null, ...start, limit: PAGE }).then(
      (next) => {
        if (active) setData(next);
      },
      (error: unknown) => {
        if (active) setErrors(describeError(error));
      },
    );
    return () => {
      active = false;
    };
  }, [run.id, filter.status, filter.code, start]);

  const next = data?.next ?? null;
  const codes = Object.entries(run.counts?.problemsByCode ?? {}).sort((a, b) => b[1] - a[1]);
  const rows = (data?.cells ?? []).map((c) => ({
    key: `${c.rowNo}:${c.targetIdx}`,
    cells: [
      { key: 'row', content: c.rowNo },
      { key: 'issue', content: c.issueKey ?? '—' },
      { key: 'target', content: wrap(targets[c.targetIdx]?.label ?? null) },
      { key: 'status', content: <Lozenge appearance={cellLook(c.status, run.kind).look}>{cellLook(c.status, run.kind).label}</Lozenge> },
      { key: 'before', content: wrap(c.beforeText) },
      { key: 'after', content: wrap(c.afterText) },
      { key: 'why', content: wrap(reasonText(c.code, c.detail)) },
    ],
  }));

  return (
    <section style={{ display: 'grid', gap: 12 }}>
      <Heading size="small">All cells</Heading>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Choice id="cells-status" label="Status" value={filter.status} options={statusChoices(counts, run.kind)} onChange={(status) => onFilter({ status, code: '' })} />
        <Choice
          id="cells-code"
          label="Problem"
          width={280}
          value={filter.code}
          options={[{ value: '', label: 'Any' }, ...codes.map(([value, count]) => ({ value, label: `${value} (${count})` }))]}
          onChange={(code) => onFilter({ status: '', code })}
        />
      </div>
      <ErrorMessage title="Cells not loaded" lines={errors} />
      <DynamicTable head={head(run.kind)} rows={rows} isFixedSize isLoading={data === null && errors.length === 0} emptyView={<p>No cells match these filters.</p>} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button isDisabled={starts.length < 2} onClick={() => setStarts((s) => s.slice(0, -1))}>
          Previous
        </Button>
        <Button isDisabled={next === null} onClick={() => next !== null && setStarts((s) => [...s, next])}>
          Next
        </Button>
        <small>Page {starts.length}</small>
      </div>
    </section>
  );
}
