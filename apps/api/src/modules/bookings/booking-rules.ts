import {
  BookingSource,
  BookingStatus,
  BookingTab,
  DEPOSIT_PERCENT_BELOW_THRESHOLD,
  DEPOSIT_PERCENT_FROM_THRESHOLD,
  DEPOSIT_ROUNDING,
  DEPOSIT_THRESHOLD_PER_HOUR,
  MAX_ADVANCE_DAYS,
  MAX_BLOCK_ADVANCE_DAYS,
  PaymentStatus,
  REFUND_TIERS,
  type Booking,
  type PriceRule,
  type QuoteRequest,
} from '@courtbook/shared';
import type { Prisma } from '../../generated/prisma/client';
import { instantOf, isBookableDate } from '../availability/vietnam-time';
import { dayTypeOf, priceRange } from '../pricing/price';
import { refused } from './booking-errors';

// The rules of section 4 as pure functions: no database, and no clock. Callers pass `now`, so one
// request uses one moment for all its decisions, and a test can stand exactly on a limit.

const MS_PER_HOUR = 60 * 60 * 1000;

// ---- Money ----

/** The part of an ONLINE booking that is paid through VNPay. The rest is paid at the venue. */
export function depositOf(totalAmount: number, lengthInMinutes: number): number {
  // "total / hours >= threshold", multiplied out so that only whole numbers are compared
  const isFromThreshold = totalAmount * 60 >= DEPOSIT_THRESHOLD_PER_HOUR * lengthInMinutes;
  const percent = isFromThreshold
    ? DEPOSIT_PERCENT_FROM_THRESHOLD
    : DEPOSIT_PERCENT_BELOW_THRESHOLD;
  const roundedUp =
    Math.ceil((totalAmount * percent) / (100 * DEPOSIT_ROUNDING)) * DEPOSIT_ROUNDING;
  return Math.min(roundedUp, totalAmount);
}

/** What a customer gets back for cancelling at `cancelledAt`, as a percentage of the deposit. */
export function refundPercentOf(startAt: Date, cancelledAt: Date): number {
  const msLeft = startAt.getTime() - cancelledAt.getTime();
  return REFUND_TIERS.find((tier) => msLeft >= tier.minHoursBefore * MS_PER_HOUR)?.percent ?? 0;
}

/** Deposits are multiples of 1.000, so rounding only matters for totals under 1.000 dong. */
export function refundAmountOf(paidDeposit: number, percent: number): number {
  return Math.ceil((paidDeposit * percent) / 100);
}

type DayRange = Omit<QuoteRequest, 'courtId'>;
type OpeningHours = { openMinute: number; closeMinute: number };

const maxAdvanceDaysOf = (source: BookingSource) =>
  source === BookingSource.BLOCK ? MAX_BLOCK_ADVANCE_DAYS : MAX_ADVANCE_DAYS;

/** When a court may be taken. */
export function checkTime(
  { openMinute, closeMinute }: OpeningHours,
  { date, startMinute, endMinute }: DayRange,
  source: BookingSource,
  now: Date,
) {
  const startAt = instantOf(date, startMinute);
  const endAt = instantOf(date, endMinute);
  // People at the counter may already be playing when the owner writes them down
  const deadline = source === BookingSource.WALK_IN ? endAt : startAt;
  if (deadline <= now) throw refused('TIME_IN_PAST');
  if (!isBookableDate(date, now, maxAdvanceDaysOf(source))) throw refused('TOO_FAR_AHEAD');
  if (startMinute < openMinute || endMinute > closeMinute) throw refused('OUTSIDE_OPENING_HOURS');
  return { startAt, endAt };
}

/** Checks the time and calculates the money. Both the quote and the booking use this function. */
export function priceBooking(
  { venue, priceRules }: { venue: OpeningHours; priceRules: readonly PriceRule[] },
  range: DayRange,
  source: BookingSource,
  now: Date,
) {
  const time = checkTime(venue, range, source, now);
  const { date, startMinute, endMinute } = range;
  const price = priceRange(priceRules, dayTypeOf(date), startMinute, endMinute);
  if (!price) throw refused('PRICE_NOT_SET');

  const depositAmount =
    source === BookingSource.ONLINE ? depositOf(price.totalAmount, endMinute - startMinute) : 0;
  return {
    ...time,
    slots: price.slots,
    totalAmount: price.totalAmount,
    depositAmount,
    payAtVenueAmount: price.totalAmount - depositAmount,
  };
}

