import { BUSINESS_ERROR_MESSAGES } from '@courtbook/shared';
import { ApiError, networkError } from '@/lib/api/error';
import { holdProblem } from './hold-problem';

const failure = (code: string, status: number) => new ApiError(code, 'từ máy chủ', status);

it.each([
  ['SLOT_TAKEN', 409],
  ['TIME_IN_PAST', 400],
  ['TOO_FAR_AHEAD', 400],
  ['PRICE_NOT_SET', 400],
  ['COURT_UNAVAILABLE', 409],
  ['OUTSIDE_OPENING_HOURS', 400],
] as const)('%s: says what happened and lets go of the chosen time', (code, status) => {
  const problem = holdProblem(failure(code, status));
  expect(problem.message).toBe(BUSINESS_ERROR_MESSAGES[code]);
  expect(problem.dropSelection).toBe(true);
});

it('reloads the venue when the court or the opening hours changed', () => {
  expect(holdProblem(failure('COURT_UNAVAILABLE', 409)).reloadVenue).toBe(true);
  expect(holdProblem(failure('OUTSIDE_OPENING_HOURS', 400)).reloadVenue).toBe(true);
  expect(holdProblem(failure('SLOT_TAKEN', 409)).reloadVenue).toBeUndefined();
});

it('keeps the time and leads on for the hold limit and an ended session', () => {
  expect(holdProblem(failure('PENDING_LIMIT_REACHED', 409))).toEqual({
    message: BUSINESS_ERROR_MESSAGES.PENDING_LIMIT_REACHED,
    link: 'MY_BOOKINGS',
  });
  expect(holdProblem(failure('UNAUTHORIZED', 401)).link).toBe('LOGIN');
  expect(holdProblem(failure('FORBIDDEN', 403)).message).toContain('tài khoản khách');
  expect(holdProblem(failure('TOO_MANY_REQUESTS', 429)).dropSelection).toBeUndefined();
});

it.each([networkError(), failure('INTERNAL_ERROR', 500), failure('INVALID_RESPONSE', 201)])(
  'never claims the hold failed when that is unknown ($code)',
  (error) => {
    const problem = holdProblem(error);
    expect(problem.message).toContain('chưa rõ');
    expect(problem.link).toBe('MY_BOOKINGS');
    expect(problem.dropSelection).toBeUndefined();
  },
);

it('asks to press again when the system is busy, without saying whether the hold exists', () => {
  const problem = holdProblem(failure('DATABASE_UNAVAILABLE', 503));
  expect(problem.message).toContain('chưa xác nhận được');
  expect(problem.message).toContain('bấm Giữ chỗ lại');
  expect(problem.mayBeHeld).toBe(true);
  expect(problem.dropSelection).toBeUndefined();
});

it('shows the text of the API for anything else', () => {
  expect(holdProblem(failure('VALIDATION_ERROR', 400))).toEqual({ message: 'từ máy chủ' });
});
