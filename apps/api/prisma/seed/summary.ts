import type { Booking } from '../../src/generated/prisma/client';
import type { DemoBookings } from './bookings';
import { ACTIVE_VENUES } from './demo-data';
import { DAYS_BACK } from './schedule';
import { dateOf, dayNumberOf, HOUR_MS } from './vietnam-time';

/**
 * The dashboard figures (section 8) of the past 30 days, yesterday included, calculated without
 * the API. The owner pages should show the same numbers as long as nobody added bookings.
 */
export function summarize({ bookings, payments }: DemoBookings, now: Date) {
  const today = dayNumberOf(now);
  const isInPeriod = (booking: Booking) => dayNumberOf(booking.startAt) < today;

  // What the customer paid and did not get back. A second payment for the same booking is
  // returned in full, so it adds 0.
  const keptOf = (booking: Booking) =>
    payments
      .filter((payment) => payment.bookingId === booking.id && payment.paidAt)
      .reduce((sum, payment) => sum + payment.amount - payment.refundAmount, 0);

  const revenueOf = (booking: Booking) => {
    if (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED') {
      return booking.totalAmount;
    }
    if (booking.status === 'NO_SHOW' || booking.status === 'CANCELLED') return keptOf(booking);
    return 0;
  };
  const isPlayed = (booking: Booking) =>
    booking.source !== 'BLOCK' && ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(booking.status);
  const hoursOf = (items: Booking[]) =>
    items.reduce((sum, { startAt, endAt }) => sum + (+endAt - +startAt) / HOUR_MS, 0);

  const venues = ACTIVE_VENUES.map((venue) => {
    const courtIds = venue.courts.map((court) => court.id);
    const items = bookings.filter(
      (booking) => isInPeriod(booking) && courtIds.includes(booking.courtId),
    );
    const played = items.filter(isPlayed);
    const openHours =
      ((venue.closeMinute - venue.openMinute) / 60) * venue.courts.length * DAYS_BACK;
    const blockedHours = hoursOf(items.filter((booking) => booking.source === 'BLOCK'));

    return {
      venue: venue.name,
      revenue: items.reduce((sum, booking) => sum + revenueOf(booking), 0),
      bookings: played.length,
      occupancy: `${((100 * hoursOf(played)) / (openHours - blockedHours)).toFixed(2)}%`,
    };
  });

  return {
    from: dateOf(today - DAYS_BACK),
    to: dateOf(today - 1),
    venues,
    bookingsByStatus: countBy(bookings.map((booking) => `${booking.source} ${booking.status}`)),
    paymentsByStatus: countBy(payments.map((payment) => payment.status)),
  };
}

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values.sort()) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}
