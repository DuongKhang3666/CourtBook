import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Booking } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import {
  book,
  countAnswers,
  createCustomers,
  type Customer,
  newClient,
  type Range,
  untilWaiting,
} from '../booking/helpers';
import { allWeek, api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// Races through HTTP. Afterwards the database is asked directly, in SQL, what was really saved:
// the answers of the API alone could hide a double booking. Half of the requests go to a second
// server.

jest.setTimeout(240_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
/** A second server on the same database, as after scaling up. Nothing may depend on its memory. */
let secondApp: TestApp;
/** Its transactions stand for somebody who is still busy. */
let other: PrismaClient;
let prisma: PrismaService;
let owner: { id: string; cookie: string };

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  secondApp = await createTestApp(container.getConnectionUri());
  await Promise.all([app.listen(0), secondApp.listen(0)]);
  other = newClient(container.getConnectionUri());
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
}, 180_000);

afterEach(async () => {
  await prisma.booking.deleteMany();
});

afterAll(async () => {
  await other?.$disconnect();
  await Promise.all([app?.close(), secondApp?.close()]);
  await container?.stop();
});

/** Pairs of bookings that both take the same court at the same moment. Must always be none. */
const doubleBookings = () => prisma.$queryRaw<unknown[]>`
  SELECT a.code, b.code AS other, a.start_at, a.end_at, b.start_at AS other_start
  FROM bookings a JOIN bookings b ON a.court_id = b.court_id AND a.id < b.id
  WHERE a.status NOT IN ('CANCELLED', 'EXPIRED') AND b.status NOT IN ('CANCELLED', 'EXPIRED')
    AND a.start_at < b.end_at AND b.start_at < a.end_at`;

/** Customers with more than 2 bookings that wait for a payment. Must always be none. */
const overTheLimit = () => prisma.$queryRaw<unknown[]>`
  SELECT user_id, count(*)::int AS holds FROM bookings
  WHERE status = 'PENDING_PAYMENT' AND hold_expires_at > ${new Date()}
  GROUP BY user_id HAVING count(*) > 2`;

