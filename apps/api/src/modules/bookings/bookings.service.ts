import {
  BookingSource,
  BookingStatus,
  HOLD_MINUTES,
  MAX_PENDING_BOOKINGS,
  OWNER_CANCEL_REFUND_PERCENT,
  PaymentStatus,
  UserRole,
  type Booking,
  type CancelBookingRequest,
  type CreateBookingRequest,
  type MyBookingsQuery,
  type MyBookingsResponse,
  type QuoteRequest,
  type QuoteResponse,
  type User,
} from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { instantOf } from '../availability/vietnam-time';
import { priceRuleSelect } from '../courts/court.mapper';
import { newBookingCode } from './booking-code';
import { refused } from './booking-errors';
import { cancellationAt, isOnHold, priceBooking, statusAt, tabFilter } from './booking-rules';
import {
  bookingTransaction,
  expireOverdueHolds,
  lockBooking,
  lockCourt,
  lockUser,
} from './booking-transaction';
import { bookingInclude, toBooking } from './booking.mapper';

@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * What a time range costs. It does not say whether the slot is still free: that answer could be
   * wrong a moment later. The grid shows it, and only `create` decides it.
   */
  async quote({ courtId, ...range }: QuoteRequest, now = new Date()): Promise<QuoteResponse> {
    const court = await this.findOpenCourt(this.prisma, courtId);
    const price = priceBooking(court, range, now);
    return {
      ...price,
      courtId,
      startAt: price.startAt.toISOString(),
      endAt: price.endAt.toISOString(),
    };
  }

  /** Holds a slot for 10 minutes (section 6.1 of the spec). */
  create(customer: User, request: CreateBookingRequest): Promise<Booking> {
    return bookingTransaction(this.prisma, (tx) => this.hold(tx, customer, request));
  }

  private async hold(
    tx: Prisma.TransactionClient,
    customer: User,
    { courtId, note, ...range }: CreateBookingRequest,
  ): Promise<Booking> {
    const startAt = instantOf(range.date, range.startMinute);
    const endAt = instantOf(range.date, range.endMinute);
    const overlapping = { courtId, startAt: { lt: endAt }, endAt: { gt: startAt } };

    // In a rush most people come too late. This tells them at once, instead of letting them wait
    // for the locks and then fail. It is only a shortcut: two requests can both find the slot free
    // here, and then the constraint in the database decides. It is part of the transaction because
    // the wait for a connection comes before that, and the slot may be sold during that wait.
    const taken = await tx.booking.findMany({
      where: { ...overlapping, OR: [{ status: BookingStatus.CONFIRMED }, isOnHold(new Date())] },
      select: { userId: true },
    });
    // My own hold may be this same request sent again, see below
    if (taken.some((booking) => booking.userId !== customer.id)) throw refused('SLOT_TAKEN');

    await lockUser(tx, customer.id);
    await lockCourt(tx, courtId);
    // Only now look at the clock and at the data. Waiting for the locks may have taken seconds,
    // and whoever held them may have changed the price, the court or the number of holds. Each
    // query below sees what they saved (READ COMMITTED, the default of PostgreSQL).
    const now = new Date();

    // A double click, or a request that was sent again because the answer got lost
    const holds = await tx.booking.findMany({
      where: { userId: customer.id, ...isOnHold(now) },
      include: bookingInclude,
    });
    const sameHold = holds.find(
      (hold) =>
        hold.courtId === courtId &&
        hold.startAt.getTime() === startAt.getTime() &&
        hold.endAt.getTime() === endAt.getTime(),
    );
    if (sameHold) return toBooking(sameHold, now);

    const court = await this.findOpenCourt(tx, courtId);
    const { totalAmount, depositAmount } = priceBooking(court, range, now);
    if (holds.length >= MAX_PENDING_BOOKINGS) throw refused('PENDING_LIMIT_REACHED');

    await expireOverdueHolds(tx, { courtId, startAt, endAt }, now);
    // Whether the slot is really free is decided here, by the constraint bookings_no_overlap
    const booking = await tx.booking.create({
      data: {
        code: newBookingCode(),
        courtId,
        userId: customer.id,
        createdById: customer.id,
        source: BookingSource.ONLINE,
        status: BookingStatus.PENDING_PAYMENT,
        startAt,
        endAt,
        totalAmount,
        depositAmount,
        holdExpiresAt: new Date(now.getTime() + HOLD_MINUTES * 60_000),
        // Copied, so that the venue sees the name and phone of the day of booking
        customerName: customer.fullName,
        customerPhone: customer.phone,
        note: note || null,
        createdAt: now,
      },
      include: bookingInclude,
    });
    return toBooking(booking, now);
  }

  /** An unknown court, a closed one and one of a hidden venue all look the same from outside. */
  private async findOpenCourt(db: Prisma.TransactionClient, courtId: string) {
    const court = await db.court.findFirst({
      where: { id: courtId, isActive: true, venue: { status: 'ACTIVE' } },
      select: {
        venue: { select: { openMinute: true, closeMinute: true } },
        priceRules: { select: priceRuleSelect },
      },
    });
    if (!court) throw refused('COURT_UNAVAILABLE');
    return court;
  }

  async listMine(
    userId: string,
    { tab, page, limit }: MyBookingsQuery,
    now = new Date(),
  ): Promise<MyBookingsResponse> {
    const where: Prisma.BookingWhereInput = { userId, ...(tab && tabFilter(tab, now)) };
    // The next game first, but for the past the latest first
    const direction = tab === 'UPCOMING' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        include: bookingInclude,
        // The id breaks ties, so that pages never overlap
        orderBy: [{ startAt: direction }, { id: 'asc' }],
        skip: Math.min((page - 1) * limit, Number.MAX_SAFE_INTEGER),
        take: limit,
      }),
      this.prisma.booking.count({ where }),
    ]);
    return { items: rows.map((row) => toBooking(row, now)), page, limit, total };
  }

  async detail(userId: string, id: string, now = new Date()): Promise<Booking> {
    const booking = foundOrThrow(
      await this.prisma.booking.findFirst({ where: { id, userId }, include: bookingInclude }),
    );
    return toBooking(booking, now);
  }

  /**
   * Cancels a booking and decides what the customer gets back (section 4 of the spec). Customers
   * cancel their own bookings, owners every booking and blocked hour at their venues.
   */
  cancel(user: User, id: string, { reason }: CancelBookingRequest): Promise<Booking> {
    const byOwner = user.role === UserRole.OWNER;
    const mine = byOwner ? { court: { venue: { ownerId: user.id } } } : { userId: user.id };

    return bookingTransaction(this.prisma, async (tx) => {
      const { courtId } = foundOrThrow(
        await tx.booking.findFirst({ where: { id, ...mine }, select: { courtId: true } }),
      );
      // The IPN takes the same locks. Whichever comes second sees what the first one did: a
      // payment before the cancellation is refunded here, one after it by the IPN.
      await lockCourt(tx, courtId);
      await lockBooking(tx, id);
      const now = new Date();
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id },
        include: bookingInclude,
      });

      const status = statusAt(booking, now);
      // A double click. The refund was decided the first time and must not change.
      if (status === BookingStatus.CANCELLED) return toBooking(booking, now);
      if (status === BookingStatus.EXPIRED) throw refused('INVALID_STATUS');
      // The customer may be paying at this moment. In 10 minutes it is either paid or gone.
      if (byOwner && status === BookingStatus.PENDING_PAYMENT) throw refused('INVALID_STATUS');
      // The same function has told the customer the amount before the button was pressed
      const cancellation = byOwner
        ? cancellationAt(booking, booking.payments, now, OWNER_CANCEL_REFUND_PERCENT)
        : cancellationAt(booking, booking.payments, now);
      if (!cancellation) throw refused('BOOKING_STARTED');

      // Nothing to give back: the payment stays SUCCESS, because the venue keeps the deposit
      if (cancellation.refundAmount > 0) {
        await tx.payment.updateMany({
          where: { bookingId: id, status: PaymentStatus.SUCCESS },
          data: {
            status: PaymentStatus.REFUND_PENDING,
            refundAmount: cancellation.refundAmount,
          },
        });
      }
      const cancelled = await tx.booking.update({
        where: { id },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: now,
          cancelReason: reason || null,
        },
        include: bookingInclude,
      });
      return toBooking(cancelled, now);
    });
  }
}
