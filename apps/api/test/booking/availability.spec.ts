import { PrismaPg } from '@prisma/adapter-pg';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { availabilityResponseSchema } from '@courtbook/shared';
import type { PrismaService } from '../../src/common/prisma/prisma.service';
import { PrismaClient } from '../../src/generated/prisma/client';
import { AvailabilityService } from '../../src/modules/availability/availability.service';
import { allWeek, api, createBooking, createVenue, dateIn, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { createCustomers } from './helpers';

// How a cell gets its status is tested in test/catalog/slots.spec.ts and test/qa. Here: the route.

let container: StartedPostgreSqlContainer;
let app: TestApp;
let userId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  userId = (await createCustomers(app, 1))[0]!.id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const tomorrow = dateIn(1);
const grid = (venueId: string, date = tomorrow) =>
  api(app).get(`venues/${venueId}/availability`).query({ date });

it('shows every active court with the state and price of its cells', async () => {
  const venue = await createVenue(app, userId, {
    courts: [
      { name: 'Sân 10', sport: 'PICKLEBALL', rules: allWeek(1020, 1140, 160_000) },
      { name: 'Sân 2' },
      { name: 'Sân 3', isActive: false },
    ],
  });
  const [court10, court2] = venue.courts;
  const ids = { courtId: court2!.id, userId };
  await createBooking(app, ids, tomorrow, 1020, 1050);
  const hold = { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(Date.now() + 60_000) } as const;
  await createBooking(app, ids, tomorrow, 1050, 1080, hold);
  // Its 10 minutes are over, but no job has changed the status yet
  await createBooking(app, ids, tomorrow, 1080, 1140, { ...hold, holdExpiresAt: new Date() });
  await createBooking(app, ids, tomorrow, 1170, 1260, {
    source: 'BLOCK',
    userId: null,
    totalAmount: 0,
    depositAmount: 0,
  });

  const response = await grid(venue.id).expect(200);

  expect(response.headers['cache-control']).toBe('no-store');
  const cell = (startMinute: number, status: string, price: number | null) => ({
    startMinute,
    status,
    price,
  });
  expect(response.body).toEqual({
    venueId: venue.id,
    date: tomorrow,
    openMinute: 1020,
    closeMinute: 1260,
    serverTime: expect.any(String),
    courts: [
      {
        id: court2!.id,
        name: 'Sân 2',
        sport: 'BADMINTON',
        slots: [
          cell(1020, 'BOOKED', 50_000),
          cell(1050, 'HELD', 50_000),
          cell(1080, 'AVAILABLE', 50_000),
          cell(1110, 'AVAILABLE', 50_000),
          cell(1140, 'AVAILABLE', 50_000),
          cell(1170, 'UNAVAILABLE', 50_000),
          cell(1200, 'UNAVAILABLE', 50_000),
          cell(1230, 'UNAVAILABLE', 50_000),
        ],
      },
      {
        id: court10!.id,
        name: 'Sân 10',
        sport: 'PICKLEBALL',
        slots: [
          ...[1020, 1050, 1080, 1110].map((minute) => cell(minute, 'AVAILABLE', 80_000)),
          ...[1140, 1170, 1200, 1230].map((minute) => cell(minute, 'UNAVAILABLE', null)),
        ],
      },
    ],
  });
  expect(Math.abs(Date.parse(response.body.serverTime) - Date.now())).toBeLessThan(5_000);
});

it('says nothing about the bookings behind the cells', async () => {
  const venue = await createVenue(app, userId);
  const booking = await createBooking(
    app,
    { courtId: venue.courts[0]!.id, userId },
    tomorrow,
    1080,
    1140,
    { customerName: 'Trần Bí Mật', customerPhone: '0911222333', note: 'secret note' },
  );

  const { body, text } = await grid(venue.id).expect(200);

  expect(availabilityResponseSchema.strict().safeParse(body).success).toBe(true);
  const keys = new Set<string>();
  JSON.stringify(body, (key, value: unknown) => {
    if (!/^\d*$/.test(key)) keys.add(key);
    return value;
  });
  expect([...keys].sort()).toEqual(
    [
      ...['venueId', 'date', 'openMinute', 'closeMinute', 'serverTime', 'courts'],
      ...['id', 'name', 'sport', 'slots', 'startMinute', 'status', 'price'],
    ].sort(),
  );
  for (const secret of [booking.id, booking.code, userId, 'Bí Mật', '0911222333', 'secret note']) {
    expect(text).not.toContain(secret);
  }
});

it.each([
  ['yesterday', -1, false],
  ['14 days ahead', 14, true],
  ['15 days ahead', 15, false],
])('%s is not an error, but only bookable days have free cells', async (_case, days, free) => {
  const venue = await createVenue(app, userId);

  const { body } = await grid(venue.id, dateIn(days)).expect(200);

  const statuses = body.courts[0].slots.map((slot: { status: string }) => slot.status);
  expect(statuses).toEqual(Array(8).fill(free ? 'AVAILABLE' : 'UNAVAILABLE'));
  // The same answer as the venue list
  const list = (
    await api(app)
      .get('venues')
      .query({ date: dateIn(days), limit: 50 })
  ).body;
  expect(list.items.some((card: { id: string }) => card.id === venue.id)).toBe(free);
});

it('hides venues that are not ACTIVE', async () => {
  for (const status of ['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED'] as const) {
    const venue = await createVenue(app, userId, { status, rejectionReason: 'x' });
    expect((await grid(venue.id).expect(404)).body.code).toBe('NOT_FOUND');
  }
  await grid('00000000-0000-4000-8000-000000000000').expect(404);
});

it('checks the input, and leaves the other venue routes alone', async () => {
  const venue = await createVenue(app, userId);

  for (const date of ['', '2027-02-30', 'tomorrow']) {
    expect((await grid(venue.id, date).expect(400)).body.code).toBe('VALIDATION_ERROR');
  }
  await api(app).get(`venues/${venue.id}/availability`).expect(400);
  // Takes the id, not the slug
  await grid(venue.slug).expect(400);
  await grid('districts').expect(400);

  await api(app).get('venues/districts').expect(200);
  await api(app).get(`venues/${venue.slug}`).expect(200);
});

it('runs the same number of queries for 1 court as for 12', async () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: container.getConnectionUri() }),
    log: [{ emit: 'event', level: 'query' }],
  });
  let queries = 0;
  client.$on('query', () => queries++);
  const service = new AvailabilityService(client as unknown as PrismaService);
  const count = async (courts: number) => {
    const venue = await createVenue(app, userId, { courts: Array(courts).fill({}) });
    for (const court of venue.courts) {
      await createBooking(app, { courtId: court.id, userId }, tomorrow, 1020, 1080);
    }
    queries = 0;
    await service.day(venue.id, tomorrow);
    return queries;
  };

  try {
    const small = await count(1);
    expect(small).toBeLessThanOrEqual(4);
    expect(await count(12)).toBe(small);
  } finally {
    await client.$disconnect();
  }
});
