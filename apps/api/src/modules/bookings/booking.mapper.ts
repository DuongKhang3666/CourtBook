import type { Booking, OwnerBooking, QuoteResponse } from '@courtbook/shared';
import type { Booking as BookingTableRow, Prisma } from '../../generated/prisma/client';
import { cancellationAt, type priceBooking, statusAt } from './booking-rules';

export const bookingInclude = {
  court: {
    select: {
      id: true,
      name: true,
      sport: true,
      venue: {
        select: {
          id: true,
          slug: true,
          name: true,
          address: true,
          district: true,
          city: true,
          phone: true,
        },
      },
    },
  },
  payments: { orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] },
} satisfies Prisma.BookingInclude;

type BookingRow = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

/** Tells the customer which side cancelled without giving away who it was. */
function cancelledBy({ cancelledById, userId }: BookingRow): Booking['cancelledBy'] {
  if (cancelledById === null) return null;
  // Only the customer and the owner of the venue may cancel
  return cancelledById === userId ? 'CUSTOMER' : 'OWNER';
}

const toText = (date: Date | null) => date?.toISOString() ?? null;

/** The customer's view of a booking at `now`. The controller drops every field not in the schema. */
export function toBooking(row: BookingRow, now: Date): Booking {
  const { venue, ...court } = row.court;
  return {
    ...row,
    status: statusAt(row, now),
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    holdExpiresAt: toText(row.holdExpiresAt),
    cancelledAt: toText(row.cancelledAt),
    cancelledBy: cancelledBy(row),
    createdAt: row.createdAt.toISOString(),
    payAtVenueAmount: row.totalAmount - row.depositAmount,
    venue,
    court,
    payments: row.payments.map((payment) => ({
      ...payment,
      createdAt: payment.createdAt.toISOString(),
      paidAt: toText(payment.paidAt),
      refundedAt: toText(payment.refundedAt),
    })),
    cancellation: cancellationAt(row, row.payments, now),
    serverTime: now.toISOString(),
  };
}

/** The owner's view, with the name and phone of the customer. Never use it in a public route. */
export function toOwnerBooking(row: BookingTableRow, now: Date): OwnerBooking {
  return {
    ...row,
    status: statusAt(row, now),
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    holdExpiresAt: toText(row.holdExpiresAt),
    payAtVenueAmount: row.totalAmount - row.depositAmount,
  };
}

export const toQuote = (
  courtId: string,
  price: ReturnType<typeof priceBooking>,
): QuoteResponse => ({
  ...price,
  courtId,
  startAt: price.startAt.toISOString(),
  endAt: price.endAt.toISOString(),
});
