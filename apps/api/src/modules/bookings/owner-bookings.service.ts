import {
  BookingSource,
  BookingStatus,
  type CalendarQuery,
  type CalendarResponse,
  type CreateBlockRequest,
  type CreateWalkInRequest,
  type OwnerBooking,
  type QuoteResponse,
  type WalkInQuoteRequest,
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
import { toOwnerBooking, toQuote } from './booking.mapper';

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

  /** What a walk-in costs. Like `BookingsService.quote`, but for games that have started too. */
  async quoteWalkIn(
    ownerId: string,
    courtId: string,
    range: WalkInQuoteRequest,
    now = new Date(),
  ): Promise<QuoteResponse> {
    const court = await this.findMyCourt(this.prisma, ownerId, courtId);
    return toQuote(courtId, priceBooking(court, range, BookingSource.WALK_IN, now));
  }

  /** A customer at the counter or on the phone, who pays everything at the venue. */
  createWalkIn(
    ownerId: string,
    courtId: string,
    { customerName, customerPhone, note, ...range }: CreateWalkInRequest,
  ): Promise<OwnerBooking> {
    return this.take(ownerId, courtId, (court, now) => {
      const source = BookingSource.WALK_IN;
      const { startAt, endAt, totalAmount } = priceBooking(court, range, source, now);
      return { source, startAt, endAt, totalAmount, customerName, customerPhone, note };
    });
  }

  /** Hours that nobody can book, for example because of repairs. */
  createBlock(
    ownerId: string,
    courtId: string,
    { note, ...range }: CreateBlockRequest,
  ): Promise<OwnerBooking> {
    return this.take(ownerId, courtId, (court, now) => {
      const source = BookingSource.BLOCK;
      return { source, ...checkTime(court.venue, range, source, now), totalAmount: 0, note };
    });
  }

  private async findMyCourt(db: Prisma.TransactionClient, ownerId: string, courtId: string) {
    const court = foundOrThrow(
      await db.court.findFirst({
        where: { id: courtId, venue: { ownerId } },
        select: courtSelect,
      }),
    );
    if (!court.isActive || court.venue.status !== 'ACTIVE') throw refused('COURT_UNAVAILABLE');
    return court;
  }

  /** Takes hours of my court at once, without a hold. The steps are those of section 6.1. */
  private take(
    ownerId: string,
    courtId: string,
    detailsOf: (court: CourtRow, now: Date) => Details,
  ): Promise<OwnerBooking> {
    return bookingTransaction(this.prisma, async (tx) => {
      // Before the lock, so that nobody can hold up the court of somebody else
      await this.findMyCourt(tx, ownerId, courtId);
      await lockCourt(tx, courtId);
      // Again after it: whoever had the lock may have changed the prices or taken minutes
      const now = new Date();
      const court = await this.findMyCourt(tx, ownerId, courtId);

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
