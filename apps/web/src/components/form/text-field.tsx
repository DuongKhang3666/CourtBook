import { CircleAlert } from 'lucide-react';
import { useId } from 'react';
import { Input } from '@/components/ui/input';

type TextFieldProps = React.ComponentProps<typeof Input> & {
  label: string;
  hint?: string;
  error?: string;
};

/** Label, input, hint and error, linked so screen readers read them together. */
export function TextField({
  label,
  hint,
  error,
  'aria-describedby': describedBy,
  ...inputProps
}: TextFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId, describedBy].filter(Boolean).join(' ') || undefined}
        {...inputProps}
      />
      {hint && (
        <p id={hintId} className="type-caption text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="type-caption flex items-start gap-1 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          {error}
        </p>
      )}
    </div>
  );
}
