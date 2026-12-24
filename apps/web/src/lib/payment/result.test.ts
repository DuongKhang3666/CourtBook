import type { BookingStatus, PaymentStatus } from '@courtbook/shared';
import {
  cameAfterStart,
  isUnsettled,
  paymentResult,
  type Attempt,
  type PaymentResult,
} from './result';

const attemptOf = (status: PaymentStatus | 'NONE') =>
  status === 'NONE' ? undefined : ({ status, paidAt: null } as Attempt);

/** For each booking status: the result per payment status, as [VNPay said paid, said not]. */
type Row = Record<PaymentStatus | 'NONE', [PaymentResult, PaymentResult]>;

const every = (result: PaymentResult): Row => ({
  NONE: [result, result],
  PENDING: [result, result],
  SUCCESS: [result, result],
  FAILED: [result, result],
  REFUND_PENDING: [result, result],
  REFUNDED: [result, result],
});

const TABLE: Record<BookingStatus, Row> = {
  PENDING_PAYMENT: {
    NONE: ['confirming', 'failed'],
    PENDING: ['confirming', 'failed'],
    SUCCESS: ['confirming', 'confirming'],
    FAILED: ['failed', 'failed'],
    REFUND_PENDING: ['refund', 'refund'],
    REFUNDED: ['refunded', 'refunded'],
  },
  CONFIRMED: every('confirmed'),
  COMPLETED: every('past'),
  NO_SHOW: every('past'),
  CANCELLED: {
    ...every('cancelled'),
    NONE: ['confirming', 'cancelled'],
    PENDING: ['confirming', 'cancelled'],
  },
  EXPIRED: {
    NONE: ['confirming', 'expired'],
    PENDING: ['confirming', 'expired'],
    SUCCESS: ['confirming', 'confirming'],
    FAILED: ['expired', 'expired'],
    REFUND_PENDING: ['refund', 'refund'],
    REFUNDED: ['refunded', 'refunded'],
  },
};

const cases = Object.entries(TABLE).flatMap(([status, row]) =>
  Object.entries(row).flatMap(([payment, [paid, notPaid]]) => [
    [status, payment, true, paid] as const,
    [status, payment, false, notPaid] as const,
  ]),
);

it.each(cases)('booking %s, payment %s, reported paid %s: %s', (status, payment, paid, result) => {
  expect(paymentResult(status as BookingStatus, attemptOf(payment as PaymentStatus), paid)).toBe(
    result,
  );
});

it('never says "booked" for a booking that is not confirmed', () => {
  expect(
    cases.filter(([status, , , result]) => result === 'confirmed' && status !== 'CONFIRMED'),
  ).toHaveLength(0);
});

it('keeps asking only while something can still arrive', () => {
  expect(isUnsettled('confirming', attemptOf('SUCCESS'))).toBe(true);
  expect(isUnsettled('failed', attemptOf('PENDING'))).toBe(true);
  expect(isUnsettled('failed', attemptOf('FAILED'))).toBe(false);
  expect(isUnsettled('confirmed', attemptOf('SUCCESS'))).toBe(false);
});

it.each([
  ['2026-12-25T10:59:59.000Z', false],
  ['2026-12-25T11:00:00.000Z', true],
  [null, false],
])('money paid at %s came after the 11:00 start: %s', (paidAt, after) => {
  expect(cameAfterStart({ paidAt } as Attempt, '2026-12-25T11:00:00.000Z')).toBe(after);
});