// ---- Status ----
//
// The job that writes EXPIRED and COMPLETED runs once a minute and may be late, or not run at all
// while a free server sleeps. So a stored status is never shown or trusted without the clock.
// `statusAt` and `tabFilter` say the same thing, once for one row and once for a query.

type StatusRow = { status: BookingStatus; holdExpiresAt: Date | null; endAt: Date };

/** The status a booking really has at `now`. */
export function statusAt({ status, holdExpiresAt, endAt }: StatusRow, now: Date): BookingStatus {
  if (status === BookingStatus.PENDING_PAYMENT && holdExpiresAt! <= now) {
    return BookingStatus.EXPIRED;
  }
  if (status === BookingStatus.CONFIRMED && endAt <= now) return BookingStatus.COMPLETED;
  return status;
}

/** Bookings that are waiting for their payment. An expired hold is not, whatever its status says. */
export const isOnHold = (now: Date) =>
  ({
    status: BookingStatus.PENDING_PAYMENT,
    holdExpiresAt: { gt: now },
  }) satisfies Prisma.BookingWhereInput;

/** Holds that nobody paid in time and that still have to be marked EXPIRED. */
export const isOverdue = (now: Date) =>
  ({
    status: BookingStatus.PENDING_PAYMENT,
    holdExpiresAt: { lte: now },
  }) satisfies Prisma.BookingWhereInput;

/** Every booking is in exactly one tab. */
export function tabFilter(tab: BookingTab, now: Date): Prisma.BookingWhereInput {
  const { CONFIRMED, COMPLETED, NO_SHOW, CANCELLED, EXPIRED } = BookingStatus;
  switch (tab) {
    case BookingTab.UPCOMING:
      return { OR: [isOnHold(now), { status: CONFIRMED, endAt: { gt: now } }] };
    case BookingTab.PLAYED:
      return {
        OR: [{ status: { in: [COMPLETED, NO_SHOW] } }, { status: CONFIRMED, endAt: { lte: now } }],
      };
    case BookingTab.CANCELLED:
      return { OR: [{ status: { in: [CANCELLED, EXPIRED] } }, isOverdue(now)] };
  }
}

/**
 * What the customer gets back when the booking is cancelled at `now`, or null when nobody can
 * cancel it any more. The percentage depends on the time only when the customer cancels.
 */
export function cancellationAt(
  booking: StatusRow & { startAt: Date },
  payments: readonly { status: PaymentStatus; amount: number }[],
  now: Date,
  refundPercent = refundPercentOf(booking.startAt, now),
): Booking['cancellation'] {
  const status = statusAt(booking, now);
  const isOpen = status === BookingStatus.PENDING_PAYMENT || status === BookingStatus.CONFIRMED;
  if (!isOpen || booking.startAt <= now) return null;

  // At most one payment is SUCCESS. A second one (paid twice) goes back in full by itself.
  const paid = payments.find((payment) => payment.status === PaymentStatus.SUCCESS)?.amount ?? 0;
  return { refundPercent, refundAmount: refundAmountOf(paid, refundPercent) };
}

/** Owners often do this at closing time or the next morning, when the game is already over. */
const NO_SHOW_HOURS_AFTER_END = 24;

/** From the start of the game until 24 hours after its end. Only this function knows the rule. */
export function canMarkNoShow(
  booking: StatusRow & { startAt: Date; source: BookingSource },
  now: Date,
): boolean {
  const status = statusAt(booking, now);
  const lastMoment = booking.endAt.getTime() + NO_SHOW_HOURS_AFTER_END * MS_PER_HOUR;
  return (
    booking.source !== BookingSource.BLOCK && // nobody was expected
    (status === BookingStatus.CONFIRMED || status === BookingStatus.COMPLETED) &&
    booking.startAt <= now &&
    now.getTime() <= lastMoment
  );
}
