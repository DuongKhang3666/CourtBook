import { BookingStatus } from '@courtbook/shared';
import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  DEADLOCK_DETECTED,
  EXCLUSION_VIOLATION,
  postgresCodeOf,
  refused,
  tooBusy,
  UNIQUE_VIOLATION,
} from './booking-errors';
import { isOverdue } from './booking-rules';

const logger = new Logger('BookingTransaction');

const MAX_RETRIES = 3;

/**
 * Customers who want the same court wait for each other, so the defaults of Prisma (2 and 5
 * seconds) are too short for a rush.
 * - maxWait: for a free database connection. The connection pool gives up after 5 seconds
 *   (prisma.service.ts). A little less than that, so that running out of time always ends in the
 *   same error.
 * - timeout: for the transaction itself, most of which is waiting for the locks.
 */
const LIMITS = { maxWait: 4_500, timeout: 10_000 };

/**
 * Runs `work` in one transaction and turns the errors of PostgreSQL into answers for the customer.
 * `work` may run several times, so it must not do anything outside the database.
 */
export async function bookingTransaction<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let retries = 0; ; retries++) {
    try {
      return await prisma.$transaction(work, LIMITS);
    } catch (error) {
      const code = postgresCodeOf(error);
      // The constraint bookings_no_overlap: somebody else has this court at that time
      if (code === EXCLUSION_VIOLATION) throw refused('SLOT_TAKEN');

      // PostgreSQL ended the transaction to resolve a deadlock, or two bookings drew the same
      // code. Nothing was saved, so all of it can simply run again.
      const canRetry = code === DEADLOCK_DETECTED || code === UNIQUE_VIOLATION;
      if (canRetry && retries < MAX_RETRIES) continue;

      // P2028: no free connection, or not finished, within LIMITS
      const isTimeout =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028';
      if (!canRetry && !isTimeout) throw error;
      logger.error(error);
      throw tooBusy();
    }
  }
}

// Row locks, held until the transaction ends. Every flow takes them in the same order: users,
// courts, payments, bookings, and leaves out what it does not need. If one flow locked a court
// first and another a booking first, each could wait for the other forever (a deadlock).
//
// NO KEY UPDATE is enough to make these flows wait for each other, and unlike FOR UPDATE it does
// not block inserts that only refer to the row through a foreign key.

/** Makes the bookings of one customer run one after another, so that they can be counted. */
export const lockUser = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;

/** Makes bookings and price changes of one court run one after another. */
export const lockCourt = (tx: Prisma.TransactionClient, courtId: string) =>
  tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;

/** Makes two calls of VNPay about the same payment run one after another. */
export const lockPayment = (tx: Prisma.TransactionClient, paymentId: string) =>
  tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;

/** Keeps the status of a booking as it is until this transaction ends. */
export const lockBooking = (tx: Prisma.TransactionClient, bookingId: string) =>
  tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR NO KEY UPDATE`;

/**
 * The database counts an unpaid hold as taken until its status changes. The job that does that
 * may be late, so a flow that needs the slot clears it here first. Lock the court before this.
 */
export const expireOverdueHolds = (
  tx: Prisma.TransactionClient,
  { courtId, startAt, endAt }: { courtId: string; startAt: Date; endAt: Date },
  now: Date,
) =>
  tx.booking.updateMany({
    where: { courtId, startAt: { lt: endAt }, endAt: { gt: startAt }, ...isOverdue(now) },
    data: { status: BookingStatus.EXPIRED },
  });
