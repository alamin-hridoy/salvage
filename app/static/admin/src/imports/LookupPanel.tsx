import { useState, type ChangeEvent } from 'react';
import Heading from '@atlaskit/heading';
import { LOOKUP_HEADERS } from '../../../../src/core/lookups/lookup';
import type { JobDetail, LookupKind } from '../api';
import { ErrorMessage } from '../ui/ErrorMessage';
import { describeError, describeReadError } from './messages';
import { readCsvFile } from './read-file';
import { uploadLookupFile } from './upload';

const LABELS: Record<LookupKind, { title: string; help: string }> = {
  issueIdMap: { title: 'Issue ID map', help: 'Data Center issue ID → Cloud issue key, from the issueIdMap recipe.' },
  userMap: { title: 'User map', help: 'Data Center username → email, from the userMap recipe.' },
};

function LookupRow({ job, kind, onUploaded }: { job: JobDetail; kind: LookupKind; onUploaded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<number | null>(null);
  const inputId = `lookup-${kind}`;

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    setBusy(true);
    setErrors([]);
    setDone(null);
    try {
      const read = await readCsvFile(file);
      if (!read.ok) {
        setErrors(describeReadError(read.error));
        return;
      }
      setDone(await uploadLookupFile(job.id, kind, read.csv));
      onUploaded();
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div>
        <strong>{LABELS[kind].title}</strong> · {job.lookups[kind]} entries loaded
        <br />
        <small>
          {LABELS[kind].help} Header: <code>{LOOKUP_HEADERS[kind].join(',')}</code>
        </small>
      </div>
      <div>
        <label htmlFor={inputId}>Upload {LABELS[kind].title.toLowerCase()} (CSV): </label>
        <input id={inputId} type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => void onFile(e)} />
        {busy && <span aria-live="polite"> Uploading…</span>}
        {done !== null && <span aria-live="polite"> Stored {done} entries.</span>}
      </div>
      <ErrorMessage title={`${LABELS[kind].title} not uploaded`} lines={errors} />
    </div>
  );
}

/** Lookup maps for one import (03-DATA-MODEL "Lookup maps"). A new upload replaces the old map. */
export function LookupPanel({ job, onUploaded }: { job: JobDetail; onUploaded: () => void }) {
  return (
    <section style={{ display: 'grid', gap: 16 }}>
      <Heading size="small">Lookup maps</Heading>
      <LookupRow job={job} kind="issueIdMap" onUploaded={onUploaded} />
      <LookupRow job={job} kind="userMap" onUploaded={onUploaded} />
    </section>
  );
}
