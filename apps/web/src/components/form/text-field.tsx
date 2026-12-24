import { Input } from '@/components/ui/input';
import { Field, type FieldProps } from './field';

type TextFieldProps = Omit<React.ComponentProps<typeof Input>, 'aria-describedby'> & FieldProps;

export function TextField({
  label,
  hint,
  error,
  'aria-describedby': describedBy,
  ...inputProps
}: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} aria-describedby={describedBy}>
      {(control) => <Input {...control} {...inputProps} />}
    </Field>
  );
}
