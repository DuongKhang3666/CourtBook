import type { BookingDraft } from './booking-draft';
import type { DemoUser } from './demo-data';
import type { Random } from './random';
import { refundPercentOf } from './rules';
import { HOUR_MS, MINUTE_MS } from './vietnam-time';

/** What can happen to an online booking. Every line is a case from section 4 or 6.2 of the spec. */
type Outcome =
  | 'PAID'
  | 'PAID_AFTER_RETRY'
  | 'PAID_TWICE'
  | 'PAID_TOO_LATE'
  | 'PAID_UNDER_SUSPICION'
  | 'NO_SHOW'
  | 'CANCELLED_24H_BEFORE'
  | 'CANCELLED_6H_BEFORE'
  | 'CANCELLED_LATE'
  | 'CANCELLED_BY_OWNER'
  | 'CANCELLED_UNPAID'
  | 'EXPIRED_AFTER_FAILURE'
  | 'EXPIRED_UNPAID';

/** Rare, so it is not in the lists below: the first upcoming booking gets it, and no other. */
export const FIRST_UPCOMING_OUTCOME: Outcome = 'PAID_UNDER_SUSPICION';

// The seed goes through these lists again and again instead of choosing at random, so every
// outcome is sure to appear.
export const PAST_OUTCOMES: Outcome[] = [
  'PAID',
  'CANCELLED_24H_BEFORE',
  'PAID',
  'PAID',
  'EXPIRED_AFTER_FAILURE',
  'PAID',
  'NO_SHOW',
  'PAID',
  'PAID_AFTER_RETRY',
  'PAID',
  'CANCELLED_6H_BEFORE',
  'PAID',
  'PAID',
  'CANCELLED_BY_OWNER',
  'PAID',
  'PAID_TWICE',
  'PAID',
  'EXPIRED_UNPAID',
  'PAID',
  'CANCELLED_LATE',
  'PAID',
  'CANCELLED_UNPAID',
  'PAID',
  'PAID_TOO_LATE',
];
export const UPCOMING_OUTCOMES: Outcome[] = [
  'PAID',
  'PAID',
  'CANCELLED_24H_BEFORE',
  'PAID',
  'PAID_AFTER_RETRY',
  'PAID',
  'CANCELLED_BY_OWNER',
  'PAID',
  'PAID_TWICE',
];

const CUSTOMER_REASONS = ['Bận việc đột xuất.', 'Nhóm thiếu người.', 'Mình đặt nhầm giờ.', null];
const OWNER_REASON = 'Sân bị dột, cần sửa gấp. Mong bạn thông cảm.';

/** When a booking was cancelled, in hours before its start. */
const CANCEL_HOURS = {
  CANCELLED_24H_BEFORE: { earliest: 96, latest: 24 },
  CANCELLED_6H_BEFORE: { earliest: 23.9, latest: 6 },
  CANCELLED_LATE: { earliest: 5.9, latest: 0.5 },
  CANCELLED_BY_OWNER: { earliest: 48, latest: 1 },
};

/** `today` is 00:00 in Vietnam. Everything happens before it, or the rows would be in the future. */
export function playOutcome(
  outcome: Outcome,
  draft: BookingDraft,
  customer: DemoUser,
  random: Random,
  today: number,
) {
  // Until a customer takes it, a new booking belongs to the owner of the venue
  const { startAt, createdById: ownerId } = draft.booking;
  const start = startAt.getTime();
  const isPast = start < today;
  const latest = Math.min(start, today);

  // When the customer pressed the button. The special cases below choose another time.
  const created = random.time(latest - 5 * 24 * HOUR_MS, latest - 30 * MINUTE_MS).getTime();

  switch (outcome) {
    case 'PAID':
      draft.holdFor(customer, created);
      draft.pay(created + 2 * MINUTE_MS);
      draft.keep();
      break;

    case 'PAID_AFTER_RETRY':
      draft.holdFor(customer, created);
      draft.failToPay(created + MINUTE_MS);
      draft.pay(created + 4 * MINUTE_MS);
      draft.keep();
      break;

    // In two browser tabs. The booking needs one payment, the other one goes back in full.
    case 'PAID_TWICE': {
      draft.holdFor(customer, created);
      draft.pay(created + 2 * MINUTE_MS);
      const paidAgainAt = created + 5 * MINUTE_MS;
      draft.refund(draft.pay(created + 2.5 * MINUTE_MS, paidAgainAt), 100, paidAgainAt);
      draft.keep();
      break;
    }

    // VNPay answered after the hold and after the start time, so the booking cannot come back
    case 'PAID_TOO_LATE': {
      const lastMinute = start - 13 * MINUTE_MS;
      const paidAt = start + 2 * MINUTE_MS;
      draft.holdFor(customer, lastMinute);
      draft.refund(draft.pay(lastMinute + 5 * MINUTE_MS, paidAt), 100, paidAt);
      draft.expire();
      break;
    }

    // The customer did not try again, so the hold ran out. Recent: the admin still has to act.
    case 'PAID_UNDER_SUSPICION': {
      const recently = random.time(today - 40 * HOUR_MS, today - 30 * MINUTE_MS).getTime();
      draft.holdFor(customer, recently);
      draft.payUnderSuspicion(recently + 2 * MINUTE_MS);
      draft.expire();
      break;
    }

    case 'NO_SHOW':
      draft.holdFor(customer, created);
      draft.pay(created + 2 * MINUTE_MS);
      draft.miss();
      break;

    case 'CANCELLED_24H_BEFORE':
    case 'CANCELLED_6H_BEFORE':
    case 'CANCELLED_LATE':
    case 'CANCELLED_BY_OWNER': {
      const hours = CANCEL_HOURS[outcome];
      const cancelledAt = isPast
        ? random.time(start - hours.earliest * HOUR_MS, start - hours.latest * HOUR_MS)
        : // Recently, so that the admin still has refunds to do
          random.time(today - 40 * HOUR_MS, today - 10 * MINUTE_MS);
      const cancelled = cancelledAt.getTime();
      const booked = random.time(cancelled - 48 * HOUR_MS, cancelled - HOUR_MS).getTime();
      const byOwner = outcome === 'CANCELLED_BY_OWNER';

      draft.holdFor(customer, booked);
      const payment = draft.pay(booked + 2 * MINUTE_MS);
      if (byOwner) draft.cancel(cancelled, ownerId, OWNER_REASON);
      else draft.cancel(cancelled, customer.id, random.pick(CUSTOMER_REASONS));
      draft.refund(payment, byOwner ? 100 : refundPercentOf(startAt, cancelledAt), cancelled);
      break;
    }

    case 'CANCELLED_UNPAID':
      draft.holdFor(customer, created);
      draft.cancel(created + 4 * MINUTE_MS, customer.id, null);
      break;

    case 'EXPIRED_AFTER_FAILURE':
      draft.holdFor(customer, created);
      draft.failToPay(created + 3 * MINUTE_MS);
      draft.expire();
      break;

    case 'EXPIRED_UNPAID':
      draft.holdFor(customer, created);
      draft.openPayment(created + MINUTE_MS);
      draft.expire();
      break;
  }
}
