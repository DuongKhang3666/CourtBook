import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { ReportSummaryResponse } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import { api, createBooking, createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

jest.setTimeout(60_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let owner: { id: string; cookie: string };
let other: { id: string; cookie: string };
let customerId: string;
let sequence = 0;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  other = await signUp(app, 'other@example.test', 'OWNER');
  customerId = (await signUp(app, 'customer@example.test', 'CUSTOMER')).id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
}, 60_000);

/** Each test starts without venues. */
beforeEach(async () => {
  const prisma = app.get(PrismaService);
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.court.deleteMany();
  await prisma.venue.deleteMany();
});

const DAY = '2027-03-10';
const LONG_AGO = new Date('2026-01-01T00:00:00Z');

/** Open 17:00-21:00 (8 half hours), one court that has existed for long. */
async function venue(options: Parameters<typeof createVenue>[2] = {}, ownerId = owner.id) {
  const created = await createVenue(app, ownerId, options);
  await app
    .get(PrismaService)
    .court.updateMany({ where: { venueId: created.id }, data: { createdAt: LONG_AGO } });
  return { id: created.id, courtId: created.courts[0]?.id ?? '', courts: created.courts };
}

const book = (
  courtId: string,
  start: number,
  end: number,
  overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
  date = DAY,
) => createBooking(app, { courtId, userId: customerId }, date, start, end, overrides);

const walkIn = { source: 'WALK_IN', depositAmount: 0, userId: null } as const;
const block = { source: 'BLOCK', depositAmount: 0, userId: null, totalAmount: 0 } as const;

const pay = (
  bookingId: string,
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUND_PENDING' | 'REFUNDED',
  refundAmount = 0,
  amount = 30_000,
) =>
  app.get(PrismaService).payment.create({
    data: {
      bookingId,
      txnRef: `R${++sequence}`,
      amount,
      status,
      refundAmount,
      paidAt: status === 'PENDING' || status === 'FAILED' ? null : new Date(),
    },
  });

const get = (query: Record<string, string>, cookie = owner.cookie) =>
  api(app, cookie).get('owner/reports/summary').query(query);

const report = async (from = DAY, to = from, extra: Record<string, string> = {}) =>
  (await get({ from, to, ...extra }).expect(200)).body as ReportSummaryResponse;

describe('revenue and bookings', () => {
  it.each([
    ['CONFIRMED', 100_000, 1],
    ['COMPLETED', 100_000, 1],
    ['NO_SHOW', 30_000, 1],
    ['CANCELLED', 30_000, 0],
    // A hold counts nowhere, live or expired, and neither does its money
    ['PENDING_PAYMENT', 0, 0],
    ['EXPIRED', 0, 0],
  ] as const)('a %s booking with a paid deposit', async (status, revenue, bookingCount) => {
    const { courtId } = await venue();
    const holdExpiresAt = status === 'PENDING_PAYMENT' ? new Date(Date.now() + 600_000) : null;
    const booking = await book(courtId, 1020, 1080, { status, holdExpiresAt });
    await pay(booking.id, 'SUCCESS');

    expect(await report()).toMatchObject({ revenue, bookingCount });
  });

  it.each([
    ['cancelled with nothing back', 'SUCCESS', 0, 30_000],
    ['half to be refunded', 'REFUND_PENDING', 15_000, 15_000],
    ['half refunded', 'REFUNDED', 15_000, 15_000],
    ['refunded in full', 'REFUNDED', 30_000, 0],
    ['money that came too late', 'REFUND_PENDING', 30_000, 0],
    ['never paid', 'PENDING', 0, 0],
    ['a failed attempt', 'FAILED', 0, 0],
  ] as const)('keeps of a cancelled booking: %s', async (_case, status, refunded, revenue) => {
    const { courtId } = await venue();
    const booking = await book(courtId, 1020, 1080, { status: 'CANCELLED' });
    await pay(booking.id, status, refunded);

    expect((await report()).revenue).toBe(revenue);
  });

  it.each([
    ['CONFIRMED', 100_000, 1],
    ['NO_SHOW', 30_000, 1],
    ['CANCELLED', 30_000, 0],
  ] as const)(
    'counts a %s booking with several payments once',
    async (status, revenue, bookingCount) => {
      const { courtId } = await venue();
      const booking = await book(courtId, 1020, 1080, { status });
      await pay(booking.id, 'FAILED');
      await pay(booking.id, 'PENDING');
      await pay(booking.id, 'SUCCESS');
      // Paid a second time: given back in full
      await pay(booking.id, 'REFUND_PENDING', 30_000);

      expect(await report()).toMatchObject({ revenue, bookingCount, occupancyRate: anyRate });
    },
  );
  const anyRate = expect.any(Number);

  it('counts walk-ins, and a block neither as money nor as a booking', async () => {
    const { courtId } = await venue();
    await book(courtId, 1020, 1080, { ...walkIn, totalAmount: 80_000 });
    await book(courtId, 1080, 1140, { ...walkIn, status: 'NO_SHOW' });
    await book(courtId, 1140, 1200, { ...walkIn, status: 'CANCELLED' });
    await book(courtId, 1200, 1260, block);

    expect(await report()).toMatchObject({ revenue: 80_000, bookingCount: 2 });
  });

  it('does not wait for the status job', async () => {
    const { courtId } = await venue();
    const past = '2026-03-10';
    // Still CONFIRMED although it was played, and a hold that ran out without being marked
    await book(courtId, 1020, 1080, {}, past);
    await book(
      courtId,
      1080,
      1140,
      { status: 'PENDING_PAYMENT', holdExpiresAt: instantOf(past, 0) },
      past,
    );

    expect(await report(past)).toMatchObject({
      revenue: 100_000,
      bookingCount: 1,
      occupancyRate: 2 / 8,
    });
  });
});

