import { bookingSchema, quoteResponseSchema } from '@courtbook/shared';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import * as bookingCode from '../../src/modules/bookings/booking-code';
import {
  allWeek,
  api,
  createBooking,
  createVenue,
  dateIn,
  signUp,
  type TestApp,
} from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  book,
  cookieFor,
  countAnswers,
  createCustomers,
  type Customer,
  freezeTime,
  newClient,
  type Range,
  untilWaiting,
  withLockedCourt,
} from './helpers';

const MINUTE = 60_000;

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
/** Its transactions stand for everybody else who works on the same rows. */
let other: PrismaClient;
let owner: { id: string; cookie: string };
let customer: Customer;
let rival: Customer;
/** 18:00-19:00 tomorrow on a new court, open 17:00-21:00 at 100.000/hour. */
let range: Range;
let venueId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
  other = newClient(container.getConnectionUri());
  owner = await signUp(app, 'owner@example.test', 'OWNER');
}, 180_000);

afterAll(async () => {
  await other?.$disconnect();
  await app?.close();
  await container?.stop();
});

beforeEach(async () => {
  [customer, rival] = (await createCustomers(app, 2)) as [Customer, Customer];
  const venue = await createVenue(app, owner.id, { courts: [{}, {}, {}] });
  venueId = venue.id;
  range = {
    courtId: venue.courts[0]!.id,
    date: dateIn(1),
    startMinute: 1080,
    endMinute: 1140,
  };
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const quote = (body: object) => api(app).post('bookings/quote').send(body);
const courtIds = async () =>
  (await prisma.court.findMany({ where: { venueId }, orderBy: { name: 'asc' } })).map(
    (court) => court.id,
  );
const statusOf = async (id: string) =>
  (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

/** An unpaid hold of `who` on the range, that ends `ms` from now. */
const holdOf = (who: Customer, ms: number, change: Partial<Range> = {}) => {
  const { courtId, date, startMinute, endMinute } = { ...range, ...change };
  return createBooking(app, { courtId, userId: who.id }, date, startMinute, endMinute, {
    status: 'PENDING_PAYMENT',
    holdExpiresAt: new Date(Date.now() + ms),
  });
};

describe('POST /bookings/quote', () => {
  it('gives visitors the price per slot, the total and the deposit', async () => {
    await prisma.priceRule.deleteMany({ where: { courtId: range.courtId } });
    await prisma.priceRule.createMany({
      data: [...allWeek(1020, 1110, 80_000), ...allWeek(1110, 1260, 120_000)].map((rule) => ({
        ...rule,
        courtId: range.courtId,
      })),
    });

    const { body } = await quote({ ...range, endMinute: 1170 }).expect(200);

    // The example in section 4 of the spec, one hour later
    expect(quoteResponseSchema.strict().parse(body)).toEqual({
      courtId: range.courtId,
      startAt: new Date(`${range.date}T18:00:00+07:00`).toISOString(),
      endAt: new Date(`${range.date}T19:30:00+07:00`).toISOString(),
      slots: [
        { startMinute: 1080, price: 40_000 },
        { startMinute: 1110, price: 60_000 },
        { startMinute: 1140, price: 60_000 },
      ],
      totalAmount: 160_000,
      depositAmount: 48_000,
      payAtVenueAmount: 112_000,
    });
  });

  it('answers with the price even when the slot is taken', async () => {
    await book(app, rival, range).expect(201);
    await quote(range).expect(200);
  });
});

// The same function answers both routes, but only a test can show that both really call it
describe.each([
  ['quote', (body: Range) => quote(body)],
  ['booking', (body: Range) => book(app, customer, body)],
])('a %s is refused', (_route, send) => {
  const expectRefusal = async (code: string, change: Partial<Range> = {}) => {
    const response = await send({ ...range, ...change });
    expect({ status: response.status, code: response.body.code }).toEqual({ status: 409, code });
  };

  it('when the court is switched off, unknown, or of a hidden venue', async () => {
    await expectRefusal('COURT_UNAVAILABLE', { courtId: '00000000-0000-4000-8000-000000000000' });
    await prisma.court.update({ where: { id: range.courtId }, data: { isActive: false } });
    await expectRefusal('COURT_UNAVAILABLE');

    await prisma.court.update({ where: { id: range.courtId }, data: { isActive: true } });
    await prisma.venue.update({ where: { id: venueId }, data: { status: 'SUSPENDED' } });
    await expectRefusal('COURT_UNAVAILABLE');
  });

  it('outside the opening hours', async () => {
    await expectRefusal('OUTSIDE_OPENING_HOURS', { startMinute: 990, endMinute: 1080 });
    await expectRefusal('OUTSIDE_OPENING_HOURS', { startMinute: 1230, endMinute: 1290 });
  });

  it('in the past and more than 14 days ahead', async () => {
    await expectRefusal('TIME_IN_PAST', { date: dateIn(-1) });
    await expectRefusal('TOO_FAR_AHEAD', { date: dateIn(15) });
  });

  it('when a slot has no price', async () => {
    await prisma.priceRule.updateMany({
      where: { courtId: range.courtId },
      data: { endMinute: 1110 },
    });
    await expectRefusal('PRICE_NOT_SET');
  });

  it('with 400 when the range can never be right', async () => {
    for (const change of [
      { endMinute: 1110 }, // 30 minutes
      { startMinute: 1020, endMinute: 1290 }, // 4,5 hours
      { startMinute: 1085, endMinute: 1145 },
      { startMinute: 1140, endMinute: 1080 },
      { startMinute: 1410, endMinute: 1470 }, // past midnight
      { date: '2027-02-30' },
      { courtId: 'x' },
    ]) {
      const { status, body } = await send({ ...range, ...change });
      expect({ change, status, code: body.code }).toEqual({
        change,
        status: 400,
        code: 'VALIDATION_ERROR',
      });
    }
  });
});

describe('POST /bookings', () => {
  it('holds the slot for 10 minutes and copies the account', async () => {
    const { body } = await book(app, customer, { ...range, note: ' Cho thuê 2 vợt ' }).expect(201);

    expect(bookingSchema.strict().parse(body)).toEqual(body);
    expect(body).toMatchObject({
      code: expect.stringMatching(/^CB/),
      status: 'PENDING_PAYMENT',
      source: 'ONLINE',
      startAt: new Date(`${range.date}T18:00:00+07:00`).toISOString(),
      endAt: new Date(`${range.date}T19:00:00+07:00`).toISOString(),
      totalAmount: 100_000,
      depositAmount: 30_000,
      payAtVenueAmount: 70_000,
      note: 'Cho thuê 2 vợt',
      venue: { id: venueId },
      court: { id: range.courtId },
      payments: [],
    });
    expect(Date.parse(body.holdExpiresAt) - Date.parse(body.serverTime)).toBe(10 * MINUTE);

    expect(await prisma.booking.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({
      userId: customer.id,
      createdById: customer.id,
      customerName: customer.fullName,
      customerPhone: customer.phone,
    });
  });

  it('ignores amounts, owner and status sent by the client', async () => {
    const forged = {
      ...range,
      totalAmount: 2,
      depositAmount: 1,
      status: 'CONFIRMED',
      userId: rival.id,
      customerName: 'Ai đó',
      holdExpiresAt: '2099-01-01T00:00:00.000Z',
    };
    const { body } = await book(app, customer, forged).expect(201);

    expect(await prisma.booking.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({
      totalAmount: 100_000,
      depositAmount: 30_000,
      status: 'PENDING_PAYMENT',
      userId: customer.id,
      customerName: customer.fullName,
    });
  });

  it('is only for customers', async () => {
    const adminId = (await signUp(app, `admin-${customer.id}@example.test`, 'ADMIN')).id;
    for (const [cookie, status] of [
      ['', 401],
      [owner.cookie, 403],
      [await cookieFor(app, adminId), 403],
    ] as const) {
      await book(app, { cookie }, range).expect(status);
    }
    expect(await prisma.booking.count({ where: { courtId: range.courtId } })).toBe(0);
  });

  it('refuses every kind of overlap, and accepts the hour before and after', async () => {
    await book(app, rival, range).expect(201);

    for (const [startMinute, endMinute] of [
      [1080, 1140], // the same
      [1050, 1110], // over the start
      [1110, 1170], // over the end
      [1020, 1200], // around it
    ] as const) {
      const { status, body } = await book(app, customer, { ...range, startMinute, endMinute });
      expect({ status, code: body.code }).toEqual({ status: 409, code: 'SLOT_TAKEN' });
    }
    await book(app, customer, { ...range, startMinute: 1020, endMinute: 1080 }).expect(201);
    await book(app, customer, { ...range, startMinute: 1140, endMinute: 1200 }).expect(201);
  });

  it('keeps its price when the owner changes the prices', async () => {
    const { body } = await book(app, customer, range).expect(201);
    await api(app, owner.cookie)
      .put(`owner/courts/${range.courtId}/price-rules`)
      .send({ rules: allWeek(1020, 1260, 400_000) })
      .expect(200);

    const saved = (await api(app, customer.cookie).get(`bookings/${body.id}`).expect(200)).body;
    expect(saved).toMatchObject({ totalAmount: 100_000, depositAmount: 30_000 });
    // The next booking pays the new price, and is above the deposit threshold
    const next = await book(app, rival, { ...range, startMinute: 1140, endMinute: 1200 });
    expect(next.body).toMatchObject({ totalAmount: 400_000, depositAmount: 200_000 });
  });
});

it('tells latecomers at once that the slot is taken, without waiting for the court', async () => {
  await book(app, rival, range).expect(201);
  // Taken at the counter, so there is no customer account
  const walkIn = { ...range, startMinute: 1200, endMinute: 1260 };
  await createBooking(app, { courtId: range.courtId, userId: owner.id }, range.date, 1200, 1260, {
    source: 'WALK_IN',
    userId: null,
    depositAmount: 0,
  });

  await withLockedCourt(other, range.courtId, async () => {
    for (const taken of [range, walkIn]) {
      expect((await book(app, customer, taken).expect(409)).body.code).toBe('SLOT_TAKEN');
    }
  });
});

describe('at most 2 unpaid holds', () => {
  it('refuses the third, until one is no longer waiting', async () => {
    const [first, second, third] = await courtIds();
    await book(app, customer, { ...range, courtId: first! }).expect(201);
    const { body } = await book(app, customer, { ...range, courtId: second! }).expect(201);

    const refusal = await book(app, customer, { ...range, courtId: third! }).expect(409);
    expect(refusal.body.code).toBe('PENDING_LIMIT_REACHED');

    await prisma.booking.update({ where: { id: body.id }, data: { status: 'CONFIRMED' } });
    await book(app, customer, { ...range, courtId: third! }).expect(201);
  });

  it('does not count a hold from the moment it expires', async () => {
    const [first, second, third] = await courtIds();
    const now = new Date();
    freezeTime(now);
    const cookie = await cookieFor(app, customer.id);
    await holdOf(customer, 1, { courtId: first });
    const older = await holdOf(customer, 1, { courtId: second });

    const refusal = await book(app, { cookie }, { ...range, courtId: third! }).expect(409);
    expect(refusal.body.code).toBe('PENDING_LIMIT_REACHED');

    jest.setSystemTime(now.getTime() + 1);
    await book(app, { cookie }, { ...range, courtId: third! }).expect(201);
    // On another court and in nobody's way, so it is left for the job
    expect(await statusOf(older.id)).toBe('PENDING_PAYMENT');
  });
});

describe('an expired hold does not block the slot, although no job has run', () => {
  it.each(['another customer', 'the same customer'])('for %s', async (who) => {
    const expired = await holdOf(rival, -1);

    const { body } = await book(app, who === 'the same customer' ? rival : customer, range).expect(
      201,
    );
    expect(body.id).not.toBe(expired.id);
    expect(await statusOf(expired.id)).toBe('EXPIRED');
  });

  it('from the exact millisecond on', async () => {
    const now = new Date();
    freezeTime(now);
    const cookie = await cookieFor(app, customer.id);
    const hold = await holdOf(rival, 1);

    expect((await book(app, { cookie }, range).expect(409)).body.code).toBe('SLOT_TAKEN');
    expect(await statusOf(hold.id)).toBe('PENDING_PAYMENT');

    jest.setSystemTime(now.getTime() + 1);
    await book(app, { cookie }, range).expect(201);
  });

  it('clears several at once, and only those in the way', async () => {
    const inTheWay = [
      await holdOf(rival, -1, { startMinute: 1020, endMinute: 1110 }),
      await holdOf(customer, -1, { startMinute: 1110, endMinute: 1170 }),
    ];
    const beside = await holdOf(rival, -1, { startMinute: 1170, endMinute: 1230 });

    await book(app, customer, { ...range, startMinute: 1050, endMinute: 1170 }).expect(201);

    for (const { id } of inTheWay) expect(await statusOf(id)).toBe('EXPIRED');
    expect(await statusOf(beside.id)).toBe('PENDING_PAYMENT');
  });

  it('also when it expires while the request waits for the court', async () => {
    let answer!: Promise<{ status: number }>;
    await withLockedCourt(other, range.courtId, async () => {
      answer = book(app, customer, range).then((response) => response);
      await untilWaiting(other);
      // Somebody was faster, but does not pay
      await holdOf(rival, 300);
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect((await answer).status).toBe(201);
  });
});

describe('the same request again', () => {
  it('returns the same hold and does not extend it', async () => {
    const first = (await book(app, customer, range).expect(201)).body;
    const again = (await book(app, customer, range).expect(201)).body;

    expect(again).toMatchObject({ id: first.id, holdExpiresAt: first.holdExpiresAt });
    expect(await prisma.booking.count({ where: { userId: customer.id } })).toBe(1);
  });

  it('works at the limit of 2 holds too', async () => {
    const [first, second] = await courtIds();
    await book(app, customer, { ...range, courtId: first! }).expect(201);
    const { body } = await book(app, customer, { ...range, courtId: second! }).expect(201);

    const again = await book(app, customer, { ...range, courtId: second! }).expect(201);
    expect(again.body.id).toBe(body.id);
  });

  it('is SLOT_TAKEN when the time only overlaps with my own hold', async () => {
    await book(app, customer, range).expect(201);
    const { body } = await book(app, customer, { ...range, endMinute: 1170 }).expect(409);
    expect(body.code).toBe('SLOT_TAKEN');
  });

  it('makes one booking out of 10 clicks at once', async () => {
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => book(app, customer, range).then((response) => response)),
    );
    expect(countAnswers(answers)).toEqual({ '201': 10 });
    expect(new Set(answers.map((answer) => answer.body.id)).size).toBe(1);
  });
});

describe('what the owner saves while a booking waits for the court', () => {
  const answerAfter = async (
    change: Parameters<typeof withLockedCourt<unknown>>[2],
  ): Promise<{ status: number; body: { code?: string; totalAmount?: number } }> => {
    let answer!: ReturnType<typeof bookNow>;
    await withLockedCourt(other, range.courtId, async (tx) => {
      answer = bookNow();
      await untilWaiting(other);
      await change(tx);
    });
    return answer;
  };
  const bookNow = () => book(app, customer, range).then((response) => response);

  it('a new price is the price of the booking', async () => {
    const { status, body } = await answerAfter((tx) =>
      tx.priceRule.updateMany({
        where: { courtId: range.courtId },
        data: { pricePerHour: 200_000 },
      }),
    );
    expect({ status, totalAmount: body.totalAmount }).toEqual({
      status: 201,
      totalAmount: 200_000,
    });
  });

  it('a court that is switched off cannot be booked', async () => {
    const { status, body } = await answerAfter((tx) =>
      tx.court.update({ where: { id: range.courtId }, data: { isActive: false } }),
    );
    expect({ status, code: body.code }).toEqual({ status: 409, code: 'COURT_UNAVAILABLE' });
  });

  it('shorter opening hours count', async () => {
    const { status, body } = await answerAfter(() =>
      api(app, owner.cookie)
        .patch(`owner/venues/${venueId}`)
        .send({ closeMinute: 1110 })
        .expect(200),
    );
    expect({ status, code: body.code }).toEqual({ status: 409, code: 'OUTSIDE_OPENING_HOURS' });
  });
});

describe('errors of the database', () => {
  /** The first `times` inserts fail with this PostgreSQL error. A sequence survives rollbacks. */
  const failInserts = (times: number, code: string) =>
    prisma.$executeRawUnsafe(`
      DO $do$ BEGIN
        DROP TRIGGER IF EXISTS test_fail ON bookings;
        DROP SEQUENCE IF EXISTS test_inserts;
        CREATE SEQUENCE test_inserts;
        CREATE OR REPLACE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
          IF nextval('test_inserts') <= ${times} THEN
            RAISE EXCEPTION 'made by a test' USING ERRCODE = '${code}';
          END IF;
          RETURN NEW;
        END $f$;
        CREATE TRIGGER test_fail BEFORE INSERT ON bookings
          FOR EACH ROW EXECUTE FUNCTION test_fail();
      END $do$`);
  const insertsTried = async () => {
    const [row] = await prisma.$queryRaw<{ last_value: bigint }[]>`
      SELECT last_value FROM test_inserts`;
    return Number(row!.last_value);
  };

  afterEach(() => prisma.$executeRaw`DROP TRIGGER IF EXISTS test_fail ON bookings`);

  it('tries again up to 3 times after a deadlock', async () => {
    await failInserts(3, '40P01');
    await book(app, customer, range).expect(201);
    expect(await insertsTried()).toBe(4);
  });

  it('then says that it is too busy, and nothing is held', async () => {
    await failInserts(4, '40P01');
    const { body } = await book(app, customer, range).expect(503);

    expect(body.code).toBe('DATABASE_UNAVAILABLE');
    expect(await insertsTried()).toBe(4);
    expect(await prisma.booking.count({ where: { courtId: range.courtId } })).toBe(0);
  });

  it('does not try again after an unknown error', async () => {
    await failInserts(1, 'P0001');
    expect((await book(app, customer, range).expect(500)).body.code).toBe('INTERNAL_ERROR');
    expect(await insertsTried()).toBe(1);
  });

  it('survives a real deadlock with a transaction that locks in the wrong order', async () => {
    let answer!: Promise<{ status: number }>;
    await withLockedCourt(other, range.courtId, async (tx) => {
      answer = book(app, customer, range).then((response) => response);
      await untilWaiting(other);
      // Now each waits for the other. PostgreSQL ends the one that has waited 1 second first.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${customer.id}::uuid FOR UPDATE`;
    });
    expect((await answer).status).toBe(201);
  });

  it('draws another code when the first one is in use', async () => {
    const { body: existing } = await book(app, rival, {
      ...range,
      startMinute: 1020,
      endMinute: 1080,
    });
    const draw = jest.spyOn(bookingCode, 'newBookingCode').mockReturnValueOnce(existing.code);

    const { body } = await book(app, customer, range).expect(201);

    expect(draw).toHaveBeenCalledTimes(2);
    expect(body.code).not.toBe(existing.code);
  });
});

it('limits how often one address can try', async () => {
  const limited = await createTestApp(container.getConnectionUri(), {
    env: { RATE_LIMIT_ENABLED: 'true' },
  });
  try {
    const statuses: number[] = [];
    for (let tries = 0; tries < 31; tries++) {
      statuses.push((await book(limited, customer, range)).status);
    }
    expect(statuses).toEqual([...Array(30).fill(201), 429]);
  } finally {
    await limited.close();
  }
});

it('documents every booking endpoint in Swagger', async () => {
  const { paths } = (await api(app).get('docs-json').expect(200)).body;

  expect(paths).toMatchObject({
    '/api/v1/venues/{id}/availability': { get: expect.anything() },
    '/api/v1/bookings/quote': { post: expect.anything() },
    '/api/v1/bookings': { post: expect.anything() },
    '/api/v1/bookings/{id}': { get: expect.anything() },
    '/api/v1/me/bookings': { get: expect.anything() },
  });
});
