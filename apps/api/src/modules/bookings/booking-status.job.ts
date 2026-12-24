import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * Writes down what the clock has already decided. Nothing depends on it being on time: reading
 * uses `statusAt`, and booking clears the holds in its way. It keeps the stored data tidy.
 */
@Injectable()
export class BookingStatusJob {
  private readonly logger = new Logger(BookingStatusJob.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * SKIP LOCKED leaves out rows that somebody is changing at this moment, they get their turn a
   * minute later. So the job never waits while it holds locks itself, which means it cannot be
   * part of a deadlock, and two servers running it at once share the rows between them.
   *
   * Two separate statements, so that locks are kept only as long as each of them takes.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async run(): Promise<{ expired: number; completed: number }> {
    const now = new Date();
    const expired = await this.prisma.$executeRaw`
      UPDATE bookings SET status = 'EXPIRED', updated_at = ${now}
      WHERE id IN (
        SELECT id FROM bookings
        WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= ${now}
        FOR NO KEY UPDATE SKIP LOCKED
      )`;
    // Every source: online bookings, walk-ins and blocks
    const completed = await this.prisma.$executeRaw`
      UPDATE bookings SET status = 'COMPLETED', updated_at = ${now}
      WHERE id IN (
        SELECT id FROM bookings
        WHERE status = 'CONFIRMED' AND end_at <= ${now}
        FOR NO KEY UPDATE SKIP LOCKED
      )`;

    if (expired + completed > 0) this.logger.log(`${expired} expired, ${completed} completed`);
    return { expired, completed };
  }
}