/** The same random numbers on every run, so that a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

const overlaps = (a: Range, b: Range) =>
  a.courtId === b.courtId &&
  a.date === b.date &&
  a.startMinute < b.endMinute &&
  b.startMinute < a.endMinute;

it('never sells an hour twice to 60 customers who want random, partly overlapping ranges', async () => {
  const random = randomFrom(7);
  const customers = await createCustomers(app, 60);
  // Three courts and one evening of 6 hours: about 60 x 2,5 hours are wanted, 18 exist
  const { courts } = await createVenue(app, owner.id, {
    openMinute: 960,
    closeMinute: 1320,
    courts: Array(3).fill({ rules: allWeek(960, 1320, 100_000) }),
  });

  for (let round = 1; round <= 6; round++) {
    const requests = customers.map((customer): [Customer, Range] => {
      const length = 60 + 30 * random(7);
      const startMinute = 960 + 30 * random((360 - length) / 30 + 1);
      return [
        customer,
        {
          courtId: courts[random(3)]!.id,
          date: dateIn(round),
          startMinute,
          endMinute: startMinute + length,
        },
      ];
    });
    const answers = await Promise.all(
      requests.map(([customer, range], index) =>
        book(index % 2 ? app : secondApp, customer, range),
      ),
    );

    expect(await doubleBookings()).toEqual([]);

    const isAccepted = (_: unknown, index: number) => answers[index]!.status === 201;
    const ranges = requests.map(([, range]) => range);
    const accepted = ranges.filter(isAccepted);
    const refused = ranges.filter((range, index) => !isAccepted(range, index));
    expect(countAnswers(answers)).toEqual({
      '201': accepted.length,
      '409 SLOT_TAKEN': refused.length,
    });
    // Each refusal has a reason: somebody else got a part of that time
    expect(refused.filter((lost) => !accepted.some((won) => overlaps(won, lost)))).toEqual([]);
    // What was answered is what was saved: customer, court, times and money
    const saved = await prisma.$queryRaw<unknown[]>`
      SELECT b.user_id AS "userId", b.court_id AS "courtId", b.total_amount AS total,
             (extract(epoch FROM b.start_at - (${dateIn(round)}::date::timestamp
               AT TIME ZONE 'Asia/Ho_Chi_Minh')) / 60)::int AS "startMinute",
             (extract(epoch FROM b.end_at - b.start_at) / 60)::int AS length
      FROM bookings b WHERE b.status = 'PENDING_PAYMENT'
      ORDER BY b.user_id`;
    const expected = requests
      .filter(isAccepted)
      .map(([customer, { courtId, startMinute, endMinute }]) => ({
        userId: customer.id,
        courtId,
        total: ((endMinute - startMinute) / 60) * 100_000,
        startMinute,
        length: endMinute - startMinute,
      }))
      .sort((a, b) => (a.userId < b.userId ? -1 : 1));
    expect(saved).toEqual(expected);

    // Paid, so that the next round starts without holds
    await prisma.booking.updateMany({ data: { status: 'CONFIRMED' } });
  }
});

it('keeps every customer at 2 holds while they grab 12 courts at once and against each other', async () => {
  const customers = await createCustomers(app, 5);
  const { courts } = await createVenue(app, owner.id, { courts: Array(12).fill({}) });

  for (let round = 1; round <= 5; round++) {
    const date = dateIn(round);
    // Two old holds per customer that nobody has marked EXPIRED. They must not count.
    for (const [index, customer] of customers.entries()) {
      for (const courtId of [courts[index]!.id, courts[index + 5]!.id]) {
        await prisma.booking.create({
          data: {
            code: `OLD-${round}-${courtId}`,
            courtId,
            userId: customer.id,
            createdById: customer.id,
            source: 'ONLINE',
            status: 'PENDING_PAYMENT',
            startAt: new Date(`${date}T18:00:00+07:00`),
            endAt: new Date(`${date}T19:00:00+07:00`),
            totalAmount: 100_000,
            depositAmount: 30_000,
            holdExpiresAt: new Date(Date.now() - 1),
          },
        });
      }
    }

    const answers = await Promise.all(
      customers.flatMap((customer) =>
        courts.map(({ id: courtId }, index) =>
          book(index % 2 ? app : secondApp, customer, {
            courtId,
            date,
            startMinute: 1080,
            endMinute: 1140,
          }),
        ),
      ),
    );

    expect(await overTheLimit()).toEqual([]);
    expect(await doubleBookings()).toEqual([]);
    // 12 courts are enough for 5 customers with 2 holds each, so everyone reaches the limit
    const counts = countAnswers(answers);
    expect(counts['201']).toBe(10);
    expect(Object.keys(counts).sort()).toEqual([
      '201',
      '409 PENDING_LIMIT_REACHED',
      '409 SLOT_TAKEN',
    ]);
    await prisma.booking.deleteMany();
  }
});

it('lets one customer who asks twice for the same hour, with a rival, end up with one booking', async () => {
  const customers = await createCustomers(app, 20);
  const { courts } = await createVenue(app, owner.id, { courts: Array(20).fill({}) });

  // 20 courts, each wanted by two customers who both press the button twice
  const answers = await Promise.all(
    courts.flatMap(({ id: courtId }, index) =>
      [customers[index]!, customers[(index + 1) % 20]!].flatMap((customer) => {
        const range = { courtId, date: dateIn(1), startMinute: 1080, endMinute: 1140 };
        return [book(app, customer, range), book(secondApp, customer, range)];
      }),
    ),
  );

  expect(await doubleBookings()).toEqual([]);
  expect(await overTheLimit()).toEqual([]);
  // Both clicks of the winner get the same booking, both clicks of the other one are refused
  expect(countAnswers(answers)).toEqual({ '201': 40, '409 SLOT_TAKEN': 40 });
  const ids = answers.flatMap(({ status, body }) => (status === 201 ? [body.id as string] : []));
  expect(new Set(ids).size).toBe(20);
  expect(await prisma.booking.count()).toBe(20);
});

describe('an owner who saves while a customer is booking', () => {
  /**
   * Stops a booking in the middle: it has read the court and the prices, and its INSERT waits for
   * a rival who has the same hour but has not finished. Then `save` runs, and the rival gives up.
   */
  async function saveDuringBooking(save: (courtId: string) => PromiseLike<{ status: number }>) {
    const [customer, rival] = (await createCustomers(app, 2)) as [Customer, Customer];
    const { courts } = await createVenue(app, owner.id);
    const range = { courtId: courts[0]!.id, date: dateIn(1), startMinute: 1080, endMinute: 1140 };
    const events: string[] = [];
    let booking!: Promise<{ body: Booking }>;
    let saving!: Promise<void>;

    const giveUp = new Error('the rival gives up');
    await other
      .$transaction(
        async (tx) => {
          await tx.booking.create({
            data: {
              code: `RIVAL-${range.courtId}`,
              courtId: range.courtId,
              userId: rival.id,
              createdById: rival.id,
              source: 'ONLINE',
              status: 'CONFIRMED',
              startAt: new Date(`${range.date}T18:00:00+07:00`),
              endAt: new Date(`${range.date}T19:00:00+07:00`),
              totalAmount: 100_000,
              depositAmount: 30_000,
            },
          });
          booking = book(app, customer, range).then((response) => {
            events.push(`booked ${response.status}`);
            return response;
          });
          await untilWaiting(other);
          saving = Promise.resolve(save(range.courtId)).then(({ status }) => {
            events.push(`saved ${status}`);
          });
          // Long enough for a save that does not wait
          await new Promise((resolve) => setTimeout(resolve, 500));
          events.push('rival gives up');
          throw giveUp;
        },
        { timeout: 30_000 },
      )
      .catch((error: unknown) => {
        if (error !== giveUp) throw error;
      });

    const { body } = await booking;
    await saving;
    return { events, body };
  }

  // Otherwise the owner reads "saved" and a booking at the old price appears afterwards
  it.each<[string, (courtId: string) => PromiseLike<{ status: number }>]>([
    [
      'new prices',
      (courtId) =>
        api(app, owner.cookie)
          .put(`owner/courts/${courtId}/price-rules`)
          .send({ rules: allWeek(1020, 1260, 200_000) }),
    ],
    [
      'a court that is switched off',
      (courtId) =>
        api(app, owner.cookie).patch(`owner/courts/${courtId}`).send({ isActive: false }),
    ],
  ])('gets the answer only after that booking: %s', async (_what, save) => {
    const { events, body } = await saveDuringBooking(save);

    expect(events[0]).toBe('rival gives up');
    expect(events.slice(1).sort()).toEqual(['booked 201', 'saved 200']);
    expect(body.totalAmount).toBe(100_000);
  });
});
