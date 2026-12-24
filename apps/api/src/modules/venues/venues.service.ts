import {
  MAX_NEXT_SLOTS,
  type DistrictListResponse,
  type VenueCard,
  type VenueDetail,
  type VenueListQuery,
  type VenueListResponse,
} from '@courtbook/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { bookableStarts, buildDaySlots, OCCUPYING_STATUSES } from '../availability/slots';
import { instantOf, isBookableDate } from '../availability/vietnam-time';
import { priceRuleSelect, sortCourts } from '../courts/court.mapper';
import { dayTypeOf } from '../pricing/price';
import { toPlainText } from './plain-text';
import { imageQuery } from './venue.mapper';

type Candidate = { id: string; name: string; openMinute: number; closeMinute: number };
type NextSlots = VenueCard['nextSlots'];

/** The public pages: only ACTIVE venues and active courts ever leave this service. */
@Injectable()
export class VenuesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The number of queries does not grow with the number of venues.
   *
   * Searching without Vietnamese marks and "has a free hour" are both checked here in code, so
   * every matching venue is loaded before the page is cut out. That keeps `total` right and is
   * fine for hundreds of venues. Much beyond that, search needs `unaccent` in the database.
   */
  async list(query: VenueListQuery, now = new Date()): Promise<VenueListResponse> {
    const { page, limit, q, district, sport, date } = query;
    const empty = { items: [], page, limit, total: 0 };
    // A past day, or one more than 14 days ahead, has no free hour
    if (date && !isBookableDate(date, now)) return empty;

    const courtFilter: Prisma.CourtWhereInput = { isActive: true, sport };
    let venues: Candidate[] = await this.prisma.venue.findMany({
      where: {
        status: 'ACTIVE',
        // `?district=%20` is trimmed to an empty text, which means no filter
        district: district || undefined,
        courts: sport ? { some: courtFilter } : undefined,
      },
      select: { id: true, name: true, openMinute: true, closeMinute: true },
      // The id breaks ties, so that pages never overlap
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });

    // Plain string search: "%" and "_" have no special meaning here
    if (q) {
      const wanted = toPlainText(q);
      // A text of marks only is left empty, and every name includes the empty text
      if (!wanted) return empty;
      venues = venues.filter((venue) => toPlainText(venue.name).includes(wanted));
    }

    let nextSlots = new Map<string, NextSlots>();
    if (date) {
      nextSlots = await this.findNextSlots(venues, courtFilter, date, now);
      venues = venues.filter((venue) => nextSlots.has(venue.id));
    }

    const ids = venues.slice((page - 1) * limit, page * limit).map((venue) => venue.id);
    if (ids.length === 0) return { ...empty, total: venues.length };
    return {
      items: await this.loadCards(ids, query, nextSlots),
      page,
      limit,
      total: venues.length,
    };
  }

  /** Up to 3 start times per venue. Venues without any are left out of the map. */
  private async findNextSlots(
    venues: Candidate[],
    courtFilter: Prisma.CourtWhereInput,
    date: string,
    now: Date,
  ): Promise<Map<string, NextSlots>> {
    const courts = await this.prisma.court.findMany({
      where: { ...courtFilter, venueId: { in: venues.map((venue) => venue.id) } },
      select: {
        id: true,
        name: true,
        sport: true,
        venueId: true,
        priceRules: { where: { dayType: dayTypeOf(date) }, select: priceRuleSelect },
        bookings: {
          // A booking never crosses midnight, so those of this day all start in it
          where: {
            status: { in: OCCUPYING_STATUSES },
            startAt: { gte: instantOf(date, 0), lt: instantOf(date, 1440) },
          },
          select: { startAt: true, endAt: true, status: true, source: true, holdExpiresAt: true },
        },
      },
    });
    const courtsByVenue = new Map<string, typeof courts>();
    for (const court of sortCourts(courts)) {
      courtsByVenue.set(court.venueId, [...(courtsByVenue.get(court.venueId) ?? []), court]);
    }

    const result = new Map<string, NextSlots>();
    for (const venue of venues) {
      // One entry per start time: the first court that is free then
      const courtByStart = new Map<number, (typeof courts)[number]>();
      for (const court of courtsByVenue.get(venue.id) ?? []) {
        const slots = buildDaySlots({
          date,
          openMinute: venue.openMinute,
          closeMinute: venue.closeMinute,
          rules: court.priceRules,
          bookings: court.bookings,
          now,
        });
        for (const start of bookableStarts(slots)) {
          if (!courtByStart.has(start)) courtByStart.set(start, court);
        }
      }
      if (courtByStart.size === 0) continue;
      result.set(
        venue.id,
        [...courtByStart]
          .sort(([a], [b]) => a - b)
          .slice(0, MAX_NEXT_SLOTS)
          .map(([startMinute, { id, sport }]) => ({ courtId: id, sport, startMinute })),
      );
    }
    return result;
  }

  private async loadCards(
    ids: string[],
    { sport, date }: VenueListQuery,
    nextSlots: Map<string, NextSlots>,
  ): Promise<VenueCard[]> {
    const rows = await this.prisma.venue.findMany({
      // The status again: a venue may have been suspended since the first query
      where: { id: { in: ids }, status: 'ACTIVE' },
      include: {
        images: { ...imageQuery, take: 1 },
        courts: {
          where: { isActive: true },
          select: {
            sport: true,
            priceRules: {
              where: { dayType: date ? dayTypeOf(date) : undefined },
              select: priceRuleSelect,
            },
          },
        },
      },
    });
    const byId = new Map(rows.map((venue) => [venue.id, venue]));

    // Keeps the order of `ids`
    return ids.flatMap((id) => {
      const venue = byId.get(id);
      if (!venue) return [];
      // Only prices a visitor can get: the searched sport, and hours when the venue is open
      const prices = venue.courts
        .filter((court) => !sport || court.sport === sport)
        .flatMap((court) => court.priceRules)
        .filter((rule) => rule.startMinute < venue.closeMinute && rule.endMinute > venue.openMinute)
        .map((rule) => rule.pricePerHour);
      return {
        id,
        slug: venue.slug,
        name: venue.name,
        district: venue.district,
        city: venue.city,
        coverImageUrl: venue.images[0]?.url ?? null,
        sports: [...new Set(venue.courts.map((court) => court.sport))].sort(),
        priceFrom: prices.length > 0 ? Math.min(...prices) : null,
        nextSlots: nextSlots.get(id) ?? [],
      };
    });
  }

  async districts(): Promise<DistrictListResponse> {
    const rows = await this.prisma.venue.findMany({
      where: { status: 'ACTIVE' },
      distinct: ['district'],
      select: { district: true },
    });
    return { items: rows.map((row) => row.district).sort((a, b) => a.localeCompare(b, 'vi')) };
  }

  async detail(slug: string): Promise<VenueDetail> {
    const venue = foundOrThrow(
      await this.prisma.venue.findFirst({
        where: { slug, status: 'ACTIVE' },
        include: {
          images: imageQuery,
          courts: { where: { isActive: true }, select: { id: true, name: true, sport: true } },
        },
      }),
    );
    return {
      ...venue,
      imageUrls: venue.images.map((image) => image.url),
      courts: sortCourts(venue.courts),
    };
  }
}
