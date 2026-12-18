import Select from '@atlaskit/select';

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

/** A labelled single-choice list. */
export function Choice<T extends string>(props: {
  id: string;
  label: string;
  hideLabel?: boolean;
  value: T | null;
  options: readonly ChoiceOption<T>[];
  onChange: (value: T) => void;
  isDisabled?: boolean;
  isInvalid?: boolean;
  placeholder?: string;
  width?: number;
}) {
  const { id, label, hideLabel = false, value, options, onChange, width = 220 } = props;
  return (
    <div style={{ display: 'grid', gap: 4, width, maxWidth: '100%' }}>
      {!hideLabel && <label htmlFor={id}>{label}</label>}
      <Select<ChoiceOption<T>>
        inputId={id}
        aria-label={hideLabel ? label : undefined}
        spacing="compact"
        options={options}
        value={options.find((o) => o.value === value) ?? null}
        onChange={(option) => {
          if (option !== null) onChange(option.value);
        }}
        isDisabled={props.isDisabled}
        isInvalid={props.isInvalid}
        placeholder={props.placeholder ?? 'Choose…'}
      />
    </div>
  );
}
