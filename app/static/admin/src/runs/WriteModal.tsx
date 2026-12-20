import { useState } from 'react';
import Button from '@atlaskit/button/new';
import Checkbox from '@atlaskit/checkbox';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle } from '@atlaskit/modal-dialog';
import { startWrite, type RunSummary } from '../api';
import { describeError } from '../imports/messages';
import { ErrorMessage } from '../ui/ErrorMessage';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** SPEC §6 and §7: the only way to start a run that changes issues. */
export function WriteModal({ kind, run, onStarted, onClose }: { kind: 'APPLY' | 'ROLLBACK'; run: RunSummary; onStarted: (runId: string) => void; onClose: () => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const apply = kind === 'APPLY';
  const { OK = 0, ERROR = 0, CONFLICT = 0, APPLIED = 0 } = run.counts?.byStatus ?? {};
  const issues = plural(run.counts?.issuesWithChanges ?? 0, 'issue');
  const title = apply ? `Apply ${plural(OK, 'change')} to ${issues}?` : `Roll back ${plural(APPLIED + OK, 'change')}?`;

  const onConfirm = async () => {
    setBusy(true);
    setErrors([]);
    try {
      const { runId } = await startWrite(kind, run.jobId, run.id, confirmed);
      onStarted(runId);
    } catch (error) {
      setErrors(describeError(error));
      setBusy(false);
    }
  };

  return (
    <Modal onClose={busy ? undefined : onClose} label={title}>
      <ModalHeader>
        <ModalTitle appearance="warning">{title}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div style={{ display: 'grid', gap: 12 }}>
          {apply ? (
            <ul style={{ margin: 0, paddingLeft: 16 }}>
              <li>{plural(ERROR + CONFLICT, 'cell')} with errors or conflicts will be skipped.</li>
              <li>Values that changed in Jira since the dry run are left alone and reported as drift.</li>
              <li>Every old value is saved first, so you can roll this back.</li>
            </ul>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 16 }}>
              <li>Every value this import wrote goes back to what it was before.</li>
              <li>Values someone changed after the import are kept and reported as drift.</li>
            </ul>
          )}
          <Checkbox
            isChecked={confirmed}
            isDisabled={busy}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
            label={apply ? 'I have a backup, or this is a test site' : 'I want to restore the old values in Jira'}
          />
          <ErrorMessage title="Not started" lines={errors} />
        </div>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" isDisabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button appearance="warning" isDisabled={!confirmed} isLoading={busy} onClick={() => void onConfirm()}>
          {apply ? 'Apply to Jira' : 'Roll back'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
