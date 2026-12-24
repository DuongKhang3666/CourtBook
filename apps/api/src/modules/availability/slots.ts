import {
  BookingSource,
  BookingStatus,
  MIN_BOOKING_MINUTES,
  SLOT_MINUTES,
  SlotStatus,
  type PriceRule,
  type Slot,
} from '@courtbook/shared';
import { dayTypeOf, slotPrice } from '../pricing/price';
import { instantOf, isBookableDate } from './vietnam-time';

/** The statuses that take a court, the same list as the database constraint bookings_no_overlap. */
export const OCCUPYING_STATUSES: BookingStatus[] = [
  BookingStatus.PENDING_PAYMENT,
  BookingStatus.CONFIRMED,
  BookingStatus.COMPLETED,
  BookingStatus.NO_SHOW,
];

export type SlotBooking = {
  startAt: Date;
  endAt: Date;
  status: BookingStatus;
  source: BookingSource;
  holdExpiresAt: Date | null;
};

/** An unpaid hold stops counting when it expires, even if no job has marked it EXPIRED yet. */
function isOccupying(booking: SlotBooking, now: Date): boolean {
  if (!OCCUPYING_STATUSES.includes(booking.status)) return false;
  if (booking.status !== BookingStatus.PENDING_PAYMENT) return true;
  return booking.holdExpiresAt !== null && booking.holdExpiresAt > now;
}

type DayInput = {
  date: string;
  openMinute: number;
  closeMinute: number;
  /** Price rules of this court, of any day type. */
  rules: readonly PriceRule[];
  /** Bookings of this court. Those of other days are ignored. */
  bookings: readonly SlotBooking[];
  now: Date;
};

/** The 30-minute cells of one court on one day, from opening to closing time. */
export function buildDaySlots(input: DayInput): Slot[] {
  const { date, openMinute, closeMinute, rules, now } = input;
  const dayType = dayTypeOf(date);
  const bookable = isBookableDate(date, now);
  const bookings = input.bookings.filter((booking) => isOccupying(booking, now));

  const slots: Slot[] = [];
  for (let minute = openMinute; minute < closeMinute; minute += SLOT_MINUTES) {
    const start = instantOf(date, minute);
    const end = instantOf(date, minute + SLOT_MINUTES);
    const price = slotPrice(rules, dayType, minute);
    // Half-open ranges: a booking that ends at 19:00 leaves the 19:00 slot free
    const booking = bookings.find(({ startAt, endAt }) => startAt < end && endAt > start);

    let status: SlotStatus;
    if (!bookable || start <= now) status = SlotStatus.UNAVAILABLE;
    else if (booking?.source === BookingSource.BLOCK) status = SlotStatus.UNAVAILABLE;
    else if (booking?.status === BookingStatus.PENDING_PAYMENT) status = SlotStatus.HELD;
    else if (booking) status = SlotStatus.BOOKED;
    else if (price === null) status = SlotStatus.UNAVAILABLE;
    else status = SlotStatus.AVAILABLE;

    slots.push({ startMinute: minute, status, price });
  }
  return markShortGaps(slots);
}

/** A free gap shorter than the minimum booking cannot be sold. */
function markShortGaps(slots: Slot[]): Slot[] {
  const needed = MIN_BOOKING_MINUTES / SLOT_MINUTES;
  let gapStart = 0;
  // One step past the end, to close a gap that lasts until closing time
  for (let index = 0; index <= slots.length; index++) {
    if (slots[index]?.status === SlotStatus.AVAILABLE) continue;
    if (index - gapStart < needed) {
      for (const slot of slots.slice(gapStart, index)) slot.status = SlotStatus.TOO_SHORT;
    }
    gapStart = index + 1;
  }
  return slots;
}

/** Start times from which the shortest booking (1 hour) still fits. */
export function bookableStarts(slots: readonly Slot[]): number[] {
  const needed = MIN_BOOKING_MINUTES / SLOT_MINUTES;
  return slots
    .filter((_, index) => {
      const range = slots.slice(index, index + needed);
      return range.length === needed && range.every((slot) => slot.status === SlotStatus.AVAILABLE);
    })
    .map((slot) => slot.startMinute);
}
