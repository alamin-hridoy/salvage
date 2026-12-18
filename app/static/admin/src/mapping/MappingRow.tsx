import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import { TRANSFORM_LABELS } from '../../../../src/core/mapping/describe';
import { defaultTransform } from '../../../../src/core/mapping/compat';
import { allowedTransforms, kindOf, preview, type EditorRow } from '../../../../src/core/mapping/editor';
import type { PropertyTarget, Target } from '../../../../src/core/mapping/schema';
import type { ColumnProfile, FieldOption, SiteField } from '../api';
import { Choice } from '../ui/Choice';
import { TextInput } from '../ui/TextInput';
import { TargetPicker } from './TargetPicker';
import { TransformOptions } from './TransformOptions';

function PropertyInputs({ id, target, onChange }: { id: string; target: PropertyTarget; onChange: (target: PropertyTarget) => void }) {
  const { path: _path, ...whole } = target;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <TextInput id={`${id}-key`} label="Property key" width={220} value={target.propertyKey} onChange={(propertyKey) => onChange({ ...target, propertyKey: propertyKey.trim() })} />
      <TextInput
        id={`${id}-path`}
        label="Path (empty = whole value)"
        width={190}
        value={target.path ?? ''}
        onChange={(path) => onChange(path.trim() === '' ? whole : { ...target, path: path.trim() })}
      />
      <Choice
        id={`${id}-mode`}
        label="Existing property"
        width={190}
        value={target.mode ?? 'merge'}
        options={[
          { value: 'merge', label: 'Keep other values' },
          { value: 'replace', label: 'Replace it all' },
        ]}
        onChange={(mode) => onChange({ ...target, mode })}
      />
    </div>
  );
}

/** One column (or fixed value): where it goes, how it's converted, and what that does to sample values. */
export function MappingRow(props: {
  row: EditorRow;
  isLocator: boolean;
  isExtra: boolean;
  fields: readonly SiteField[];
  options: readonly FieldOption[] | null;
  column: ColumnProfile | null;
  problems: string[];
  onTarget: (target: Target | null) => void;
  onNewProperty: () => void;
  onRow: (patch: Partial<Omit<EditorRow, 'id'>>) => void;
  onAddTarget: () => void;
  onRemove: () => void;
}) {
  const { row, fields, column, problems } = props;
  const { target } = row;
  const id = `row-${row.id}`;
  const name = row.column ?? 'Fixed value';
  const kind = kindOf(target, fields);
  const allowed = allowedTransforms(kind, row.column === null);
  const lines = preview(row, kind, props.options, column);
  return (
    <li style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 1fr) minmax(0, 4fr)', gap: 16, padding: '12px 0', borderTop: '1px solid #DCDFE4' }}>
      <div style={{ display: 'grid', gap: 4, alignContent: 'start', overflowWrap: 'anywhere' }}>
        <strong>{name}</strong>
        {column !== null && <small>{column.type}</small>}
        {props.isLocator && (
          <span>
            <Lozenge appearance="new">Finds the issue</Lozenge>
          </span>
        )}
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 320px) auto auto', justifyContent: 'start', gap: 8, alignItems: 'center' }}>
          <TargetPicker
            id={`${id}-target`}
            label={`Target for ${name}`}
            target={target}
            fields={fields}
            fixedValue={row.column === null}
            isInvalid={problems.length > 0}
            onField={(fieldId) => props.onTarget({ kind: 'field', fieldId })}
            onProperty={props.onNewProperty}
            onClear={() => props.onTarget(null)}
          />
          {props.isExtra ? (
            <Button appearance="subtle" spacing="compact" onClick={props.onRemove}>
              Remove
            </Button>
          ) : (
            target !== null && (
              <Button appearance="subtle" spacing="compact" onClick={props.onAddTarget}>
                Add another target
              </Button>
            )
          )}
        </div>
        {target?.kind === 'property' && <PropertyInputs id={id} target={target} onChange={(next) => props.onRow({ target: next })} />}
        {target !== null && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'start' }}>
            {allowed.length > 1 && (
              <Choice
                id={`${id}-transform`}
                label="Convert as"
                width={170}
                value={row.transform.type}
                options={allowed.map((value) => ({ value, label: TRANSFORM_LABELS[value] }))}
                onChange={(type) => props.onRow({ transform: defaultTransform(type, column), optionPairs: [] })}
              />
            )}
            <TransformOptions
              row={row}
              isNumberField={kind === 'number'}
              options={props.options}
              column={column}
              onTransform={(transform) => props.onRow({ transform })}
              onPairs={(optionPairs) => props.onRow({ optionPairs })}
            />
          </div>
        )}
        {target !== null && lines.length > 0 && (
          <ul aria-label={`Preview for ${name}`} style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 2 }}>
            {lines.map((line) => (
              <li key={line.from} style={{ overflowWrap: 'anywhere' }}>
                <small>
                  {line.from} → {line.ok ? <strong>{line.to}</strong> : <span style={{ color: '#AE2E24' }}>Problem: {line.to}</span>}
                </small>
              </li>
            ))}
          </ul>
        )}
        {problems.map((problem) => (
          <div key={problem} role="alert" style={{ color: '#AE2E24' }}>
            {problem}
          </div>
        ))}
      </div>
    </li>
  );
}
