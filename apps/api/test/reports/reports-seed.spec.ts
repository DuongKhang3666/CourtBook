import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { ReportSummaryResponse } from '@courtbook/shared';
import { OWNERS } from '../../prisma/seed/demo-data';
import { seedDemoData } from '../../prisma/seed/seed';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { ReportsService } from '../../src/modules/reports/reports.service';
import type { TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// Computes the report a second time, with loops over the raw rows, and compares on the demo data.

jest.setTimeout(120_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;

const NOW = new Date('2027-03-15T10:00:00+07:00');

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
  await seedDemoData(prisma, { now: NOW, adminPassword: 'reports-admin-password' });

  // What the demo data does not have: a court switched off, and hours narrowed after bookings
  const [first, second] = await prisma.venue.findMany({
    where: { ownerId: OWNERS[0].id, status: 'ACTIVE' },
    include: { courts: { orderBy: { id: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  await prisma.court.update({ where: { id: first!.courts[0]!.id }, data: { isActive: false } });
  await prisma.venue.update({
    where: { id: second!.id },
    data: { openMinute: second!.openMinute + 150, closeMinute: second!.closeMinute - 90 },
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
}, 60_000);

/** The wall clock in Vietnam, from the time zone data of Node instead of PostgreSQL. */
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const local = (instant: Date) => {
  const [date, time] = clock.format(instant).split(' ') as [string, string];
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return { date, minute: hour * 60 + minute };
};
const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

async function expectedFigures(
  ownerId: string,
  venueId: string | undefined,
  from: string,
  to: string,
) {
  const venues = await prisma.venue.findMany({
    where: { ownerId, id: venueId },
    include: { courts: { include: { bookings: { include: { payments: true } } } } },
  });
  const revenueOfDay = new Map<string, number>();
  for (let date = from; date <= to; date = addDays(date, 1)) revenueOfDay.set(date, 0);
  let bookingCount = 0;
  const hours = new Map<number, { booked: number; capacity: number }>();
  const hourOf = (minute: number) => {
    const hour = Math.floor(minute / 60);
    const found = hours.get(hour) ?? { booked: 0, capacity: 0 };
    hours.set(hour, found);
    return found;
  };

  for (const venue of venues) {
    for (const court of venue.courts) {
      const taken = new Map<string, 'BLOCK' | 'BOOKED'>();
      for (const booking of court.bookings) {
        const { date, minute } = local(booking.startAt);
        if (!revenueOfDay.has(date)) continue;
        const { status, source } = booking;
        const made = ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(status);

        let money = 0;
        if (status === 'CONFIRMED' || status === 'COMPLETED') money = booking.totalAmount;
        if (status === 'NO_SHOW' || status === 'CANCELLED') {
          for (const payment of booking.payments) {
            if (payment.paidAt) money += payment.amount - payment.refundAmount;
          }
        }
        revenueOfDay.set(date, revenueOfDay.get(date)! + money);
        if (made && source !== 'BLOCK') bookingCount++;

        if (!made) continue;
        const length = (booking.endAt.getTime() - booking.startAt.getTime()) / 60_000;
        for (let at = minute; at < minute + length; at += 30) {
          taken.set(`${date} ${at}`, source === 'BLOCK' ? 'BLOCK' : 'BOOKED');
        }
      }

      const inService =
        (court.isActive && venue.status === 'ACTIVE') || [...taken.values()].includes('BOOKED');
      for (const date of revenueOfDay.keys()) {
        for (let minute = 0; minute < 1440; minute += 30) {
          const what = taken.get(`${date} ${minute}`);
          const isOpen =
            inService &&
            date >= local(court.createdAt).date &&
            minute >= venue.openMinute &&
            minute < venue.closeMinute;
          if (what === 'BOOKED') {
            hourOf(minute).booked++;
            hourOf(minute).capacity++;
          } else if (isOpen) {
            const hour = hourOf(minute);
            if (what !== 'BLOCK') hour.capacity++;
          }
        }
      }
    }
  }

  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const rate = (booked: number, capacity: number) => (capacity > 0 ? booked / capacity : null);
  return {
    figures: {
      from,
      to,
      revenue: sum([...revenueOfDay.values()]),
      bookingCount,
      occupancyRate: rate(
        sum([...hours.values()].map((hour) => hour.booked)),
        sum([...hours.values()].map((hour) => hour.capacity)),
      ),
    },
    revenueByDay: [...revenueOfDay].map(([date, revenue]) => ({ date, revenue })),
    occupancyByHour: [...hours]
      .sort(([a], [b]) => a - b)
      .map(([hour, { booked, capacity }]) => ({ hour, occupancyRate: rate(booked, capacity) })),
  };
}

it('has demo data with every case the formulas care about', async () => {
  const statuses = await prisma.booking.groupBy({ by: ['status'] });
  expect(statuses.map((row) => row.status)).toEqual(
    expect.arrayContaining(['CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'EXPIRED']),
  );
  const kept = await prisma.payment.count({
    where: { paidAt: { not: null }, booking: { status: 'CANCELLED' }, refundAmount: { gt: 0 } },
  });
  expect(kept).toBeGreaterThan(0);
});

it.each([
  ['the last 30 days', -30, -1],
  ['one day', -3, -3],
  ['this week and the next', -3, 7],
  ['a whole year around today', -200, 165],
])('agrees with a second calculation over %s', async (_case, first, last) => {
  const today = local(NOW).date;
  const from = addDays(today, first);
  const to = addDays(today, last);
  const days = last - first + 1;
  const service = app.get(ReportsService);

  for (const owner of OWNERS) {
    const own = await prisma.venue.findMany({ where: { ownerId: owner.id } });
    for (const venueId of [undefined, ...own.map((venue) => venue.id)]) {
      const body: ReportSummaryResponse = await service.summary(owner.id, { venueId, from, to });
      const current = await expectedFigures(owner.id, venueId, from, to);
      const previous = await expectedFigures(
        owner.id,
        venueId,
        addDays(from, -days),
        addDays(from, -1),
      );

      expect({ venueId, body }).toEqual({
        venueId,
        body: {
          ...current.figures,
          previousPeriod: previous.figures,
          revenueByDay: current.revenueByDay,
          occupancyByHour: current.occupancyByHour,
        },
      });
      expect(body.revenueByDay.reduce((total, day) => total + day.revenue, 0)).toBe(body.revenue);
    }
  }
});
