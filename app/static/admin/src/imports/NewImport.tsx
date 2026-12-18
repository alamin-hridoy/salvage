import { useState, type ChangeEvent } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage from '@atlaskit/section-message';
import Textfield from '@atlaskit/textfield';
import { EMAIL_RE } from '../../../../src/core/csv/profile';
import { detectLookupKind } from '../../../../src/core/lookups/lookup';
import { adminEmail, type JobDetail } from '../api';
import { loadDemoData } from '../demo/load-demo';
import { ErrorMessage } from '../ui/ErrorMessage';
import { describeError, describeReadError } from './messages';
import { readCsvFile, type Delimiter, type ParsedCsv } from './read-file';
import { uploadImport, type UploadProgress } from './upload';

const DELIMITERS: { value: Delimiter; label: string }[] = [
  { value: 'auto', label: 'Detect automatically' },
  { value: ',', label: 'Comma (,)' },
  { value: ';', label: 'Semicolon (;)' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe (|)' },
];

const MAP_NAMES = { issueIdMap: 'issue ID map', userMap: 'user map' } as const;

const delimiterName = (d: string) => (d === '\t' ? 'tab' : d === ',' ? 'comma' : d === ';' ? 'semicolon' : d === '|' ? 'pipe' : d);

/** New import (SPEC §2 item 1) and "Load demo data" (item 9). */
export function NewImport({ onCreated }: { onCreated: (job: JobDetail) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [delimiter, setDelimiter] = useState<Delimiter>('auto');
  const [csv, setCsv] = useState<ParsedCsv | null>(null);
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [askEmail, setAskEmail] = useState(false);
  const [email, setEmail] = useState('');
  /** Changing the key remounts the file input, which clears the chosen file after an upload. */
  const [inputKey, setInputKey] = useState(0);

  const read = async (next: File, nextDelimiter: Delimiter) => {
    setErrors([]);
    setCsv(null);
    const result = await readCsvFile(next, nextDelimiter);
    if (result.ok) setCsv(result.csv);
    else setErrors(describeReadError(result.error));
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null;
    setFile(next);
    if (next === null) return;
    setName(next.name.replace(/\.csv$/i, ''));
    void read(next, delimiter);
  };

  const onDelimiter = (event: ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value as Delimiter;
    setDelimiter(next);
    if (file !== null) void read(file, next);
  };

  const run = async (work: () => Promise<JobDetail>) => {
    setBusy(true);
    setErrors([]);
    try {
      const job = await work();
      setFile(null);
      setCsv(null);
      setName('');
      setInputKey((k) => k + 1);
      setAskEmail(false);
      onCreated(job);
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const onUpload = () => {
    if (csv === null || detectLookupKind(csv.header) !== null) return;
    void run(() => uploadImport(csv, name.trim() || csv.fileName, 'ui', setProgress));
  };

  const onDemo = async () => {
    setErrors([]);
    setBusy(true);
    let found: string | null;
    try {
      found = (await adminEmail()).email;
    } catch (error) {
      setErrors(describeError(error));
      setBusy(false);
      return;
    }
    setBusy(false);
    // Jira hides the email when the profile's visibility says so (FORGE-NOTES V23): ask for it.
    if (found === null) setAskEmail(true);
    else await run(() => loadDemoData(found, setProgress));
  };

  const onDemoWithEmail = () => void run(() => loadDemoData(email.trim(), setProgress));

  const emailValid = EMAIL_RE.test(email.trim());
  const mapKind = csv === null ? null : detectLookupKind(csv.header);

  return (
    <section style={{ display: 'grid', gap: 12 }}>
      <Heading size="small">New import</Heading>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <label htmlFor="csv-file">CSV export: </label>
        <input key={inputKey} id="csv-file" type="file" accept=".csv,text/csv" disabled={busy} onChange={onFile} />
        <label htmlFor="csv-delimiter">Delimiter: </label>
        <select id="csv-delimiter" value={delimiter} disabled={busy} onChange={onDelimiter}>
          {DELIMITERS.map((d) => (
            <option key={d.label} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      {csv !== null && (
        <div style={{ display: 'grid', gap: 8, maxWidth: 480 }}>
          <p style={{ margin: 0 }} aria-live="polite">
            {csv.rows.length} rows · {csv.header.length} columns · {delimiterName(csv.delimiter)}-separated · UTF-8
          </p>
          {mapKind !== null ? (
            <SectionMessage appearance="warning" title={`This file is a ${MAP_NAMES[mapKind]}, not an export`}>
              <p>
                Lookup maps belong to an import. Upload the export first, open it with <strong>View</strong> in the list
                below, then add this file under <strong>Lookup maps</strong>.
              </p>
            </SectionMessage>
          ) : (
            <>
              <label htmlFor="job-name">Import name</label>
              <Textfield id="job-name" value={name} maxLength={200} isDisabled={busy} onChange={(e) => setName(e.currentTarget.value)} />
              <div>
                <Button appearance="primary" isLoading={busy} onClick={onUpload}>
                  Upload {csv.rows.length} rows
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button isDisabled={busy} onClick={() => void onDemo()}>
          Load demo data
        </Button>
        <small>Creates an import from the bundled, fictional Risk Register export and both maps.</small>
      </div>
      {askEmail && (
        <div style={{ display: 'grid', gap: 8, maxWidth: 480 }}>
          <label htmlFor="demo-email">
            Jira doesn't share your email (profile visibility). Enter the email of your Atlassian account so the demo user map points at you:
          </label>
          <Textfield id="demo-email" type="email" value={email} isDisabled={busy} onChange={(e) => setEmail(e.currentTarget.value)} />
          <div>
            <Button appearance="primary" isDisabled={!emailValid} isLoading={busy} onClick={onDemoWithEmail}>
              Load demo data
            </Button>
          </div>
        </div>
      )}
      {progress !== null && progress.total > 0 && (
        <div style={{ display: 'grid', gap: 4, maxWidth: 480 }} aria-live="polite">
          <ProgressBar value={progress.done / progress.total} ariaLabel="Upload progress" />
          <small>
            {progress.done} of {progress.total} rows sent
          </small>
        </div>
      )}
      <ErrorMessage title="Import not created" lines={errors} />
    </section>
  );
}
