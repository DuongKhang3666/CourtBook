import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { AppException } from '../../src/common/errors/app.exception';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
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
  countAnswers,
  createCustomers,
  type Customer,
  newClient,
  type Range,
  untilWaiting,
  withLockedCourt,
} from './helpers';

// Everything goes through HTTP, like real customers. Each test expects exact answers: a single 500
// fails it.

jest.setTimeout(120_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let other: PrismaClient;
let owner: { id: string; cookie: string };

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  // One server for all requests. Otherwise supertest starts and stops one per request.
  await app.listen(0);
  prisma = app.get(PrismaService);
  other = newClient(container.getConnectionUri());
  owner = await signUp(app, 'owner@example.test', 'OWNER');
}, 180_000);

afterAll(async () => {
  await other?.$disconnect();
  await app?.close();
  await container?.stop();
});

const tomorrow = dateIn(1);

/** Courts open 17:00-21:00 at 100.000/hour. */
const newCourts = async (count: number) =>
  (await createVenue(app, owner.id, { courts: Array(count).fill({}) })).courts.map(
    (court) => court.id,
  );

/** Everyone presses the button at the same time. */
const all = (requests: [Customer, Range][]) =>
  Promise.all(requests.map(([customer, range]) => book(app, customer, range)));

it('sells one slot to exactly 1 of 100 customers, 5 times in a row', async () => {
  const [courtId] = (await newCourts(1)) as [string];
  const customers = await createCustomers(app, 100);
  const times: number[] = [];

  for (let round = 1; round <= 5; round++) {
    const range = { courtId, date: dateIn(round), startMinute: 1080, endMinute: 1140 };
    // The holds of the round before would count towards the limit of 2
    await prisma.booking.updateMany({ data: { status: 'CONFIRMED' } });

    const start = performance.now();
    const answers = await all(customers.map((customer) => [customer, range]));
    times.push(Math.round(performance.now() - start));

    expect(countAnswers(answers)).toEqual({ '201': 1, '409 SLOT_TAKEN': 99 });
  }
  expect(await prisma.booking.count({ where: { courtId } })).toBe(5);
  console.log(`100 customers for one slot, milliseconds per round: ${times.join(', ')}`);
});

it('sells neighbouring hours to two customers at the same time', async () => {
  const courts = await newCourts(5);
  const [first, second] = (await createCustomers(app, 2)) as [Customer, Customer];

  for (const courtId of courts) {
    const evening = { courtId, date: tomorrow, startMinute: 1080, endMinute: 1140 };
    const answers = await all([
      [first, evening],
      [second, { ...evening, startMinute: 1140, endMinute: 1200 }],
    ]);
    expect(countAnswers(answers)).toEqual({ '201': 2 });
    await prisma.booking.updateMany({ data: { status: 'CONFIRMED' } });
  }
});

it('fills 4 courts with 100 requests that overlap in every possible way', async () => {
  const courts = await newCourts(4);
  const customers = await createCustomers(app, 100);
  const requests = customers.map((customer, index): [Customer, Range] => {
    // 1 to 4 hours, starting anywhere it still fits. 7 and 5 mix the lengths and the starts.
    const length = 60 + (index % 7) * 30;
    const starts = (240 - length) / 30 + 1;
    const startMinute = 1020 + ((index * 5) % starts) * 30;
    const courtId = courts[index % 4]!;
    return [customer, { courtId, date: tomorrow, startMinute, endMinute: startMinute + length }];
  });

  const answers = await all(requests);

  const accepted = requests.filter((_, index) => answers[index]!.status === 201);
  const refused = requests.filter((_, index) => answers[index]!.status !== 201);
  expect(countAnswers(answers)).toEqual({
    '201': accepted.length,
    '409 SLOT_TAKEN': 100 - accepted.length,
  });
  const overlap = ([, a]: [Customer, Range], [, b]: [Customer, Range]) =>
    a.courtId === b.courtId && a.startMinute < b.endMinute && a.endMinute > b.startMinute;
  // No two winners overlap, and nobody was refused without a winner in the way
  expect(accepted.filter((a) => accepted.some((b) => a !== b && overlap(a, b)))).toEqual([]);
  expect(refused.filter((a) => !accepted.some((b) => overlap(a, b)))).toEqual([]);
  expect(await prisma.booking.count({ where: { courtId: { in: courts } } })).toBe(accepted.length);
});

it('gives one customer at most 2 holds out of 20 requests for different courts', async () => {
  const courts = await newCourts(20);
  const [customer] = (await createCustomers(app, 1)) as [Customer];

  const answers = await all(
    courts.map((courtId) => [
      customer,
      { courtId, date: tomorrow, startMinute: 1080, endMinute: 1140 },
    ]),
  );

  expect(countAnswers(answers)).toEqual({ '201': 2, '409 PENDING_LIMIT_REACHED': 18 });
  expect(await prisma.booking.count({ where: { userId: customer.id } })).toBe(2);
});

