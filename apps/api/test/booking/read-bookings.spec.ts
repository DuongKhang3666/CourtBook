import { myBookingsResponseSchema, type Booking } from '@courtbook/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from './helpers';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let owner: { id: string; cookie: string };
let customer: Customer;
let courtId: string;
let venueId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

beforeEach(async () => {
  [customer] = (await createCustomers(app, 1)) as [Customer];
  const venue = await createVenue(app, owner.id);
  venueId = venue.id;
  courtId = venue.courts[0]!.id;
});

afterEach(() => {
  jest.useRealTimers();
});

type Overrides = Partial<Prisma.BookingUncheckedCreateInput>;
const add = (days: number, start: number, overrides: Overrides = {}) =>
  createBooking(app, { courtId, userId: customer.id }, dateIn(days), start, start + 60, overrides);
const read = async (id: string, cookie = customer.cookie): Promise<Booking> =>
  (await api(app, cookie).get(`bookings/${id}`).expect(200)).body;
const list = async (query: object = {}, cookie = customer.cookie) =>
  myBookingsResponseSchema.parse(
    (await api(app, cookie).get('me/bookings').query(query).expect(200)).body,
  );
const idsOf = (page: { items: { id: string }[] }) => page.items.map((item) => item.id);
const ago = (ms: number) => new Date(Date.now() - ms);

describe('who may read a booking', () => {
  it('only its customer. For everyone else it does not exist', async () => {
    const [stranger] = (await createCustomers(app, 1)) as [Customer];
    const admin = await signUp(app, `admin-${customer.id}@example.test`, 'ADMIN');
    const booking = await add(1, 1080);

    expect((await read(booking.id)).id).toBe(booking.id);
    for (const cookie of [stranger.cookie, owner.cookie, admin.cookie]) {
      const { body } = await api(app, cookie).get(`bookings/${booking.id}`).expect(404);
      expect(body.code).toBe('NOT_FOUND');
      expect((await list({}, cookie)).total).toBe(0);
    }
    await api(app).get(`bookings/${booking.id}`).expect(401);
    await api(app).get('me/bookings').expect(401);
  });

  it('answers 404 to an unknown id and 400 to something else', async () => {
    const { cookie } = customer;
    await api(app, cookie).get('bookings/00000000-0000-4000-8000-000000000000').expect(404);
    await api(app, cookie).get('bookings/quote').expect(400);
  });
});

it('shows the payments, newest first, and what cancelling gives back', async () => {
  const booking = await add(3, 1080, { totalAmount: 160_000, depositAmount: 48_000 });
  const pay = (minutesAgo: number, data: object) =>
    prisma.payment.create({
      data: {
        bookingId: booking.id,
        txnRef: `${booking.code}-${minutesAgo}`,
        amount: 48_000,
        createdAt: ago(minutesAgo * MINUTE),
        ...data,
      },
    });
  await pay(9, { status: 'FAILED', responseCode: '24' });
  await pay(5, { status: 'SUCCESS', paidAt: ago(4 * MINUTE), providerTxnNo: '14123456' });

  const body = await read(booking.id);

  expect(body).toMatchObject({
    status: 'CONFIRMED',
    totalAmount: 160_000,
    depositAmount: 48_000,
    payAtVenueAmount: 112_000,
    cancellation: { refundPercent: 100, refundAmount: 48_000 },
  });
  expect(body.payments.map((payment) => payment.status)).toEqual(['SUCCESS', 'FAILED']);
  // Codes between us and VNPay stay inside
  expect(JSON.stringify(body)).not.toContain('14123456');
});

it('lowers the refund at exactly 24 and 6 hours, and ends it at the start', async () => {
  const booking = await add(2, 1080, { depositAmount: 48_000 });
  await prisma.payment.create({
    data: { bookingId: booking.id, txnRef: booking.code, amount: 48_000, status: 'SUCCESS' },
  });

  for (const [msBefore, expected] of [
    [24 * HOUR, { refundPercent: 100, refundAmount: 48_000 }],
    [24 * HOUR - 1, { refundPercent: 50, refundAmount: 24_000 }],
    [6 * HOUR, { refundPercent: 50, refundAmount: 24_000 }],
    [6 * HOUR - 1, { refundPercent: 0, refundAmount: 0 }],
    [1, { refundPercent: 0, refundAmount: 0 }],
    [0, null],
  ] as const) {
    const now = new Date(booking.startAt.getTime() - msBefore);
    freezeTime(now);
    const { cancellation, serverTime } = await read(booking.id, await cookieFor(app, customer.id));
    expect({ msBefore, cancellation }).toEqual({ msBefore, cancellation: expected });
    expect(serverTime).toBe(now.toISOString());
  }
});

