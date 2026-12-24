import { SLOT_MINUTES } from '@courtbook/shared';
import { Select } from '@/components/ui/select';
import { formatMinute } from '@/lib/format';
import { Field, type FieldProps } from './field';

type TimeSelectProps = Omit<React.ComponentProps<typeof Select>, 'aria-describedby'> &
  FieldProps & { from: number; to: number };

/** A time of day on the 30-minute grid. The value is the minute of the day, as text. */
export function TimeSelect({ label, hint, error, from, to, ...props }: TimeSelectProps) {
  const options: number[] = [];
  for (let minute = from; minute <= to; minute += SLOT_MINUTES) options.push(minute);
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <Select {...control} {...props}>
          {options.map((minute) => (
            <option key={minute} value={minute}>
              {formatMinute(minute)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}
