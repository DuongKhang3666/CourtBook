import type { PriceRule, Slot } from '@courtbook/shared';
import {
  bookableStarts,
  buildDaySlots,
  type SlotBooking,
} from '../../src/modules/availability/slots';
import {
  instantOf,
  isBookableDate,
  vietnamDateOf,
} from '../../src/modules/availability/vietnam-time';

const DATE = '2027-01-15'; // Friday
const rules: PriceRule[] = [
  { dayType: 'WEEKDAY', startMinute: 1020, endMinute: 1260, pricePerHour: 100_000 },
];
const LONG_BEFORE = new Date('2027-01-10T00:00:00Z');

const booking = (
  start: number,
  end: number,
  overrides: Partial<SlotBooking> = {},
): SlotBooking => ({
  startAt: instantOf(DATE, start),
  endAt: instantOf(DATE, end),
  status: 'CONFIRMED',
  source: 'ONLINE',
  holdExpiresAt: null,
  ...overrides,
});

/** A court open 17:00-21:00 (1020-1260). */
const day = (bookings: SlotBooking[] = [], now = LONG_BEFORE, dayRules = rules) =>
  buildDaySlots({
    date: DATE,
    openMinute: 1020,
    closeMinute: 1260,
    rules: dayRules,
    bookings,
    now,
  });

const statuses = (slots: Slot[]) => slots.map((slot) => slot.status);
const A = 'AVAILABLE';
const B = 'BOOKED';
const H = 'HELD';
const S = 'TOO_SHORT';
const U = 'UNAVAILABLE';

describe('buildDaySlots', () => {
  it('has one cell per 30 minutes with the price of those 30 minutes', () => {
    const slots = day();

    expect(slots.map((slot) => slot.startMinute)).toEqual([
      1020, 1050, 1080, 1110, 1140, 1170, 1200, 1230,
    ]);
    expect(slots[0]).toEqual({ startMinute: 1020, status: A, price: 50_000 });
    expect(bookableStarts(slots)).toEqual([1020, 1050, 1080, 1110, 1140, 1170, 1200]);
  });

  it('keeps ranges half-open: 18:00-19:00 leaves both neighbours free', () => {
    expect(statuses(day([booking(1080, 1140)]))).toEqual([A, A, B, B, A, A, A, A]);
  });

  it('marks a free gap shorter than 1 hour', () => {
    const slots = day([booking(1050, 1110), booking(1140, 1230)]);

    expect(statuses(slots)).toEqual([S, B, B, S, B, B, B, S]);
    expect(bookableStarts(slots)).toEqual([]);
  });

  it('shows a live hold as HELD and ignores an expired one', () => {
    const hold = (holdExpiresAt: Date) =>
      booking(1080, 1140, { status: 'PENDING_PAYMENT', holdExpiresAt });

    expect(statuses(day([hold(new Date('2027-01-10T00:05:00Z'))]))[2]).toBe(H);
    expect(statuses(day([hold(new Date('2027-01-09T23:59:00Z'))]))[2]).toBe(A);
  });

  it.each(['CANCELLED', 'EXPIRED'] as const)('ignores a %s booking', (status) => {
    expect(statuses(day([booking(1080, 1140, { status })]))).toEqual(Array(8).fill(A));
  });

  it.each(['COMPLETED', 'NO_SHOW'] as const)('counts a %s booking', (status) => {
    expect(statuses(day([booking(1080, 1140, { status })]))[2]).toBe(B);
  });

  it('does not say that a blocked time is booked', () => {
    expect(statuses(day([booking(1080, 1140, { source: 'BLOCK' })]))[2]).toBe(U);
  });

  it('closes cells without a price', () => {
    const gap: PriceRule[] = [
      { ...rules[0]!, endMinute: 1080 },
      { ...rules[0]!, startMinute: 1140 },
    ];
    const slots = day([], LONG_BEFORE, gap);

    expect(statuses(slots)).toEqual([A, A, U, U, A, A, A, A]);
    expect(slots[2]!.price).toBeNull();
    expect(bookableStarts(slots)).not.toContain(1050);
  });

  it('closes cells that have started, including the one starting now', () => {
    expect(statuses(day([], instantOf(DATE, 1080)))).toEqual([U, U, U, A, A, A, A, A]);
    expect(statuses(day([], new Date(instantOf(DATE, 1080).getTime() - 1)))[2]).toBe(A);
  });

  it('closes a day in the past or more than 14 days ahead', () => {
    expect(statuses(day([], new Date('2027-01-16T00:00:00Z')))).toEqual(Array(8).fill(U));
    expect(statuses(day([], new Date('2026-12-31T00:00:00Z')))).toEqual(Array(8).fill(U));
  });
});

describe('Vietnam time', () => {
  it('turns a date and minutes into a moment', () => {
    expect(instantOf(DATE, 0).toISOString()).toBe('2027-01-14T17:00:00.000Z');
    expect(instantOf(DATE, 1440).toISOString()).toBe('2027-01-15T17:00:00.000Z');
  });

  it('changes date at 17:00 UTC', () => {
    expect(vietnamDateOf(new Date('2027-01-14T16:59:59Z'))).toBe('2027-01-14');
    expect(vietnamDateOf(new Date('2027-01-14T17:00:00Z'))).toBe('2027-01-15');
  });

  it('accepts today and the next 14 days, counted in Vietnam', () => {
    const now = new Date('2027-01-14T17:30:00Z'); // 00:30 on the 15th in Vietnam

    expect(isBookableDate('2027-01-14', now)).toBe(false);
    expect(isBookableDate('2027-01-15', now)).toBe(true);
    expect(isBookableDate('2027-01-29', now)).toBe(true);
    expect(isBookableDate('2027-01-30', now)).toBe(false);
  });
});
