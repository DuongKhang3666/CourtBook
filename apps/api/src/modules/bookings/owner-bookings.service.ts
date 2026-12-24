import {
  BookingSource,
  BookingStatus,
  type CalendarQuery,
  type CalendarResponse,
  type CreateBlockRequest,
  type CreateWalkInRequest,
  type OwnerBooking,
} from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { OCCUPYING_STATUSES } from '../availability/slots';
import { instantOf } from '../availability/vietnam-time';
import { priceRuleSelect, sortCourts } from '../courts/court.mapper';
import { newBookingCode } from './booking-code';
import { refused } from './booking-errors';
import { canMarkNoShow, checkTime, isOverdue, priceBooking } from './booking-rules';
import {
  bookingTransaction,
  expireOverdueHolds,
  lockBooking,
  lockCourt,
} from './booking-transaction';
import { toOwnerBooking } from './booking.mapper';

const courtSelect = {
  isActive: true,
  venue: { select: { status: true, openMinute: true, closeMinute: true } },
  priceRules: { select: priceRuleSelect },
} satisfies Prisma.CourtSelect;

type CourtRow = Prisma.CourtGetPayload<{ select: typeof courtSelect }>;

/** What differs between a walk-in and a blocked hour. */
type Details = Pick<
  Prisma.BookingUncheckedCreateInput,
  'source' | 'startAt' | 'endAt' | 'totalAmount' | 'customerName' | 'customerPhone' | 'note'
> & { startAt: Date; endAt: Date };

/** What owners do with the hours of their courts. Cancelling is in BookingsService. */
@Injectable()
export class OwnerBookingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Everything that takes a court on these days, with the names of the customers. */
  async calendar(
    ownerId: string,
    venueId: string,
    { from, to }: CalendarQuery,
    now = new Date(),
  ): Promise<CalendarResponse> {
    const venue = foundOrThrow(
      await this.prisma.venue.findFirst({
        where: { id: venueId, ownerId },
        select: {
          openMinute: true,
          closeMinute: true,
          courts: {
            select: {
              id: true,
              name: true,
              sport: true,
              isActive: true,
              bookings: {
                where: {
                  status: { in: OCCUPYING_STATUSES },
                  // The job may not have marked these as EXPIRED yet
                  NOT: isOverdue(now),
                  // Bookings and blocks never cross midnight, so those of a day start in it
                  startAt: { gte: instantOf(from, 0), lt: instantOf(to, 1440) },
                },
              },
            },
          },
        },
      }),
    );
    // A court that was switched off still has the bookings it had before
    const courts = venue.courts.filter((court) => court.isActive || court.bookings.length > 0);
    return {
      venueId,
      from,
      to,
      openMinute: venue.openMinute,
      closeMinute: venue.closeMinute,
      courts: sortCourts(courts),
      bookings: courts
        .flatMap((court) => court.bookings)
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
        .map((booking) => toOwnerBooking(booking, now)),
    };
  }

  /** A customer at the counter or on the phone, who pays everything at the venue. */
  createWalkIn(
    ownerId: string,
    courtId: string,
    { customerName, customerPhone, note, ...range }: CreateWalkInRequest,
  ): Promise<OwnerBooking> {
    return this.take(ownerId, courtId, (court, now) => {
      const { startAt, endAt, totalAmount } = priceBooking(court, range, now);
      const source = BookingSource.WALK_IN;
      return { source, startAt, endAt, totalAmount, customerName, customerPhone, note };
    });
  }

  /** Hours that nobody can book, for example because of repairs. */
  createBlock(
    ownerId: string,
    courtId: string,
    { note, ...range }: CreateBlockRequest,
  ): Promise<OwnerBooking> {
    return this.take(ownerId, courtId, (court, now) => ({
      source: BookingSource.BLOCK,
      ...checkTime(court.venue, range, now),
      totalAmount: 0,
      note,
    }));
  }

  /** Takes hours of my court at once, without a hold. The steps are those of section 6.1. */
  private take(
    ownerId: string,
    courtId: string,
    detailsOf: (court: CourtRow, now: Date) => Details,
  ): Promise<OwnerBooking> {
    return bookingTransaction(this.prisma, async (tx) => {
      foundOrThrow(
        await tx.court.findFirst({
          where: { id: courtId, venue: { ownerId } },
          select: { id: true },
        }),
      );
      await lockCourt(tx, courtId);
      // Read after the lock: whoever had it may have changed the prices or taken minutes
      const now = new Date();
      const court = await tx.court.findUniqueOrThrow({
        where: { id: courtId },
        select: courtSelect,
      });
      if (!court.isActive || court.venue.status !== 'ACTIVE') throw refused('COURT_UNAVAILABLE');

      const details = detailsOf(court, now);
      await expireOverdueHolds(tx, { courtId, ...details }, now);
      // Whether the hours are really free is decided here, by the constraint bookings_no_overlap
      const booking = await tx.booking.create({
        data: {
          ...details,
          note: details.note || null,
          code: newBookingCode(),
          courtId,
          createdById: ownerId,
          status: BookingStatus.CONFIRMED,
          createdAt: now,
        },
      });
      return toOwnerBooking(booking, now);
    });
  }

  /** The customer did not come. Payments stay as they are: the venue keeps the deposit. */
  markNoShow(ownerId: string, id: string): Promise<OwnerBooking> {
    return bookingTransaction(this.prisma, async (tx) => {
      const { courtId } = foundOrThrow(
        await tx.booking.findFirst({
          where: { id, court: { venue: { ownerId } } },
          select: { courtId: true },
        }),
      );
      await lockCourt(tx, courtId);
      await lockBooking(tx, id);
      const now = new Date();
      const booking = await tx.booking.findUniqueOrThrow({ where: { id } });

      // A double click
      if (booking.status === BookingStatus.NO_SHOW) return toOwnerBooking(booking, now);
      if (!canMarkNoShow(booking, now)) throw refused('INVALID_STATUS');
      const marked = await tx.booking.update({
        where: { id },
        data: { status: BookingStatus.NO_SHOW },
      });
      return toOwnerBooking(marked, now);
    });
  }
}