describe('days and periods', () => {
  it('cuts days at midnight in Vietnam, not in UTC', async () => {
    const { courtId } = await venue({ openMinute: 0, closeMinute: 1440 });
    // 16:30 UTC and 17:00 UTC of the same UTC day
    await book(courtId, 1410, 1440, { totalAmount: 40_000 }, '2027-03-09');
    await book(courtId, 0, 60, { totalAmount: 60_000 }, DAY);

    const body = await report('2027-03-09', DAY);

    expect(body.revenueByDay).toEqual([
      { date: '2027-03-09', revenue: 40_000 },
      { date: DAY, revenue: 60_000 },
    ]);
    expect(await report(DAY)).toMatchObject({ revenue: 60_000, bookingCount: 1 });
  });

  it('lists days without bookings and adds up to the total', async () => {
    const { courtId } = await venue();
    await book(courtId, 1020, 1080, {}, '2027-03-08');
    await book(courtId, 1020, 1080, {}, '2027-03-11');

    const body = await report('2027-03-07', '2027-03-11');

    expect(body.revenueByDay.map((day) => day.revenue)).toEqual([0, 100_000, 0, 0, 100_000]);
    expect(body.revenue).toBe(200_000);
  });

  it('compares with just as many days before', async () => {
    const { courtId } = await venue();
    const on = (date: string, totalAmount: number) =>
      book(courtId, 1020, 1080, { totalAmount }, date);
    await on('2027-03-04', 100_000); // before the previous period
    await on('2027-03-05', 200_000);
    await on('2027-03-07', 300_000);
    await on('2027-03-08', 400_000);
    await on('2027-03-11', 500_000); // after the period

    const body = await report('2027-03-08', '2027-03-10');

    expect(body).toMatchObject({ from: '2027-03-08', to: '2027-03-10', revenue: 400_000 });
    expect(body.previousPeriod).toEqual({
      from: '2027-03-05',
      to: '2027-03-07',
      revenue: 500_000,
      bookingCount: 2,
      occupancyRate: 4 / 24,
    });
  });

  it('has a previous period even before the first date that can be asked for', async () => {
    await venue();

    expect((await report('2000-01-01')).previousPeriod).toMatchObject({
      from: '1999-12-31',
      occupancyRate: null,
    });
  });

  it.each([
    [{ from: '2027-03-10', to: '2027-03-09' }],
    [{ from: '2027-01-01', to: '2028-01-02' }],
    [{ from: '2027-02-30', to: '2027-03-09' }],
    [{ from: '2027-03-10' }],
    [{ from: '2027-03-10', to: '2027-03-10', venueId: '1' }],
  ])('refuses %o', async (query) => {
    expect((await get(query).expect(400)).body.code).toBe('VALIDATION_ERROR');
  });

  it('accepts a whole leap year', async () => {
    expect((await report('2028-01-01', '2028-12-31')).revenueByDay).toHaveLength(366);
  });
});

