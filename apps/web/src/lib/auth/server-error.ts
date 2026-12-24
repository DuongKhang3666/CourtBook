import { ApiError } from '@/lib/api/error';

/** A failed submit, split into what belongs next to an input and what belongs to the whole form. */
export type FormServerError<Field extends string> = {
  fields: { name: Field; message: string }[];
  form: ApiError | null;
};

/** `fieldNames` must be in the order the inputs appear, so the first error is the top one. */
export function toFormError<Field extends string>(
  error: unknown,
  fieldNames: readonly Field[],
): FormServerError<Field> {
  if (!(error instanceof ApiError)) throw error;

  // The email is the only input that can be "taken"
  if (error.code === 'EMAIL_TAKEN') {
    const email = fieldNames.find((name) => name === 'email');
    if (email) return { fields: [{ name: email, message: error.message }], form: null };
  }

  // VALIDATION_ERROR carries `details.fields: [{ path, message }]`
  const issues = Array.isArray(error.details.fields) ? error.details.fields : [];
  const fields = fieldNames.flatMap((name) => {
    const issue = issues.find(
      (item): item is { path: string; message: string } =>
        item?.path === name && typeof item.message === 'string',
    );
    return issue ? [{ name, message: issue.message }] : [];
  });

  return { fields, form: fields.length > 0 ? null : error };
}
