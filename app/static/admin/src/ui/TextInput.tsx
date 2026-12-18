import type { FormEvent } from 'react';
import Textfield from '@atlaskit/textfield';

/** A labelled text box. */
export function TextInput(props: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  isDisabled?: boolean;
  width?: number;
}) {
  return (
    <div style={{ display: 'grid', gap: 4, width: props.width ?? 220, maxWidth: '100%' }}>
      <label htmlFor={props.id}>{props.label}</label>
      <Textfield
        id={props.id}
        isCompact
        value={props.value}
        placeholder={props.placeholder}
        isDisabled={props.isDisabled}
        onChange={(event: FormEvent<HTMLInputElement>) => props.onChange(event.currentTarget.value)}
      />
    </div>
  );
}
