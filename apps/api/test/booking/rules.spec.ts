import type { BookingStatus } from '@courtbook/shared';
import { depositOf as seedDeposit, refundPercentOf as seedRefund } from '../../prisma/seed/rules';
import { newBookingCode } from '../../src/modules/bookings/booking-code';
import {
  cancellationAt,
  depositOf,
  priceBooking,
  refundAmountOf,
  refundPercentOf,
  statusAt,
} from '../../src/modules/bookings/booking-rules';
import { allWeek } from '../catalog/helpers';

// Expected numbers are written out, not calculated, so a mistake in a constant shows too.
// prisma/seed/rules.ts is a second version of the same rules, written by someone else.

const HOUR = 60 * 60 * 1000;

describe('deposit', () => {
  it.each([
    ['the example of the spec', 160_000, 90, 48_000],
    ['149.998/hour: 30%, 44.999,4 rounded up', 149_998, 60, 45_000],
    ['149.999/hour: 30%, 44.999,7 rounded up', 149_999, 60, 45_000],
    ['exactly 150.000/hour: 50%', 150_000, 60, 75_000],
    ['1 dong below the threshold for 1,5 hours', 224_999, 90, 68_000],
    ['exactly on the threshold for 1,5 hours', 225_000, 90, 113_000],
    ['1 dong below the threshold for 4 hours', 599_999, 240, 180_000],
    ['exactly on the threshold for 4 hours', 600_000, 240, 300_000],
    ['1 hour at 100.000 and 1 hour at 200.000', 300_000, 120, 150_000],
    ['1 hour at 100.000 and 1 hour at 199.998', 299_998, 120, 90_000],
    ['a multiple of 1.000 stays as it is', 100_000, 60, 30_000],
    ['1 dong more goes to the next 1.000', 100_002, 60, 31_000],
    ['never more than the total', 600, 60, 600],
    ['the highest price for 4 hours', 2_000_000_000, 240, 1_000_000_000],
  ])('%s', (_case, total, minutes, deposit) => {
    expect(depositOf(total, minutes)).toBe(deposit);
  });

  it('is the same as in the seed, for every length and prices all around the threshold', () => {
    for (let minutes = 60; minutes <= 240; minutes += 30) {
      const threshold = (150_000 * minutes) / 60;
      const totals = [1, 2, 999, 1_000, 1_001, threshold * 3, 499_999_999];
      for (let offset = -2_500; offset <= 2_500; offset++) totals.push(threshold + offset);

      const different = totals.filter(
        (total) => depositOf(total, minutes) !== seedDeposit(total, minutes),
      );
      expect({ minutes, different }).toEqual({ minutes, different: [] });
    }
  });
});

describe('refund', () => {
  const startAt = new Date('2026-12-24T18:00:00+07:00');
  const before = (ms: number) => new Date(startAt.getTime() - ms);

  it.each([
    ['more than 24 hours', 24 * HOUR + 1, 100],
    ['exactly 24 hours', 24 * HOUR, 100],
    ['1 ms less than 24 hours', 24 * HOUR - 1, 50],
    ['1 ms more than 6 hours', 6 * HOUR + 1, 50],
    ['exactly 6 hours', 6 * HOUR, 50],
    ['1 ms less than 6 hours', 6 * HOUR - 1, 0],
    ['1 ms', 1, 0],
  ])('%s before the start', (_case, ms, percent) => {
    expect(refundPercentOf(startAt, before(ms))).toBe(percent);
    expect(seedRefund(startAt, before(ms))).toBe(percent);
  });

  it('is a percentage of the deposit, in whole dong', () => {
    expect(refundAmountOf(48_000, 100)).toBe(48_000);
    expect(refundAmountOf(113_000, 50)).toBe(56_500);
    expect(refundAmountOf(48_000, 0)).toBe(0);
    // Only possible for a booking under 1.000 dong in total
    expect(refundAmountOf(999, 50)).toBe(500);
  });

  const booking = { status: 'CONFIRMED' as BookingStatus, startAt, endAt: before(-HOUR) };
  const paid = [{ status: 'SUCCESS' as const, amount: 48_000 }];

  it('uses what was really paid', () => {
    const at = before(24 * HOUR - 1);
    const refund = (payments: Parameters<typeof cancellationAt>[1]) =>
      cancellationAt({ ...booking, holdExpiresAt: null }, payments, at);

    expect(refund(paid)).toEqual({ refundPercent: 50, refundAmount: 24_000 });
    expect(refund([])).toEqual({ refundPercent: 50, refundAmount: 0 });
    // Paid twice: the extra payment already goes back on its own
    expect(refund([{ status: 'REFUND_PENDING', amount: 48_000 }, ...paid])).toEqual({
      refundPercent: 50,
      refundAmount: 24_000,
    });
    expect(refund([{ status: 'FAILED', amount: 48_000 }])).toMatchObject({ refundAmount: 0 });
  });

  it.each([
    ['confirmed, 1 ms before the start', 'CONFIRMED', 1, true],
    ['confirmed, at the start', 'CONFIRMED', 0, false],
    ['held, before the hold ends', 'PENDING_PAYMENT', 2 * HOUR + 1, true],
    ['held, when the hold ends', 'PENDING_PAYMENT', 2 * HOUR, false],
    ['cancelled', 'CANCELLED', HOUR, false],
    ['expired', 'EXPIRED', HOUR, false],
    ['played', 'COMPLETED', HOUR, false],
    ['missed', 'NO_SHOW', HOUR, false],
  ] as const)('can cancel: %s', (_case, status, ms, allowed) => {
    const row = { ...booking, status, holdExpiresAt: before(2 * HOUR) };
    expect(cancellationAt(row, paid, before(ms)) !== null).toBe(allowed);
  });
});

