import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { createBooking, createVenue, dateIn, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { createCustomers, freezeTime, newClient } from './helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let other: PrismaClient;
let job: BookingStatusJob;
let userId: string;
let courtId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
  other = newClient(container.getConnectionUri());
  job = app.get(BookingStatusJob);
  userId = (await createCustomers(app, 1))[0]!.id;
}, 180_000);

afterAll(async () => {
  await other?.$disconnect();
  await app?.close();
  await container?.stop();
});

beforeEach(async () => {
  await prisma.booking.deleteMany();
  courtId = (await createVenue(app, userId)).courts[0]!.id;
});

afterEach(() => {
  jest.useRealTimers();
});

type Overrides = Parameters<typeof createBooking>[5];
const add = (days: number, start: number, overrides: Overrides) =>
  createBooking(app, { courtId, userId }, dateIn(days), start, start + 60, overrides);
const statusOf = async ({ id }: { id: string }) =>
  (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;
const atOwner = { userId: null, depositAmount: 0 };

it('expires overdue holds and completes everything that has ended', async () => {
  const past = new Date(Date.now() - 1);
  const rows = [
    [await add(1, 1020, { status: 'PENDING_PAYMENT', holdExpiresAt: past }), 'EXPIRED'],
    [await add(-1, 1020, { status: 'CONFIRMED', holdExpiresAt: past }), 'COMPLETED'],
    [await add(-1, 1080, { ...atOwner, source: 'WALK_IN' }), 'COMPLETED'],
    [await add(-1, 1140, { ...atOwner, source: 'BLOCK', totalAmount: 0 }), 'COMPLETED'],
    // Nothing to do for these
    [
      await add(1, 1080, {
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(Date.now() + 60_000),
      }),
      'PENDING_PAYMENT',
    ],
    [await add(1, 1140, { status: 'CONFIRMED', holdExpiresAt: past }), 'CONFIRMED'],
    [await add(-2, 1020, { status: 'CANCELLED', holdExpiresAt: past }), 'CANCELLED'],
    [await add(-2, 1080, { status: 'NO_SHOW', holdExpiresAt: past }), 'NO_SHOW'],
    [await add(-2, 1140, { status: 'EXPIRED', holdExpiresAt: past }), 'EXPIRED'],
  ] as const;

  expect(await job.run()).toEqual({ expired: 1, completed: 3 });

  for (const [row, expected] of rows) expect(await statusOf(row)).toBe(expected);
  const [changed] = rows[0];
  const saved = await prisma.booking.findUniqueOrThrow({ where: { id: changed.id } });
  expect(saved.updatedAt.getTime()).toBeGreaterThan(changed.updatedAt.getTime());
  // A second run finds nothing left
  expect(await job.run()).toEqual({ expired: 0, completed: 0 });
});

it('acts from the exact millisecond on', async () => {
  const limit = new Date(`${dateIn(1)}T18:00:00+07:00`);
  const hold = await add(2, 1080, { status: 'PENDING_PAYMENT', holdExpiresAt: limit });
  const played = await add(1, 1020, { status: 'CONFIRMED' }); // 17:00-18:00

  freezeTime(new Date(limit.getTime() - 1));
  expect(await job.run()).toEqual({ expired: 0, completed: 0 });

  freezeTime(limit);
  expect(await job.run()).toEqual({ expired: 1, completed: 1 });
  expect([await statusOf(hold), await statusOf(played)]).toEqual(['EXPIRED', 'COMPLETED']);
});

it('does each row once when several servers run it at the same time', async () => {
  const venue = await createVenue(app, userId, { courts: Array(30).fill({}) });
  for (const court of venue.courts) {
    const ids = { courtId: court.id, userId };
    const holdExpiresAt = new Date(Date.now() - 1);
    const hold = { status: 'PENDING_PAYMENT', holdExpiresAt } as const;
    await createBooking(app, ids, dateIn(1), 1020, 1080, hold);
    await createBooking(app, ids, dateIn(-1), 1020, 1080);
  }
  const second = await createTestApp(container.getConnectionUri());
  try {
    const jobs = [job, second.get(BookingStatusJob)];
    const results = await Promise.all([...jobs, ...jobs, ...jobs].map((each) => each.run()));

    const sum = (key: 'expired' | 'completed') =>
      results.reduce((total, result) => total + result[key], 0);
    expect({ expired: sum('expired'), completed: sum('completed') }).toEqual({
      expired: 30,
      completed: 30,
    });
  } finally {
    await second.close();
  }
});

it('passes over a row that somebody is changing instead of waiting for it', async () => {
  const past = new Date(Date.now() - 1);
  const busy = await add(1, 1020, { status: 'PENDING_PAYMENT', holdExpiresAt: past });
  const free = await add(1, 1080, { status: 'PENDING_PAYMENT', holdExpiresAt: past });

  // Like a late payment that is being confirmed at this moment
  await other.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${busy.id}::uuid FOR UPDATE`;
    expect(await job.run()).toMatchObject({ expired: 1 });
    await tx.booking.update({ where: { id: busy.id }, data: { status: 'CONFIRMED' } });
  });

  expect(await statusOf(free)).toBe('EXPIRED');
  expect(await job.run()).toMatchObject({ expired: 0 });
  expect(await statusOf(busy)).toBe('CONFIRMED');
});
