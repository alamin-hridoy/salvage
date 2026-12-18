import { useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage from '@atlaskit/section-message';
import { cancelRun, getRun, getRunReport, type ProblemGroup, type RunReport, type RunSummary } from '../api';
import { describeError } from '../imports/messages';
import { ErrorMessage } from '../ui/ErrorMessage';
import { CellsTable, type CellFilter } from './CellsTable';
import { fetchCells, planCsv } from './plan-csv';
import { cellLook, isActive, kindName, runFailure, runLook, statusesOf } from './status';

const POLL_MS = 2_000;
const ALL: CellFilter = { status: '', code: '' };

function Totals({ run }: { run: RunSummary }) {
  if (run.counts === null) return null;
  const { byStatus, cells, issuesWithChanges } = run.counts;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <dl style={{ display: 'flex', flexWrap: 'wrap', gap: 12, margin: 0, padding: 0 }}>
        {statusesOf(byStatus).map((status) => (
          <div key={status} style={{ border: '1px solid #DCDFE4', borderRadius: 4, padding: '8px 16px', minWidth: 110 }}>
            <dt>
              <Lozenge appearance={cellLook(status).look}>{cellLook(status).label}</Lozenge>
            </dt>
            <dd style={{ margin: 0 }}>
              <strong style={{ fontSize: 24, lineHeight: '32px' }}>{byStatus[status] ?? 0}</strong>
              <br />
              <small>{cellLook(status).help}</small>
            </dd>
          </div>
        ))}
      </dl>
      <p style={{ margin: 0 }}>
        {cells} cells checked. {issuesWithChanges} issues would change. Nothing was written to Jira.
      </p>
    </div>
  );
}

function Problem({ group, targets, onShow }: { group: ProblemGroup; targets: RunReport['targets']; onShow: () => void }) {
  return (
    <li style={{ display: 'grid', gap: 4, padding: '12px 0', borderTop: '1px solid #DCDFE4' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Lozenge appearance={cellLook(group.status).look}>{`${group.count} × ${group.code}`}</Lozenge>
        <Button appearance="subtle" spacing="compact" onClick={onShow}>
          Show these cells
        </Button>
      </div>
      <span>{group.hint}</span>
      <ul style={{ margin: 0, paddingLeft: 16 }}>
        {group.examples.map((e) => (
          <li key={`${e.rowNo}:${e.targetIdx}`} style={{ overflowWrap: 'anywhere' }}>
            <small>
              Row {e.rowNo}
              {e.issueKey !== null && `, ${e.issueKey}`}, {targets[e.targetIdx]?.label ?? 'target'}
              {e.detail !== null && `: ${e.detail}`}
            </small>
          </li>
        ))}
      </ul>
    </li>
  );
}

function PlanDownload({ report }: { report: RunReport }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(
    () => () => {
      if (file !== null) URL.revokeObjectURL(file);
    },
    [file],
  );
  const name = `salvage-plan-${report.run.id.slice(0, 8)}.csv`;
  const onPrepare = async () => {
    setErrors([]);
    setProgress(0);
    try {
      const url = URL.createObjectURL(new Blob([planCsv(await fetchCells(report.run.id, setProgress), report.targets)], { type: 'text/csv;charset=utf-8' }));
      setFile(url);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setProgress(null);
    }
  };
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <Button isLoading={progress !== null} onClick={() => void onPrepare()}>
          Download plan CSV
        </Button>
        <span role="status">
          {progress !== null && `${progress} of ${report.run.counts?.cells ?? '?'} cells…`}
          {/* Browsers only start a download soon after a click, so a long one may need this second click. */}
          {file !== null && progress === null && (
            <a href={file} download={name}>
              Download didn’t start? Save the file
            </a>
          )}
        </span>
      </div>
      <ErrorMessage title="Plan not downloaded" lines={errors} />
    </div>
  );
}

/** One run: live progress, then totals, problems by cause and the cells. */
export function RunDetail({ runId, jobName, onFinished }: { runId: string; jobName: string | null; onFinished: () => void }) {
  const [run, setRun] = useState<RunSummary | null>(null);
  const [report, setReport] = useState<RunReport | null>(null);
  const [filter, setFilter] = useState<CellFilter>(ALL);
  const [errors, setErrors] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let seenActive = false;
    setRun(null);
    setReport(null);
    setFilter(ALL);
    setErrors([]);
    const poll = async () => {
      try {
        const next = await getRun(runId);
        if (!active) return;
        setRun(next);
        setErrors([]);
        if (isActive(next.status)) {
          seenActive = true;
          timer = window.setTimeout(() => void poll(), POLL_MS);
          return;
        }
        if (seenActive) onFinished();
        if (next.status !== 'DONE') return;
        const full = await getRunReport(runId);
        if (active) setReport(full);
      } catch (error) {
        if (!active) return;
        setErrors(describeError(error));
        timer = window.setTimeout(() => void poll(), POLL_MS * 3);
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [runId, onFinished]);

  const onCancel = async () => {
    setCancelling(true);
    try {
      setRun(await cancelRun(runId));
      onFinished();
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setCancelling(false);
    }
  };

  if (run === null) return errors.length === 0 ? <p role="status">Loading the run…</p> : <ErrorMessage title="Run not loaded" lines={errors} />;
  const active = isActive(run.status);
  return (
    <section style={{ display: 'grid', gap: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Heading size="medium">{`${kindName(run.kind)}: ${jobName ?? 'deleted import'}`}</Heading>
        <Lozenge appearance={runLook(run.status).look}>{runLook(run.status).label}</Lozenge>
      </div>
      <ErrorMessage title="Connection problem" lines={errors} />
      {active && (
        <div style={{ display: 'grid', gap: 8 }}>
          <ProgressBar ariaLabel="Rows checked" value={run.rowCount === 0 ? 0 : run.cursorRow / run.rowCount} isIndeterminate={run.status === 'QUEUED'} />
          <span role="status">
            {run.status === 'QUEUED' ? 'Waiting to start…' : `${run.cursorRow} of ${run.rowCount} rows checked`}
          </span>
          <div>
            <Button isLoading={cancelling} onClick={() => void onCancel()}>
              Cancel run
            </Button>
          </div>
        </div>
      )}
      {run.status === 'FAILED' && (
        <SectionMessage appearance="error" title="This run failed">
          <p>{runFailure(run.errorCode)} Nothing was written to Jira.</p>
        </SectionMessage>
      )}
      {run.status === 'CANCELLED' && <p>Cancelled after {run.cursorRow} rows. Nothing was written to Jira.</p>}
      <Totals run={run} />
      {run.status === 'DONE' && report === null && errors.length === 0 && <p role="status">Loading the report…</p>}
      {report !== null && (
        <>
          <PlanDownload report={report} />
          <section style={{ display: 'grid', gap: 8 }}>
            <Heading size="small">Problems to fix</Heading>
            {report.problems.length === 0 ? (
              <p>No problems found.</p>
            ) : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                {report.problems.map((group) => (
                  <Problem key={`${group.status}:${group.code}`} group={group} targets={report.targets} onShow={() => setFilter({ status: group.status, code: group.code })} />
                ))}
              </ul>
            )}
          </section>
          <CellsTable report={report} filter={filter} onFilter={setFilter} />
        </>
      )}
    </section>
  );
}