it('sells expired holds again while the job clears them too', async () => {
  const courts = await newCourts(10);
  const customers = await createCustomers(app, 101);
  const [absent] = customers.splice(0, 1) as [Customer];
  const job = app.get(BookingStatusJob);

  for (let round = 1; round <= 3; round++) {
    const date = dateIn(round);
    // Four holds in a row on each court. Every request needs the room of at least two of them.
    for (const courtId of courts) {
      for (const start of [1020, 1080, 1140, 1200]) {
        await createBooking(app, { courtId, userId: absent.id }, date, start, start + 60, {
          status: 'PENDING_PAYMENT',
          holdExpiresAt: new Date(Date.now() - 1),
        });
      }
    }
    let done = false;
    const runJobs = async () => {
      let expired = 0;
      while (!done) expired += (await job.run()).expired;
      return expired;
    };
    const jobs = [runJobs(), runJobs()];

    const answers = await all(
      customers.map((customer, index) => {
        const startMinute = 1050 + (index % 3) * 30;
        const courtId = courts[index % 10]!;
        return [customer, { courtId, date, startMinute, endMinute: startMinute + 90 }];
      }),
    );
    done = true;
    await Promise.all(jobs);

    // All ranges of a court share 18:30-19:00, so each court is sold once
    expect(countAnswers(answers)).toEqual({ '201': 10, '409 SLOT_TAKEN': 90 });
    await job.run();
    expect(
      await prisma.booking.groupBy({
        by: ['status'],
        where: { userId: absent.id, startAt: { gte: new Date(`${date}T00:00:00+07:00`) } },
        _count: true,
      }),
    ).toEqual([{ status: 'EXPIRED', _count: 40 }]);
    await prisma.booking.updateMany({
      where: { status: 'PENDING_PAYMENT' },
      data: { status: 'CONFIRMED' },
    });
  }
});

it('uses one price list for the whole booking while the owner keeps changing it', async () => {
  const [courtId] = (await newCourts(1)) as [string];
  const customers = await createCustomers(app, 28);
  // 18:00-20:00 crosses both rules of a list: 200.000 or 700.000, any other total is a mix
  const lists = [
    [...allWeek(1020, 1140, 100_000), ...allWeek(1140, 1260, 100_000)],
    [...allWeek(1020, 1140, 300_000), ...allWeek(1140, 1260, 400_000)],
  ];
  let done = false;
  const keepChanging = async () => {
    for (let index = 0; !done; index++) {
      await api(app, owner.cookie)
        .put(`owner/courts/${courtId}/price-rules`)
        .send({ rules: lists[index % 2] })
        .expect(200);
    }
  };
  const changes = keepChanging();

  const answers = [];
  for (let index = 0; index < 28; index += 2) {
    // Two at once, on different days, so that both are accepted
    answers.push(
      ...(await all(
        [0, 1].map((offset) => [
          customers[index + offset]!,
          {
            courtId,
            date: dateIn(1 + ((index + offset) % 14)),
            startMinute: 1080,
            endMinute: 1200,
          },
        ]),
      )),
    );
    if (index === 12) await prisma.booking.deleteMany({ where: { courtId } });
  }
  done = true;
  await changes;

  expect(countAnswers(answers)).toEqual({ '201': 28 });
  const amounts = answers.map(({ body }) => `${body.totalAmount}/${body.depositAmount}`);
  for (const amount of amounts) expect(['200000/60000', '700000/350000']).toContain(amount);
});

// Not through HTTP: the check of the cookie needs a connection too, and it does not answer 503 when
// there is none.
it('answers 503, not 500, when the queue is too long, and works again afterwards', async () => {
  const [courtId] = (await newCourts(1)) as [string];
  const customers = await createCustomers(app, 15);
  const range = { courtId, date: tomorrow, startMinute: 1080, endMinute: 1140 };
  const service = app.get(BookingsService);
  const answerOf = (customer: Customer) =>
    service.create(customer, range).then(
      () => 201,
      (error: unknown) => (error instanceof AppException ? error.getStatus() : error),
    );

  let answers!: Promise<unknown[]>;
  await withLockedCourt(other, courtId, async () => {
    answers = Promise.all(customers.map(answerOf));
    // The API has 10 connections. All of them wait for this court, so 5 customers get none.
    await untilWaiting(other, 10);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  });

  expect((await answers).sort()).toEqual([201, ...Array(9).fill(409), ...Array(5).fill(503)]);
  await book(app, customers[0]!, { ...range, startMinute: 1140, endMinute: 1200 }).expect(201);
});
