import { useCallback, useEffect, useMemo, useState } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import { ModalTransition } from '@atlaskit/modal-dialog';
import SectionMessage from '@atlaskit/section-message';
import {
  addRow,
  applySuggestion,
  chooseTarget,
  kindOf,
  openEditor,
  removeRow,
  sameMapping,
  suggestProperty,
  toMapping,
  updateRow,
  type EditorRow,
  type EditorState,
} from '../../../../src/core/mapping/editor';
import type { Locator, Target } from '../../../../src/core/mapping/schema';
import {
  approveMapping,
  getFieldOptions,
  getMapping,
  listFields,
  saveDraftMapping,
  startDryRun,
  suggestMapping,
  type ColumnProfile,
  type FieldOption,
  type JobDetail,
  type MappingData,
  type MappingIssue,
  type SiteField,
} from '../api';
import { describeError } from '../imports/messages';
import { Choice } from '../ui/Choice';
import { ErrorMessage } from '../ui/ErrorMessage';
import { ApproveModal } from './ApproveModal';
import { describeIssue } from '../../../../src/core/mapping/issue-text';
import { MappingRow } from './MappingRow';

type Busy = 'load' | 'suggest' | 'save' | 'approve' | 'start' | null;
interface Found {
  issues: MappingIssue[];
  /** Row of each saved target, because the server reports target positions. */
  rowIds: number[];
}

const NO_ISSUES: Found = { issues: [], rowIds: [] };

function LocatorPicker({ locator, columns, onChange }: { locator: Locator | null; columns: readonly ColumnProfile[]; onChange: (locator: Locator) => void }) {
  const make = (mode: Locator['mode'], column: string): Locator => (mode === 'issueKey' ? { mode, column } : { mode, column, lookup: 'issueIdMap' });
  const onMode = (mode: Locator['mode']) => {
    const guess = columns.find((c) => c.type === mode) ?? columns[0];
    onChange(make(mode, locator?.column ?? guess?.name ?? ''));
  };
  const onColumn = (column: string) => {
    const type = columns.find((c) => c.name === column)?.type;
    onChange(make(locator?.mode ?? (type === 'issueKey' ? 'issueKey' : 'dcIssueId'), column));
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
      <Choice id="locator-column" label="Column that identifies the issue" value={locator?.column ?? null} options={columns.map((c) => ({ value: c.name, label: c.name }))} onChange={onColumn} />
      <Choice
        id="locator-mode"
        label="What it holds"
        width={340}
        value={locator?.mode ?? null}
        options={[
          { value: 'dcIssueId', label: 'Data Center issue ID (uses the issue ID map)' },
          { value: 'issueKey', label: 'Cloud issue key, such as ACME-12' },
        ]}
        onChange={onMode}
      />
    </div>
  );
}

/** Loads the options of each select field in use, once per field. Null until they arrive. */
function useFieldOptions(rows: readonly EditorRow[], fields: readonly SiteField[], onError: (lines: string[]) => void) {
  const [options, setOptions] = useState<Readonly<Record<string, FieldOption[]>>>({});
  const wanted = rows.flatMap((r) => (r.target?.kind === 'field' && kindOf(r.target, fields) === 'option' ? [r.target.fieldId] : []));
  const missing = [...new Set(wanted)].filter((id) => options[id] === undefined).join(',');
  useEffect(() => {
    if (missing === '') return;
    let active = true;
    for (const fieldId of missing.split(',')) {
      getFieldOptions(fieldId).then(
        (data) => {
          if (active) setOptions((old) => ({ ...old, [fieldId]: data.options }));
        },
        (error: unknown) => {
          if (active) onError(describeError(error));
        },
      );
    }
    return () => {
      active = false;
    };
  }, [missing, onError]);
  return options;
}

