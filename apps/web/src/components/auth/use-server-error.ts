import { useState } from 'react';
import type { FieldPath, FieldValues, UseFormReturn } from 'react-hook-form';
import type { ApiError } from '@/lib/api';
import { toFormError } from '@/lib/auth/server-error';

/** Shows what the API answered: next to the inputs when it can, otherwise above the button. */
export function useServerError<Input extends FieldValues, Output>(
  { setError, setFocus }: UseFormReturn<Input, unknown, Output>,
  fieldNames: readonly FieldPath<Input>[],
) {
  const [formError, setFormError] = useState<ApiError | null>(null);

  return {
    formError,
    clear: () => setFormError(null),
    show(error: unknown) {
      const { fields, form } = toFormError(error, fieldNames);
      fields.forEach(({ name, message }) => setError(name, { message }));
      if (fields[0]) setFocus(fields[0].name);
      setFormError(form);
    },
  };
}
