import type { FormEvent } from 'react';
import Button from '@atlaskit/button/new';
import { Checkbox } from '@atlaskit/checkbox';
import Textfield from '@atlaskit/textfield';
import { unmatchedOptions, type EditorRow, type OptionPair } from '../../../../src/core/mapping/editor';
import type { Transform } from '../../../../src/core/mapping/schema';
import type { ColumnProfile, FieldOption } from '../api';
import { Choice } from '../ui/Choice';
import { TextInput } from '../ui/TextInput';

type Of<T extends Transform['type']> = Extract<Transform, { type: T }>;

const DATE_FORMATS = ['yyyy-MM-dd', 'dd/MM/yyyy', 'MM/dd/yyyy', 'dd.MM.yyyy', 'yyyy-MM-dd HH:mm:ss'];
const DATETIME_FORMATS = ['yyyy-MM-dd HH:mm:ss', 'yyyy-MM-ddTHH:mm:ss.SSSXXX', 'dd/MM/yyyy HH:mm'];
const ROW = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' } as const;

function FormatInput({ id, value, formats, onChange }: { id: string; value: string; formats: string[]; onChange: (format: string) => void }) {
  return (
    <div style={{ display: 'grid', gap: 4, width: 220 }}>
      <label htmlFor={id}>Format in the file</label>
      <Textfield id={id} isCompact list={`${id}-list`} value={value} onChange={(e: FormEvent<HTMLInputElement>) => onChange(e.currentTarget.value)} />
      <datalist id={`${id}-list`}>
        {formats.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
    </div>
  );
}

function OptionMap(props: {
  id: string;
  row: EditorRow;
  options: readonly FieldOption[] | null;
  column: ColumnProfile | null;
  onPairs: (pairs: OptionPair[]) => void;
}) {
  const { id, row, options, column, onPairs } = props;
  const pairs = row.optionPairs;
  const set = (index: number, patch: Partial<OptionPair>) => onPairs(pairs.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const choices = (options ?? []).map((o) => ({ value: o.value, label: o.disabled ? `${o.value} (disabled)` : o.value }));
  const unmatched = options === null ? [] : unmatchedOptions(row, options, column);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {options === null && <small>Loading the field’s options…</small>}
      {pairs.map((pair, i) => (
        <div key={i} style={ROW}>
          <TextInput id={`${id}-from-${i}`} label="Value in the file" width={160} value={pair.from} onChange={(from) => set(i, { from })} />
          <Choice id={`${id}-to-${i}`} label="Jira option" width={160} value={pair.to || null} options={choices} onChange={(to) => set(i, { to })} />
          <Button appearance="subtle" onClick={() => onPairs(pairs.filter((_, j) => j !== i))}>
            Remove
          </Button>
        </div>
      ))}
      {unmatched.length > 0 && (
        <div style={{ ...ROW, alignItems: 'center' }}>
          <small>No matching option yet:</small>
          {unmatched.map((value) => (
            <Button key={value} spacing="compact" onClick={() => onPairs([...pairs, { from: value, to: '' }])}>
              {`Map “${value}”`}
            </Button>
          ))}
        </div>
      )}
      <div>
        <Button appearance="subtle" spacing="compact" onClick={() => onPairs([...pairs, { from: '', to: '' }])}>
          Add an option map line
        </Button>
      </div>
    </div>
  );
}

/** The settings of one row's transform. */
export function TransformOptions(props: {
  row: EditorRow;
  isNumberField: boolean;
  options: readonly FieldOption[] | null;
  column: ColumnProfile | null;
  onTransform: (transform: Transform) => void;
  onPairs: (pairs: OptionPair[]) => void;
}) {
  const { row, onTransform } = props;
  const t = row.transform;
  const id = `row-${row.id}`;
  switch (t.type) {
    case 'text':
      return (
        <TextInput
          id={`${id}-max`}
          label="Longest allowed (optional)"
          width={180}
          value={t.maxLength === undefined ? '' : String(t.maxLength)}
          onChange={(text) => {
            const { maxLength: _old, ...rest } = t;
            const digits = text.replace(/\D/g, '').slice(0, 5);
            onTransform(digits === '' ? rest : { ...rest, maxLength: Number(digits) });
          }}
        />
      );
    case 'number':
      return (
        <div style={ROW}>
          <Choice
            id={`${id}-decimal`}
            label="Decimal separator"
            width={150}
            value={t.decimal ?? '.'}
            options={[
              { value: '.', label: 'Point (1.5)' },
              { value: ',', label: 'Comma (1,5)' },
            ]}
            onChange={(decimal) => onTransform({ ...t, decimal })}
          />
          <Choice<NonNullable<Of<'number'>['thousands']> | 'none'>
            id={`${id}-thousands`}
            label="Thousands separator"
            width={170}
            value={t.thousands ?? 'none'}
            options={[
              { value: 'none', label: 'None' },
              { value: ',', label: 'Comma (1,000)' },
              { value: '.', label: 'Point (1.000)' },
              { value: ' ', label: 'Space (1 000)' },
              { value: "'", label: 'Apostrophe (1\u0027000)' },
            ]}
            onChange={(thousands) => {
              const { thousands: _old, ...rest } = t;
              onTransform(thousands === 'none' ? rest : { ...rest, thousands });
            }}
          />
        </div>
      );
    case 'date':
      return (
        <div style={{ display: 'grid', gap: 4 }}>
          <FormatInput id={`${id}-format`} value={t.format} formats={DATE_FORMATS} onChange={(format) => onTransform({ ...t, format })} />
          {props.column?.dateFormatAmbiguous === true && <small>Every date also reads as the other day/month order. Check this with the file’s owner.</small>}
        </div>
      );
    case 'datetime':
      return (
        <div style={ROW}>
          <FormatInput id={`${id}-format`} value={t.format} formats={DATETIME_FORMATS} onChange={(format) => onTransform({ ...t, format })} />
          <TextInput id={`${id}-tz`} label="Time zone of the file" width={180} value={t.timezone} onChange={(timezone) => onTransform({ ...t, timezone })} />
        </div>
      );
    case 'option':
      return (
        <div style={{ display: 'grid', gap: 8 }}>
          <Checkbox label="Ignore upper and lower case" isChecked={t.caseInsensitive !== false} onChange={(e) => onTransform({ ...t, caseInsensitive: e.currentTarget.checked })} />
          <OptionMap id={id} row={row} options={props.options} column={props.column} onPairs={props.onPairs} />
        </div>
      );
    case 'labels':
      return (
        <div style={ROW}>
          <TextInput id={`${id}-delimiter`} label="Split on" width={90} value={t.delimiter ?? ';'} onChange={(delimiter) => onTransform({ ...t, delimiter })} />
          <Choice
            id={`${id}-mode`}
            label="Existing labels"
            width={170}
            value={t.labelsMode ?? 'add'}
            options={[
              { value: 'add', label: 'Keep and add' },
              { value: 'replace', label: 'Replace' },
            ]}
            onChange={(labelsMode) => onTransform({ ...t, labelsMode })}
          />
        </div>
      );
    case 'constant':
      return (
        <TextInput
          id={`${id}-value`}
          label={props.isNumberField ? 'Fixed number' : 'Fixed value'}
          value={String(t.value)}
          onChange={(text) => {
            const number = Number(text);
            // Only text that reads back the same becomes a number, so "1." stays editable.
            onTransform({ ...t, value: props.isNumberField && text !== '' && String(number) === text ? number : text });
          }}
        />
      );
    case 'user':
      return <small>Username → email through the user map, then the matching active Jira account.</small>;
    case 'issueRef':
      return <small>Data Center issue ID → Cloud issue key through the issue ID map.</small>;
    case 'boolean':
      return <small>Accepts true/false, yes/no, y/n and 1/0.</small>;
    case 'json':
      return <small>Stores the cell as JSON.</small>;
    case 'url':
      return <small>Needs a full address that starts with http:// or https://.</small>;
  }
}