describe('occupancy', () => {
  const byHour = (body: ReportSummaryResponse) =>
    Object.fromEntries(body.occupancyByHour.map((hour) => [hour.hour, hour.occupancyRate]));

  it('is booked time over opening time without blocked time', async () => {
    const { courtId } = await venue();
    await book(courtId, 1020, 1110); // 3 half hours
    await book(courtId, 1140, 1200, walkIn); // 2
    await book(courtId, 1200, 1260, block); // 2 of the 8 are not bookable

    const body = await report();

    expect(body.occupancyRate).toBe(5 / 6);
    expect(byHour(body)).toEqual({ 17: 1, 18: 0.5, 19: 1, 20: null });
  });

  it('handles opening times on the half hour', async () => {
    const { courtId } = await venue({ openMinute: 1050, closeMinute: 1170 }); // 17:30-19:30
    await book(courtId, 1050, 1110);

    const body = await report();

    expect(body.occupancyRate).toBe(2 / 4);
    expect(byHour(body)).toEqual({ 17: 1, 18: 0.5, 19: 0 });
  });

  it('never exceeds 100% when a booking is outside the new opening hours', async () => {
    const { courtId } = await venue({ openMinute: 1140, closeMinute: 1200 }); // now 19:00-20:00
    await book(courtId, 1020, 1140);
    await book(courtId, 1140, 1200);
    await book(courtId, 1200, 1260, block); // outside the hours: changes nothing

    const body = await report();

    expect(body.occupancyRate).toBe(1);
    expect(byHour(body)).toEqual({ 17: 1, 18: 1, 19: 1 });
  });

  it('counts a switched off court only in periods when it was booked', async () => {
    const { courts } = await venue({ courts: [{}, { isActive: false }] });
    await book(courts[1]!.id, 1020, 1140);

    expect((await report()).occupancyRate).toBe(4 / 16);
    expect((await report('2027-03-11')).occupancyRate).toBe(0);
    // Without bookings it is not there at all
    expect((await report('2027-03-11')).occupancyByHour).toHaveLength(4);
  });

  it('counts a court from the day it was added', async () => {
    const { courtId } = await venue();
    await app
      .get(PrismaService)
      .court.update({ where: { id: courtId }, data: { createdAt: instantOf(DAY, 0) } });
    await book(courtId, 1020, 1140);

    const body = await report('2027-03-09', DAY);

    expect(body.occupancyRate).toBe(4 / 8);
    expect(body.previousPeriod.occupancyRate).toBeNull();
  });

  it.each(['PENDING_APPROVAL', 'REJECTED'] as const)(
    'ignores a %s venue without bookings',
    async (status) => {
      const open = await venue();
      await venue({ status, rejectionReason: status === 'REJECTED' ? 'Thiếu ảnh' : null });
      await book(open.courtId, 1020, 1140);

      expect((await report()).occupancyRate).toBe(4 / 8);
    },
  );

  it('is null without any bookable time', async () => {
    const empty = { revenue: 0, bookingCount: 0, occupancyRate: null, occupancyByHour: [] };
    expect(await report()).toMatchObject(empty);

    await venue({ courts: [] });
    expect(await report()).toMatchObject(empty);
  });
});

describe('whose figures', () => {
  it('adds up all my venues, or takes the one asked for, and nothing of other owners', async () => {
    const first = await venue();
    const second = await venue();
    const theirs = await venue({}, other.id);
    await book(first.courtId, 1020, 1140, { totalAmount: 200_000 });
    await book(second.courtId, 1020, 1080);
    await book(theirs.courtId, 1020, 1260, { totalAmount: 900_000 });

    expect(await report()).toMatchObject({
      revenue: 300_000,
      bookingCount: 2,
      occupancyRate: 6 / 16,
    });
    expect(await report(DAY, DAY, { venueId: second.id })).toMatchObject({
      revenue: 100_000,
      bookingCount: 1,
      occupancyRate: 2 / 8,
    });
    // An empty value is what a form sends for "all venues"
    expect((await report(DAY, DAY, { venueId: '' })).revenue).toBe(300_000);
  });

  it("answers 404 for another owner's venue, and 403 or 401 to others", async () => {
    const mine = await venue();
    const query = { from: DAY, to: DAY, venueId: mine.id };

    expect((await get(query, other.cookie).expect(404)).body.code).toBe('NOT_FOUND');
    await get({ ...query, venueId: '00000000-0000-4000-8000-000000000000' }, owner.cookie).expect(
      404,
    );
    const customer = await signUp(app, `c${++sequence}@example.test`, 'CUSTOMER');
    await get(query, customer.cookie).expect(403);
    await get(query, '').expect(401);
  });
});
