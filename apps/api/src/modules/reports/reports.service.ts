import type { ReportSummaryQuery, ReportSummaryResponse } from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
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

    // One snapshot for all three, so that a booking made meanwhile is in all figures or in none
    const [days, hours, previousHours] = await this.prisma.$transaction(
      [
        this.prisma.$queryRaw<DailyTotals[]>(dailyTotalsSql(scope, previous.from, to)),
        this.prisma.$queryRaw<HourlyOccupancy[]>(hourlyOccupancySql(scope, from, to)),
        this.prisma.$queryRaw<HourlyOccupancy[]>(
          hourlyOccupancySql(scope, previous.from, previous.to),
        ),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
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
