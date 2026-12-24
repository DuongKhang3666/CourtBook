import {
  BookingSource,
  BookingStatus,
  HOLD_MINUTES,
  MAX_PENDING_BOOKINGS,
  type Booking,
  type CreateBookingRequest,
  type MyBookingsQuery,
  type MyBookingsResponse,
  type QuoteRequest,
  type QuoteResponse,
  type User,
} from '@courtbook/shared';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { instantOf } from '../availability/vietnam-time';
import { priceRuleSelect } from '../courts/court.mapper';
import { newBookingCode } from './booking-code';
import {
  DEADLOCK_DETECTED,
  EXCLUSION_VIOLATION,
  postgresCodeOf,
  refused,
  tooBusy,
  UNIQUE_VIOLATION,
} from './booking-errors';
import { isOnHold, isOverdue, priceBooking, tabFilter } from './booking-rules';
import { bookingInclude, toBooking } from './booking.mapper';
import { lockCourt, lockUser } from './locks';

const MAX_RETRIES = 3;

/**
 * Customers who want the same court wait for each other, so the defaults of Prisma (2 and 5
 * seconds) are too short for a rush.
 * - maxWait: for a free database connection. The connection pool gives up after 5 seconds
 *   (prisma.service.ts). A little less than that, so that running out of time always ends in the
 *   same error.
 * - timeout: for the transaction itself, most of which is waiting for the locks.
 */
const TRANSACTION_LIMITS = { maxWait: 4_500, timeout: 10_000 };

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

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
  async create(customer: User, request: CreateBookingRequest): Promise<Booking> {
    for (let retries = 0; ; retries++) {
      try {
        return await this.prisma.$transaction(
          (tx) => this.hold(tx, customer, request),
          TRANSACTION_LIMITS,
        );
      } catch (error) {
        const code = postgresCodeOf(error);
        // The constraint bookings_no_overlap: somebody else has this court at that time
        if (code === EXCLUSION_VIOLATION) throw refused('SLOT_TAKEN');

        // PostgreSQL ended the transaction to resolve a deadlock, or two bookings drew the same
        // code. Nothing was saved, so all of it can simply run again.
        const canRetry = code === DEADLOCK_DETECTED || code === UNIQUE_VIOLATION;
        if (canRetry && retries < MAX_RETRIES) continue;

        // P2028: no free connection, or no lock, within TRANSACTION_LIMITS
        const isTimeout =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028';
        if (!canRetry && !isTimeout) throw error;
        this.logger.error(error);
        throw tooBusy();
      }
    }
  }

  private async hold(
    tx: Prisma.TransactionClient,
    customer: User,
    { courtId, note, ...range }: CreateBookingRequest,
  ): Promise<Booking> {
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
    const startAt = instantOf(range.date, range.startMinute);
    const endAt = instantOf(range.date, range.endMinute);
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

    // The database counts an unpaid hold as taken until its status changes. The job that does
    // that may be late, so the holds in our way are cleared here.
    await tx.booking.updateMany({
      where: { courtId, startAt: { lt: endAt }, endAt: { gt: startAt }, ...isOverdue(now) },
      data: { status: BookingStatus.EXPIRED },
    });

    // No check whether the slot is free: the constraint in the database decides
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
}
