import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { App } from 'supertest/types';
import type { PriceRule, Sport } from '@courtbook/shared';
import { seedDemoData } from '../../prisma/seed/seed';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { bookableStarts, buildDaySlots } from '../../src/modules/availability/slots';
import { dayTypeOf, priceRange } from '../../src/modules/pricing/price';
import { VenuesService } from '../../src/modules/venues/venues.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// Compares the availability code with a second implementation that shares nothing with it:
// PostgreSQL does the time zone, the weekday, the ranges and the prices.

jest.setTimeout(240_000);

type Cell = {
  venue_id: string;
  court_id: string;
  minute: number;
  price: number | null;
  status: string;
  bookable_start: boolean;
};

let container: StartedPostgreSqlContainer;
let app: INestApplication<App>;
let prisma: PrismaService;
let venues: VenuesService;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
  venues = app.get(VenuesService);
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Every cell of every visible court on `date`, seen at the moment `now`. */
const cellsOf = (date: string, now: Date, sport?: Sport) => prisma.$queryRaw<Cell[]>`
  WITH clock AS (
    SELECT ${now}::timestamptz AS now,
           (${now}::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today,
           ${date}::date AS day
  ), cell AS (
    SELECT v.id AS venue_id, c.id AS court_id, m AS minute, v.close_minute,
           (day + make_interval(mins => m)) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS starts,
           (day + make_interval(mins => m + 30)) AT TIME ZONE 'Asia/Ho_Chi_Minh' AS ends,
           (SELECT r.price_per_hour / 2 FROM price_rules r
             WHERE r.court_id = c.id AND int4range(r.start_minute, r.end_minute) @> m
               AND (r.day_type = 'WEEKEND') = (extract(isodow FROM day) > 5)) AS price
    FROM clock CROSS JOIN venues v JOIN courts c ON c.venue_id = v.id
         CROSS JOIN LATERAL generate_series(v.open_minute, v.close_minute - 30, 30) AS m
    WHERE v.status = 'ACTIVE' AND c.is_active
      AND (${sport ?? null}::text IS NULL OR c.sport::text = ${sport ?? null}::text)
  ), taken AS (
    SELECT cell.*, b.source, b.status AS booking_status
    FROM cell CROSS JOIN clock LEFT JOIN bookings b
      ON b.court_id = cell.court_id
     AND tstzrange(b.start_at, b.end_at) && tstzrange(cell.starts, cell.ends)
     AND (b.status IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')
          OR (b.status = 'PENDING_PAYMENT' AND b.hold_expires_at > clock.now))
  ), raw AS (
    SELECT taken.*, CASE
      WHEN day < today OR day - today > 14 OR starts <= now THEN 'UNAVAILABLE'
      WHEN source = 'BLOCK' THEN 'UNAVAILABLE'
      WHEN booking_status = 'PENDING_PAYMENT' THEN 'HELD'
      WHEN booking_status IS NOT NULL THEN 'BOOKED'
      WHEN price IS NULL THEN 'UNAVAILABLE'
      ELSE 'AVAILABLE' END AS state
    FROM clock, taken
  ), near AS (
    SELECT raw.*,
      coalesce(lag(state) OVER w, '') = 'AVAILABLE' AS free_before,
      coalesce(lead(state) OVER w, '') = 'AVAILABLE' AS free_after
    FROM raw WINDOW w AS (PARTITION BY court_id ORDER BY minute)
  )
  SELECT venue_id, court_id, minute, price::int,
    CASE WHEN state = 'AVAILABLE' AND NOT free_before AND NOT free_after
         THEN 'TOO_SHORT' ELSE state END AS status,
    state = 'AVAILABLE' AND free_after AS bookable_start
  FROM near ORDER BY court_id, minute`;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/** The same random numbers on every run, so that a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

async function compare(date: string, now: Date) {
  const where = `date ${date}, now ${now.toISOString()}`;
  const cells = await cellsOf(date, now);
  const courts = await prisma.court.findMany({
    where: { isActive: true, venue: { status: 'ACTIVE' } },
    include: { venue: true, priceRules: true, bookings: true },
  });

  for (const court of courts) {
    const expected = cells.filter((cell) => cell.court_id === court.id);
    const slots = buildDaySlots({
      date,
      openMinute: court.venue.openMinute,
      closeMinute: court.venue.closeMinute,
      rules: court.priceRules as PriceRule[],
      bookings: court.bookings,
      now,
    });
    expect({ where, slots }).toEqual({
      where,
      slots: expected.map(({ minute, status, price }) => ({ startMinute: minute, status, price })),
    });
    expect(bookableStarts(slots)).toEqual(
      expected.filter((cell) => cell.bookable_start).map((cell) => cell.minute),
    );
    // Every range of 1 to 4 hours costs the sum of its cells
    for (let from = 0; from < expected.length; from++) {
      for (let length = 2; length <= 8 && from + length <= expected.length; length++) {
        const range = expected.slice(from, from + length);
        const start = range[0]!.minute;
        const prices = range.map((cell) => cell.price);
        const total = prices.includes(null)
          ? undefined
          : prices.reduce<number>((sum, price) => sum + price!, 0);
        const quote = priceRange(
          court.priceRules as PriceRule[],
          dayTypeOf(date),
          start,
          start + length * 30,
        );
        if (quote?.totalAmount !== total) {
          throw new Error(`${where}: ${court.name} ${start}+${length} is not ${total}`);
        }
      }
    }
  }

  for (const sport of [undefined, 'BADMINTON', 'PICKLEBALL'] as const) {
    const starts = (sport ? await cellsOf(date, now, sport) : cells).filter(
      (cell) => cell.bookable_start,
    );
    const expected = new Map<string, number[]>();
    for (const { venue_id, minute } of starts) {
      expected.set(venue_id, [...new Set([...(expected.get(venue_id) ?? []), minute])]);
    }

    const found = await venues.list({ page: 1, limit: 50, date, sport }, now);
    expect({ where, sport, total: found.total }).toEqual({ where, sport, total: expected.size });
    for (const card of found.items) {
      expect(card.nextSlots.map((slot) => slot.startMinute)).toEqual(
        expected
          .get(card.id)!
          .sort((a, b) => a - b)
          .slice(0, 3),
      );
      // The court on the card is one that is really free then
      for (const { courtId, startMinute } of card.nextSlots) {
        expect(
          starts.some((cell) => cell.court_id === courtId && cell.minute === startMinute),
        ).toBe(true);
      }
    }

    const pages = [];
    for (let page = 1; page <= Math.ceil(expected.size / 2) + 1; page++) {
      const part = await venues.list({ page, limit: 2, date, sport }, now);
      expect(part.total).toBe(expected.size);
      pages.push(...part.items);
    }
    expect(pages).toEqual(found.items);
  }
}

// Thursday and Saturday, so that the 15 days cover weekdays and two weekends from both sides
const MOMENTS = [
  '2026-12-24T06:59:59+07:00', // 23:59 UTC on the day before
  '2026-12-24T07:00:00+07:00', // midnight UTC
  '2026-12-26T22:30:00+07:00',
  '2026-12-26T23:59:59+07:00',
];

it.each(MOMENTS)('agrees with PostgreSQL on the demo data at %s', async (time) => {
  const now = new Date(time);
  await seedDemoData(prisma, { now, adminPassword: 'qa-admin-password' });

  for (const offset of [-1, 0, 1, 2, 14, 15]) {
    await compare(addDays(time.slice(0, 10), offset), now);
  }
});

it('agrees with PostgreSQL on random prices, bookings, holds, blocks and closed courts', async () => {
  const random = randomFrom(20261224);
  const today = '2026-12-25'; // Friday, so tomorrow has the other day type
  const now = new Date(`${today}T09:30:00+07:00`);
  await seedDemoData(prisma, { now, adminPassword: 'qa-admin-password' });
  const customer = await prisma.user.findFirstOrThrow({ where: { role: 'CUSTOMER' } });
  const courts = await prisma.court.findMany();
  let created = 0;

  for (let round = 0; round < 4; round++) {
    await prisma.$executeRaw`TRUNCATE bookings, payments, payment_events, price_rules`;
    for (const court of courts) {
      await prisma.court.update({ where: { id: court.id }, data: { isActive: random(6) > 0 } });
      for (const dayType of ['WEEKDAY', 'WEEKEND'] as const) {
        // Walks through the day, leaving some hours without a price
        for (let minute = random(16) * 30; minute < 1440;) {
          const endMinute = Math.min(1440, minute + (1 + random(12)) * 30);
          const pricePerHour = 2 * (1 + random(200_000));
          await prisma.priceRule.create({
            data: { courtId: court.id, dayType, startMinute: minute, endMinute, pricePerHour },
          });
          minute = endMinute + (random(3) === 0 ? 30 * (1 + random(3)) : 0);
        }
      }
      for (const date of [today, addDays(today, 1)]) {
        for (let tries = 0; tries < 14; tries++) {
          const start = random(47) * 30;
          const end = Math.min(1440, start + (1 + random(6)) * 30);
          const source = (['ONLINE', 'WALK_IN', 'BLOCK'] as const)[random(3)]!;
          const status =
            source === 'ONLINE'
              ? (
                  [
                    'PENDING_PAYMENT',
                    'PENDING_PAYMENT',
                    'CONFIRMED',
                    'COMPLETED',
                    'CANCELLED',
                    'EXPIRED',
                    'NO_SHOW',
                  ] as const
                )[random(7)]!
              : 'CONFIRMED';
          const at = (minute: number) =>
            new Date(Date.parse(`${date}T00:00:00+07:00`) + minute * 60_000);
          try {
            await prisma.booking.create({
              data: {
                code: `QA-${++created}`,
                courtId: court.id,
                createdById: customer.id,
                userId: source === 'ONLINE' ? customer.id : null,
                source,
                status,
                startAt: at(start),
                endAt: at(end),
                totalAmount: source === 'BLOCK' ? 0 : 200_000,
                depositAmount: source === 'ONLINE' ? 60_000 : 0,
                // Just expired, expiring this very moment, or still held
                holdExpiresAt:
                  status === 'PENDING_PAYMENT'
                    ? new Date(now.getTime() + [-1, 0, 1][random(3)]!)
                    : null,
              },
            });
          } catch (error) {
            if (!/23P01|exclusion|bookings_no_overlap/.test(String(error))) throw error;
          }
        }
      }
    }
    for (const time of [now, new Date(now.getTime() - 1), new Date(now.getTime() + 1)]) {
      await compare(today, time);
      await compare(addDays(today, 1), time);
    }
  }
  expect(created).toBeGreaterThan(200);
});
