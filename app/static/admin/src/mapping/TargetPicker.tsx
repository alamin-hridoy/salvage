import Select from '@atlaskit/select';
import { FIELD_KIND_LABELS } from '../../../../src/core/mapping/describe';
import { allowedTransforms } from '../../../../src/core/mapping/editor';
import type { Target } from '../../../../src/core/mapping/schema';
import type { SiteField } from '../api';

interface TargetOption {
  label: string;
  value: string;
  isDisabled?: boolean;
}

const PROPERTY = 'property';
const fieldValue = (id: string) => `field:${id}`;

/** Where a column goes: a Jira field, an issue property, or nowhere. */
export function TargetPicker(props: {
  id: string;
  label: string;
  target: Target | null;
  fields: readonly SiteField[];
  fixedValue: boolean;
  isInvalid: boolean;
  onField: (fieldId: string) => void;
  onProperty: () => void;
  onClear: () => void;
}) {
  const { target, fields, fixedValue } = props;
  const writable = fields.filter((f) => allowedTransforms(f.kind, fixedValue).length > 0);
  const unsupported = fields.filter((f) => f.kind === null);
  const option = (f: SiteField): TargetOption => ({ value: fieldValue(f.id), label: `${f.name} (${f.kind === null ? f.typeName : FIELD_KIND_LABELS[f.kind]})` });
  const property: TargetOption = { value: PROPERTY, label: 'Issue property…' };
  const groups = [
    { label: 'Jira fields', options: writable.map(option) },
    { label: 'For values without a field', options: [property] },
    { label: 'Not supported yet', options: unsupported.map((f) => ({ ...option(f), isDisabled: true })) },
  ];
  const selected =
    target === null
      ? null
      : target.kind === 'property'
        ? property
        : (groups.flatMap((g) => g.options).find((o) => o.value === fieldValue(target.fieldId)) ?? { value: fieldValue(target.fieldId), label: target.fieldId });
  return (
    <Select<TargetOption>
      inputId={props.id}
      aria-label={props.label}
      spacing="compact"
      options={groups}
      value={selected}
      isClearable
      isInvalid={props.isInvalid}
      placeholder={fixedValue ? 'Choose a target…' : 'Not imported'}
      onChange={(next) => {
        if (next === null) props.onClear();
        else if (next.value === PROPERTY) props.onProperty();
        else props.onField(next.value.slice('field:'.length));
      }}
    />
  );
}
