import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle } from '@atlaskit/modal-dialog';
import SectionMessage from '@atlaskit/section-message';
import { diffMappings, type MappingChange } from '../../../../src/core/mapping/describe';
import type { Mapping } from '../api';
import { ErrorMessage } from '../ui/ErrorMessage';

const LOOK = { added: 'success', changed: 'moved', removed: 'removed' } as const;

function Change({ change }: { change: MappingChange }) {
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: 8, padding: '6px 0', overflowWrap: 'anywhere' }}>
      <span>
        <Lozenge appearance={LOOK[change.change]}>{change.change}</Lozenge>
      </span>
      <span>
        <strong>{change.what}</strong>: {change.now}
        {change.was !== null && (
          <>
            <br />
            <small>Was: {change.was}</small>
          </>
        )}
      </span>
    </li>
  );
}

/** SPEC §2 item 4: the only way to approve. Shows what differs from the last approved mapping. */
export function ApproveModal(props: {
  mapping: Mapping;
  approved: Mapping | null;
  fieldNames: ReadonlyMap<string, string>;
  fromRovo: boolean;
  busy: boolean;
  errors: string[];
  onApprove: () => void;
  onClose: () => void;
}) {
  const { mapping, approved, busy } = props;
  const changes = diffMappings(approved, mapping, props.fieldNames);
  return (
    <Modal onClose={busy ? undefined : props.onClose} label="Approve mapping" width="large">
      <ModalHeader>
        <ModalTitle>Approve this mapping?</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0 }}>
            Approving lets you start a dry run. It doesn’t change any Jira issue.
            {props.fromRovo && ' This draft was saved by the Rovo agent, so check every line.'}
          </p>
          {mapping.emptyCell === 'clear' && (
            <SectionMessage appearance="error" title="Empty cells will clear values in Jira">
              <p>Every empty cell in a mapped column removes the value that is in Jira now. Choose “Leave the value unchanged” if you’re not sure.</p>
            </SectionMessage>
          )}
          <strong>{approved === null ? 'This is the first mapping for this import' : 'Changes since the last approved mapping'}</strong>
          {changes.length === 0 ? (
            <p style={{ margin: 0 }}>Nothing changed.</p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
              {changes.map((change) => (
                <Change key={`${change.change}:${change.what}`} change={change} />
              ))}
            </ul>
          )}
          <ErrorMessage title="Not approved" lines={props.errors} />
        </div>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" isDisabled={busy} onClick={props.onClose}>
          Cancel
        </Button>
        <Button appearance="primary" isLoading={busy} onClick={props.onApprove}>
          Approve mapping
        </Button>
      </ModalFooter>
    </Modal>
  );
}
