import { ApiError } from '@/lib/api/error';
import { toFormError } from './server-error';

const FIELDS = ['fullName', 'email', 'password'] as const;

describe('toFormError', () => {
  it('puts EMAIL_TAKEN next to the email input', () => {
    const error = new ApiError('EMAIL_TAKEN', 'taken', 409);

    expect(toFormError(error, FIELDS)).toEqual({
      fields: [{ name: 'email', message: 'taken' }],
      form: null,
    });
  });

  it('lists field errors in the order of the inputs', () => {
    const error = new ApiError('VALIDATION_ERROR', 'invalid', 400, {
      fields: [
        { path: 'password', message: 'too short' },
        { path: 'fullName', message: 'required' },
      ],
    });

    expect(toFormError(error, FIELDS).fields.map((field) => field.name)).toEqual([
      'fullName',
      'password',
    ]);
  });

  it.each([
    new ApiError('INVALID_CREDENTIALS', 'wrong', 401),
    new ApiError('TOO_MANY_REQUESTS', 'slow down', 429),
    new ApiError('VALIDATION_ERROR', 'invalid', 400, { fields: [{ path: 'other', message: 'x' }] }),
  ])('shows $code for the whole form', (error) => {
    expect(toFormError(error, FIELDS)).toEqual({ fields: [], form: error });
  });

  it('does not hide a programming error', () => {
    expect(() => toFormError(new TypeError('bug'), FIELDS)).toThrow('bug');
  });
});
