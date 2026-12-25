import type { ReportSummaryQuery, ReportSummaryResponse } from '@courtbook/shared';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { tooBusy } from '../bookings/booking-errors';
import { datesOf, type Period, previousPeriodOf } from './report-period';
import {
  dailyTotalsSql,
  hourlyOccupancySql,
  type DailyTotals,
  type HourlyOccupancy,
  type ReportScope,
} from './report-queries';

/** Null instead of dividing by zero: there was no time that could be booked. */
const rateOf = (booked: number, capacity: number) => (capacity > 0 ? booked / capacity : null);

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async summary(
    ownerId: string,
    { venueId, from, to }: ReportSummaryQuery,
  ): Promise<ReportSummaryResponse> {
    if (venueId) {
      foundOrThrow(
        await this.prisma.venue.findFirst({
          where: { id: venueId, ownerId },
          select: { id: true },
        }),
      );
    }
    const scope: ReportScope = { ownerId, venueId };
    const current = { from, to };
    const previous = previousPeriodOf(current);

    const [days, hours, previousHours] = await this.readFigures(scope, current, previous);
    const byDate = new Map(days.map((day) => [day.date, day]));

    return {
      ...figuresOf(current, byDate, hours),
      previousPeriod: figuresOf(previous, byDate, previousHours),
      revenueByDay: datesOf(current).map((date) => ({
        date,
        revenue: byDate.get(date)?.revenue ?? 0,
      })),
      occupancyByHour: hours.map(({ hour, booked, capacity }) => ({
        hour,
        occupancyRate: rateOf(booked, capacity),
      })),
    };
  }

  /** One snapshot for all three, so that a booking made meanwhile is in all figures or in none. */
  private async readFigures(scope: ReportScope, current: Period, previous: Period) {
    try {
      return await this.prisma.$transaction(
        [
          this.prisma.$queryRaw<DailyTotals[]>(dailyTotalsSql(scope, previous.from, current.to)),
          this.prisma.$queryRaw<HourlyOccupancy[]>(
            hourlyOccupancySql(scope, current.from, current.to),
          ),
          this.prisma.$queryRaw<HourlyOccupancy[]>(
            hourlyOccupancySql(scope, previous.from, previous.to),
          ),
        ],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    } catch (error) {
      // P2028: no free connection, or not finished within the 5 seconds of a transaction. The
      // server is busy, nothing is broken: answer 503, as bookings do.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
        this.logger.error(error);
        throw tooBusy();
      }
      throw error;
    }
  }
}

/** The three figures of one period. */
function figuresOf(period: Period, days: Map<string, DailyTotals>, hours: HourlyOccupancy[]) {
  let revenue = 0;
  let bookingCount = 0;
  for (const date of datesOf(period)) {
    revenue += days.get(date)?.revenue ?? 0;
    bookingCount += days.get(date)?.bookingCount ?? 0;
  }
  let booked = 0;
  let capacity = 0;
  for (const hour of hours) {
    booked += hour.booked;
    capacity += hour.capacity;
  }
  return { ...period, revenue, bookingCount, occupancyRate: rateOf(booked, capacity) };
}