it('puts every booking in exactly one tab, by the clock and not by the stored status', async () => {
  const live = { status: 'PENDING_PAYMENT', holdExpiresAt: ago(-5 * MINUTE) } as const;
  const overdue = { status: 'PENDING_PAYMENT', holdExpiresAt: ago(1) } as const;
  const upcoming = [
    await add(1, 1080, live), // sorted by play time, the next one first
    await add(2, 1080),
    await add(5, 1080),
  ];
  const played = [
    await add(-1, 1080), // still CONFIRMED: the job is late
    await add(-2, 1080, { status: 'NO_SHOW' }),
    await add(-3, 1080, { status: 'COMPLETED' }),
  ];
  const cancelled = [
    await add(4, 1080, overdue), // still PENDING_PAYMENT: the job is late
    await add(3, 1080, { status: 'CANCELLED', cancelledAt: ago(HOUR) }),
    await add(-4, 1080, { status: 'EXPIRED' }),
  ];
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

  const tabs = {
    UPCOMING: await list({ tab: 'UPCOMING' }),
    PLAYED: await list({ tab: 'PLAYED' }),
    CANCELLED: await list({ tab: 'CANCELLED' }),
  };

  expect(idsOf(tabs.UPCOMING)).toEqual(ids(upcoming));
  expect(idsOf(tabs.PLAYED)).toEqual(ids(played));
  expect(idsOf(tabs.CANCELLED)).toEqual(ids(cancelled));
  expect((await list()).total).toBe(9);
  await api(app, customer.cookie).get('me/bookings').query({ tab: 'OTHER' }).expect(400);

  // The status shown always fits the tab, and is the same after the job has run
  const statuses = async () => {
    const all = (await list()).items;
    return Object.fromEntries(all.map(({ id, status }) => [id, status]));
  };
  const before = await statuses();
  expect(tabs.PLAYED.items[0]!.status).toBe('COMPLETED');
  expect(tabs.CANCELLED.items[0]).toMatchObject({ status: 'EXPIRED', cancellation: null });
  await app.get(BookingStatusJob).run();
  expect(await statuses()).toEqual(before);
  expect(idsOf(await list({ tab: 'CANCELLED' }))).toEqual(ids(cancelled));
});

it('says the same about an expired hold in the booking, the tab and the grid', async () => {
  const range = { courtId, date: dateIn(1), startMinute: 1080, endMinute: 1140 };
  const { body: booking } = await book(app, customer, range).expect(201);
  const end = Date.parse(booking.holdExpiresAt);

  const seenAt = async (now: number) => {
    freezeTime(new Date(now));
    const cookie = await cookieFor(app, customer.id);
    const { status, cancellation } = await read(booking.id, cookie);
    const grid = await api(app).get(`venues/${venueId}/availability`).query({ date: range.date });
    const cell = grid.body.courts[0].slots.find(
      (slot: { startMinute: number }) => slot.startMinute === 1080,
    );
    return {
      status,
      canCancel: cancellation !== null,
      upcoming: (await list({ tab: 'UPCOMING' }, cookie)).total,
      cancelled: (await list({ tab: 'CANCELLED' }, cookie)).total,
      cell: cell.status,
    };
  };

  expect(await seenAt(end - 1)).toEqual({
    status: 'PENDING_PAYMENT',
    canCancel: true,
    upcoming: 1,
    cancelled: 0,
    cell: 'HELD',
  });
  expect(await seenAt(end)).toEqual({
    status: 'EXPIRED',
    canCancel: false,
    upcoming: 0,
    cancelled: 1,
    cell: 'AVAILABLE',
  });
  // Reading changes nothing
  expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
    status: 'PENDING_PAYMENT',
  });
});

it('cuts pages that never overlap, also when many bookings start at the same time', async () => {
  const venue = await createVenue(app, owner.id, { courts: Array(7).fill({}) });
  for (const court of venue.courts) {
    const ids = { courtId: court.id, userId: customer.id };
    await createBooking(app, ids, dateIn(1), 1080, 1140);
  }

  const pages = [];
  for (const page of [1, 2, 3, 4]) pages.push(await list({ tab: 'UPCOMING', page, limit: 3 }));

  expect(pages.map((page) => page.items.length)).toEqual([3, 3, 1, 0]);
  expect(pages.map((page) => page.total)).toEqual([7, 7, 7, 7]);
  expect(new Set(pages.flatMap(idsOf)).size).toBe(7);
  // Far beyond the last page, where the offset no longer fits a PostgreSQL number
  expect((await list({ page: Number.MAX_SAFE_INTEGER, limit: 50 })).items).toEqual([]);
});
