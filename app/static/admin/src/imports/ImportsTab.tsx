import { useCallback, useEffect, useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { deleteJob, getJob, type JobDetail, type JobSummary } from '../api';
import { ErrorMessage } from '../ui/ErrorMessage';
import { MappingPanel } from '../mapping/MappingPanel';
import { LookupPanel } from './LookupPanel';
import { describeError } from './messages';
import { NewImport } from './NewImport';
import { ProfileTable } from './ProfileTable';

function StatusLozenge({ status }: { status: string }) {
  if (status === 'PROFILED') return <Lozenge appearance="success">Profiled</Lozenge>;
  if (status === 'NEW') return <Lozenge appearance="inprogress">Upload incomplete</Lozenge>;
  return <Lozenge>{status}</Lozenge>;
}

function MappingLozenge({ state }: { state: JobSummary['mappingState'] }) {
  if (state === 'APPROVED') return <Lozenge appearance="success">Approved</Lozenge>;
  if (state === 'DRAFT') return <Lozenge appearance="inprogress">Draft</Lozenge>;
  return <Lozenge>Not mapped</Lozenge>;
}

const when = (iso: string) => new Date(iso).toLocaleString();

const HEAD = {
  cells: [
    { key: 'name', content: 'Import' },
    { key: 'file', content: 'File' },
    { key: 'rows', content: 'Rows' },
    { key: 'status', content: 'Status' },
    { key: 'mapping', content: 'Mapping' },
    { key: 'created', content: 'Created' },
    { key: 'actions', content: '' },
  ],
};

function DeleteModal({ job, onClose, onDeleted }: { job: JobSummary; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const onConfirm = async () => {
    setBusy(true);
    setErrors([]);
    try {
      await deleteJob(job.id);
      onDeleted();
    } catch (error) {
      setErrors(describeError(error));
      setBusy(false);
    }
  };
  return (
    <Modal onClose={busy ? undefined : onClose} label="Delete import">
      <ModalHeader>
        <ModalTitle appearance="danger">Delete “{job.name}”?</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <p>
          This removes the {job.rowCount} uploaded rows, both lookup maps, the mapping and all runs from Salvage. Jira issues are not
          changed. <strong>The saved old values go too, so an import you already applied can no longer be rolled back.</strong> The audit
          log keeps one line with the counts and the file hash.
        </p>
        <ErrorMessage title="Not deleted" lines={errors} />
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" isDisabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="danger" isLoading={busy} onClick={() => void onConfirm()}>
          Delete import
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** The Imports tab: new import, the list of imports, and the selected import's data and mapping. */
export function ImportsTab({ jobs, reload, onRunStarted }: { jobs: JobSummary[]; reload: () => Promise<void>; onRunStarted: (runId: string) => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<JobSummary | null>(null);

  const open = useCallback(async (jobId: string) => {
    setSelectedId(jobId);
    setErrors([]);
    try {
      setDetail(await getJob(jobId));
    } catch (error) {
      setDetail(null);
      setErrors(describeError(error));
    }
  }, []);

  useEffect(() => {
    if (selectedId !== null && !jobs.some((j) => j.id === selectedId)) {
      setSelectedId(null);
      setDetail(null);
    }
  }, [jobs, selectedId]);

  const onCreated = (job: JobDetail) => {
    setSelectedId(job.id);
    setDetail(job);
    void reload().then(() => open(job.id));
  };

  const rows = jobs.map((job) => ({
    key: job.id,
    isHighlighted: job.id === selectedId,
    cells: [
      { key: 'name', content: job.name },
      { key: 'file', content: job.fileName },
      { key: 'rows', content: job.rowCount },
      { key: 'status', content: <StatusLozenge status={job.status} /> },
      { key: 'mapping', content: <MappingLozenge state={job.mappingState} /> },
      { key: 'created', content: when(job.createdAt) },
      {
        key: 'actions',
        content: (
          <div style={{ display: 'flex', gap: 4 }}>
            <Button appearance="subtle" onClick={() => void open(job.id)}>
              View
            </Button>
            <Button appearance="subtle" onClick={() => setToDelete(job)}>
              Delete
            </Button>
          </div>
        ),
      },
    ],
  }));

  return (
    <div style={{ display: 'grid', gap: 24, paddingTop: 16, width: '100%' }}>
      <NewImport onCreated={onCreated} />
      <section style={{ display: 'grid', gap: 8 }}>
        <Heading size="small">Imports</Heading>
        <DynamicTable head={HEAD} rows={rows} emptyView={<p>No imports yet. Upload a CSV or load the demo data.</p>} />
      </section>
      <ErrorMessage title="Import not loaded" lines={errors} />
      {detail !== null && (
        <section style={{ display: 'grid', gap: 16 }}>
          <Heading size="medium">{detail.name}</Heading>
          <p style={{ margin: 0 }}>
            <StatusLozenge status={detail.status} /> {detail.rowCount} rows from {detail.fileName} · SHA-256{' '}
            <code>{detail.fileSha256.slice(0, 12)}…</code>
          </p>
          {detail.profile !== null ? (
            <Tabs id="import-tabs" key={detail.id}>
              <TabList>
                <Tab>Data</Tab>
                <Tab>Mapping</Tab>
              </TabList>
              <TabPanel>
                <div style={{ display: 'grid', gap: 16, paddingTop: 16, width: '100%' }}>
                  <LookupPanel job={detail} onUploaded={() => void open(detail.id)} />
                  <ProfileTable profile={detail.profile} />
                </div>
              </TabPanel>
              <TabPanel>
                <div style={{ paddingTop: 16, width: '100%' }}>
                  <MappingPanel job={detail} onSaved={() => void reload()} onRunStarted={onRunStarted} />
                </div>
              </TabPanel>
            </Tabs>
          ) : (
            <p>This upload didn't finish, so there's no profile. Delete it and upload the file again.</p>
          )}
        </section>
      )}
      <ModalTransition>
        {toDelete !== null && (
          <DeleteModal
            job={toDelete}
            onClose={() => setToDelete(null)}
            onDeleted={() => {
              setToDelete(null);
              void reload();
            }}
          />
        )}
      </ModalTransition>
    </div>
  );
}