describe('status at a moment', () => {
  const now = new Date('2026-12-24T18:00:00+07:00');
  const at = (ms: number) => new Date(now.getTime() + ms);
  const status = (stored: BookingStatus, holdExpiresAt: Date | null, endAt: Date) =>
    statusAt({ status: stored, holdExpiresAt, endAt }, now);

  it('ends a hold exactly at its limit', () => {
    expect(status('PENDING_PAYMENT', at(1), at(HOUR))).toBe('PENDING_PAYMENT');
    expect(status('PENDING_PAYMENT', at(0), at(HOUR))).toBe('EXPIRED');
    expect(status('PENDING_PAYMENT', at(-1), at(HOUR))).toBe('EXPIRED');
  });

  it('completes a confirmed booking exactly at its end', () => {
    expect(status('CONFIRMED', at(-HOUR), at(1))).toBe('CONFIRMED');
    expect(status('CONFIRMED', at(-HOUR), at(0))).toBe('COMPLETED');
  });

  it.each(['CANCELLED', 'EXPIRED', 'NO_SHOW', 'COMPLETED'] as const)(
    'never changes %s',
    (final) => {
      expect(status(final, at(-HOUR), at(-HOUR))).toBe(final);
      expect(status(final, at(HOUR), at(HOUR))).toBe(final);
    },
  );
});

describe('price of a booking', () => {
  // Open 17:00-21:00. Prices cover 17:00-20:00 only.
  const court = {
    venue: { openMinute: 1020, closeMinute: 1260 },
    priceRules: [...allWeek(1020, 1080, 100_000), ...allWeek(1080, 1200, 200_000)],
  };
  const range = { date: '2027-01-15', startMinute: 1050, endMinute: 1140 };
  const now = new Date('2027-01-15T10:00:00+07:00');
  const codeOf = (change: Partial<typeof range>, at = now) => {
    try {
      priceBooking(court, { ...range, ...change }, 'ONLINE', at);
      return 'accepted';
    } catch (error) {
      return (error as { code?: string }).code;
    }
  };

  it('adds up the slots and splits the total', () => {
    expect(priceBooking(court, range, 'ONLINE', now)).toEqual({
      startAt: new Date('2027-01-15T17:30:00+07:00'),
      endAt: new Date('2027-01-15T19:00:00+07:00'),
      slots: [
        { startMinute: 1050, price: 50_000 },
        { startMinute: 1080, price: 100_000 },
        { startMinute: 1110, price: 100_000 },
      ],
      // 250.000 for 1,5 hours is above 150.000/hour
      totalAmount: 250_000,
      depositAmount: 125_000,
      payAtVenueAmount: 125_000,
    });
  });

  it.each([
    ['1 ms before the start', '2027-01-15T17:29:59.999+07:00', 'accepted'],
    ['at the start', '2027-01-15T17:30:00+07:00', 'TIME_IN_PAST'],
    ['the next day', '2027-01-16T10:00:00+07:00', 'TIME_IN_PAST'],
    ['14 days ahead, from midnight in Vietnam', '2027-01-01T00:00:00+07:00', 'accepted'],
    ['15 days ahead, until midnight', '2026-12-31T23:59:59.999+07:00', 'TOO_FAR_AHEAD'],
  ])('booked %s: %s', (_case, moment, expected) => {
    expect(codeOf({}, new Date(moment))).toBe(expected);
  });

  it.each([
    ['from opening time', 1020, 1080, 'accepted'],
    ['half an hour too early', 990, 1080, 'OUTSIDE_OPENING_HOURS'],
    ['half an hour too late', 1200, 1290, 'OUTSIDE_OPENING_HOURS'],
    ['until midnight', 1200, 1440, 'OUTSIDE_OPENING_HOURS'],
    ['until the last price', 1140, 1200, 'accepted'],
    ['with one slot without a price', 1170, 1230, 'PRICE_NOT_SET'],
  ])('%s', (_case, startMinute, endMinute, expected) => {
    expect(codeOf({ startMinute, endMinute })).toBe(expected);
  });
});

it('booking codes are easy to read and differ', () => {
  const codes = Array.from({ length: 200 }, () => newBookingCode());

  // No 0, O, 1, I or L. "DM" is the prefix of the seed.
  for (const code of codes) expect(code).toMatch(/^CB[2-9A-HJKMNP-Z]{6}$/);
  expect(new Set(codes).size).toBe(200);
});
