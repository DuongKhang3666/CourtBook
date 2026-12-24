import type { AvailabilityResponse } from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { foundOrThrow } from '../auth/ownership';
import { priceRuleSelect, sortCourts } from '../courts/court.mapper';
import { dayTypeOf } from '../pricing/price';
import { buildDaySlots, OCCUPYING_STATUSES } from './slots';
import { instantOf } from './vietnam-time';

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The public grid. Prisma loads all courts, all prices and all bookings with one query each, so
   * the number of queries does not grow with the number of courts.
   *
   * A past day, or one more than 14 days ahead, is not an error: every cell is UNAVAILABLE. The
   * venue list treats such a day the same way, as a day without a free hour.
   */
  async day(venueId: string, date: string, now = new Date()): Promise<AvailabilityResponse> {
    const venue = foundOrThrow(
      await this.prisma.venue.findFirst({
        where: { id: venueId, status: 'ACTIVE' },
        select: {
          id: true,
          openMinute: true,
          closeMinute: true,
          courts: {
            where: { isActive: true },
            select: {
              id: true,
              name: true,
              sport: true,
              priceRules: { where: { dayType: dayTypeOf(date) }, select: priceRuleSelect },
              bookings: {
                // A booking never crosses midnight, so those of this day all start in it
                where: {
                  status: { in: OCCUPYING_STATUSES },
                  startAt: { gte: instantOf(date, 0), lt: instantOf(date, 1440) },
                },
                // Only what the cells need. Who booked is not even loaded.
                select: {
                  startAt: true,
                  endAt: true,
                  status: true,
                  source: true,
                  holdExpiresAt: true,
                },
              },
            },
          },
        },
      }),
    );
    const { openMinute, closeMinute } = venue;

    return {
      venueId: venue.id,
      date,
      openMinute,
      closeMinute,
      courts: sortCourts(venue.courts).map(({ priceRules: rules, bookings, ...court }) => ({
        ...court,
        slots: buildDaySlots({ date, openMinute, closeMinute, rules, bookings, now }),
      })),
      serverTime: now.toISOString(),
    };
  }
}