/** SPEC §2 items 3 and 4: the locator, one row per column, suggestions, save as draft, approve, start a dry run. */
export function MappingPanel({ job, onSaved, onRunStarted }: { job: JobDetail; onSaved: () => void; onRunStarted: (runId: string) => void }) {
  const [busy, setBusy] = useState<Busy>('load');
  const [errors, setErrors] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [fields, setFields] = useState<SiteField[]>([]);
  const [stored, setStored] = useState<MappingData | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saved, setSaved] = useState<EditorState | null>(null);
  const [found, setFound] = useState<Found>(NO_ISSUES);
  const [approving, setApproving] = useState(false);

  const columns = job.profile?.columns ?? [];
  const fieldNames = useMemo(() => new Map(fields.map((f) => [f.id, f.name])), [fields]);
  const options = useFieldOptions(editor?.rows ?? [], fields, setErrors);

  /** Runs one action at a time and shows what went wrong. */
  const run = useCallback(async (kind: Busy, work: () => Promise<void>) => {
    setBusy(kind);
    setErrors([]);
    setNote('');
    try {
      await work();
    } catch (error) {
      setErrors(describeError(error));
    } finally {
      setBusy(null);
    }
  }, []);

  const { id: jobId, header } = job;
  const headerKey = JSON.stringify(header);
  const load = useCallback(
    () =>
      run('load', async () => {
        const [{ fields: site }, mapping] = await Promise.all([listFields(), getMapping(jobId)]);
        const state = openEditor(JSON.parse(headerKey) as string[], mapping.mapping);
        setFields(site);
        setStored(mapping);
        setEditor(state);
        setSaved(state);
        setFound(NO_ISSUES);
      }),
    [run, jobId, headerKey],
  );
  useEffect(() => void load(), [load]);

  if (editor === null || saved === null || stored === null) {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        {busy === 'load' && <p role="status">Loading the mapping and the Jira fields…</p>}
        <ErrorMessage title="Mapping not loaded" lines={errors} />
        {busy === null && (
          <div>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        )}
      </div>
    );
  }

  const draft = toMapping(editor);
  const dirty = !sameMapping(editor, saved);
  const approved = stored.state === 'APPROVED' && !dirty;
  const columnOf = (name: string | null) => columns.find((c) => c.name === name) ?? null;
  const rowName = (target: number) => {
    const row = editor.rows.find((r) => r.id === found.rowIds[target]);
    return row === undefined ? 'Another row' : (row.column ?? 'A fixed value');
  };
  const problemsOf = (rowId: number | null) =>
    found.issues.filter((i) => (i.target === null ? null : (found.rowIds[i.target] ?? null)) === rowId).map((i) => describeIssue(i, rowName));
  const change = (next: EditorState) => {
    setEditor(next);
    setNote('');
  };
  const setTarget = (row: EditorRow, target: Target | null) => {
    const { id, ...patch } = chooseTarget(row, target, fields, columnOf(row.column));
    change(updateRow(editor, id, patch));
  };

  const onSuggest = () =>
    run('suggest', async () => {
      const { state, added } = applySuggestion(editor, await suggestMapping(jobId));
      setEditor(state);
      setNote(added === 0 ? 'No more matches found. Choose the rest yourself.' : `Filled in ${added} column${added === 1 ? '' : 's'}. Check each one, then save.`);
    });

  const onSave = () =>
    run('save', async () => {
      if (draft === null) return;
      const result = await saveDraftMapping(jobId, draft.mapping);
      if (!result.saved) {
        setFound({ issues: result.issues, rowIds: draft.rowIds });
        setErrors(['The draft wasn’t saved. Fix the problems marked below.']);
        return;
      }
      setFound(NO_ISSUES);
      setSaved(editor);
      setStored({ ...stored, mapping: draft.mapping, hash: result.hash, state: 'DRAFT', source: 'ui' });
      setNote('Draft saved. Approve it to start a dry run.');
      onSaved();
    });

  const onApprove = () =>
    run('approve', async () => {
      if (stored.hash === null || draft === null) return;
      const result = await approveMapping(jobId, stored.hash);
      setApproving(false);
      if (!result.approved) {
        setFound({ issues: result.issues, rowIds: draft.rowIds });
        setErrors(['The mapping wasn’t approved. Fix the problems marked below.']);
        return;
      }
      setStored(await getMapping(jobId));
      setNote('Mapping approved.');
      onSaved();
    });

  const onStart = () => run('start', async () => onRunStarted((await startDryRun(jobId)).runId));

  const isFirst = (row: EditorRow) => editor.rows.find((r) => r.column === row.column)?.id === row.id;
  const idle = busy === null;
  return (
    <div style={{ display: 'grid', gap: 20, width: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Button isLoading={busy === 'suggest'} isDisabled={!idle} onClick={() => void onSuggest()}>
          Suggest mapping
        </Button>
        <span>
          {dirty ? (
            <Lozenge appearance="moved">Unsaved changes</Lozenge>
          ) : stored.state === 'APPROVED' ? (
            <Lozenge appearance="success">Approved</Lozenge>
          ) : stored.state === 'DRAFT' ? (
            <Lozenge appearance="inprogress">Draft</Lozenge>
          ) : (
            <Lozenge>Not mapped</Lozenge>
          )}
        </span>
        {stored.source === 'rovo' && !dirty && <small>Saved by the Rovo agent</small>}
      </div>

      <section style={{ display: 'grid', gap: 8 }}>
        <Heading size="small">Find the issue</Heading>
        <LocatorPicker locator={editor.locator} columns={columns} onChange={(locator) => change({ ...editor, locator })} />
        {problemsOf(null).map((problem) => (
          <div key={problem} role="alert" style={{ color: '#AE2E24' }}>
            {problem}
          </div>
        ))}
      </section>

      <section style={{ display: 'grid', gap: 8 }}>
        <Heading size="small">Columns</Heading>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {editor.rows.map((row) => (
            <MappingRow
              key={row.id}
              row={row}
              isLocator={editor.locator?.column === row.column}
              isExtra={row.column === null || !isFirst(row)}
              fields={fields}
              options={row.target?.kind === 'field' ? (options[row.target.fieldId] ?? null) : null}
              column={columnOf(row.column)}
              problems={problemsOf(row.id)}
              onTarget={(target) => setTarget(row, target)}
              onNewProperty={() => setTarget(row, suggestProperty(editor, job.name, row.column))}
              onRow={(patch) => change(updateRow(editor, row.id, patch))}
              onAddTarget={() => change(addRow(editor, row.column))}
              onRemove={() => change(removeRow(editor, row.id))}
            />
          ))}
        </ul>
        <div>
          <Button appearance="subtle" onClick={() => change(addRow(editor, null))}>
            Add a fixed value
          </Button>
        </div>
      </section>

      <section style={{ display: 'grid', gap: 8 }}>
        <Heading size="small">Empty cells</Heading>
        <Choice
          id="empty-cell"
          label="When a cell is empty"
          width={280}
          value={editor.emptyCell}
          options={[
            { value: 'skip', label: 'Leave the value unchanged' },
            { value: 'clear', label: 'Clear the value in Jira' },
          ]}
          onChange={(emptyCell) => change({ ...editor, emptyCell })}
        />
        {editor.emptyCell === 'clear' && (
          <SectionMessage appearance="error" title="Empty cells will clear values in Jira">
            <p>Every empty cell in a mapped column removes the value that is in Jira now.</p>
          </SectionMessage>
        )}
      </section>

      <ErrorMessage title="Something needs your attention" lines={approving ? [] : errors} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Button appearance={dirty ? 'primary' : 'default'} isLoading={busy === 'save'} isDisabled={!idle || !dirty || draft === null} onClick={() => void onSave()}>
          Save draft
        </Button>
        <Button
          appearance={!dirty && stored.state === 'DRAFT' ? 'primary' : 'default'}
          isDisabled={!idle || dirty || stored.state !== 'DRAFT'}
          onClick={() => {
            setErrors([]);
            setApproving(true);
          }}
        >
          Approve mapping…
        </Button>
        <Button appearance={approved ? 'primary' : 'default'} isLoading={busy === 'start'} isDisabled={!idle || !approved} onClick={() => void onStart()}>
          Start dry run
        </Button>
        <Button appearance="subtle" isLoading={busy === 'load'} isDisabled={!idle} onClick={() => void load()}>
          {dirty ? 'Discard changes' : 'Reload'}
        </Button>
        <span role="status">{draft === null ? 'Choose the issue column and at least one target.' : note}</span>
      </div>

      <ModalTransition>
        {approving && draft !== null && (
          <ApproveModal
            mapping={draft.mapping}
            approved={stored.approved?.mapping ?? null}
            fieldNames={fieldNames}
            fromRovo={stored.source === 'rovo'}
            busy={busy === 'approve'}
            errors={errors}
            onApprove={() => void onApprove()}
            onClose={() => setApproving(false)}
          />
        )}
      </ModalTransition>
    </div>
  );
}
