import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import {
  book,
  countAnswers,
  createCustomers,
  type Customer,
  newClient,
  untilWaiting,
} from '../booking/helpers';
import { allWeek, api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { brokenRules, fakeVnpay, reportOf, sendIpn } from './payment-helpers';
import { randomFrom } from './random';

// Money races through HTTP on two servers. After each round the database is asked in SQL whether a
// rule about the money is broken (`brokenRules`): the answers of the API alone could hide it.

jest.setTimeout(300_000);

const ROUNDS = 20;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let container: StartedPostgreSqlContainer;
let servers: [TestApp, TestApp];
let prisma: PrismaService;
/** Its transactions stand for somebody who is still busy. */
let other: PrismaClient;
let courtId: string;
let customers: Customer[];

beforeAll(async () => {
  container = await startPostgres();
  const url = container.getConnectionUri();
  servers = [
    await createTestApp(url, { env: fakeVnpay }),
    await createTestApp(url, { env: fakeVnpay }),
  ];
  await Promise.all(servers.map((server) => server.listen(0)));
  other = newClient(url);
  prisma = servers[0].get(PrismaService);
  const owner = await signUp(servers[0], 'owner@example.test', 'OWNER');
  const venue = await createVenue(servers[0], owner.id, {
    openMinute: 0,
    closeMinute: 1440,
    courts: [{ rules: allWeek(0, 1440, 100_000) }],
  });
  courtId = venue.courts[0]!.id;
  customers = await createCustomers(servers[0], 12);
}, 180_000);

afterEach(clear);

afterAll(async () => {
  await other?.$disconnect();
  await Promise.all((servers ?? []).map((server) => server.close()));
  await container?.stop();
});

async function clear() {
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
}

const TOMORROW = instantOf(dateIn(2), 1080);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let sequence = 0;

/** An unpaid hold of one hour from `startAt`, with `attempts` payments that VNPay may report. */
async function unpaid({
  startAt = TOMORROW,
  holdMs = 10 * MINUTE,
  attempts = 1,
  customer = customers[0]!,
} = {}) {
  const number = ++sequence;
  return prisma.booking.create({
    data: {
      code: `RACE${number}`,
      courtId,
      userId: customer.id,
      createdById: customer.id,
      source: 'ONLINE',
      status: 'PENDING_PAYMENT',
      startAt,
      endAt: new Date(startAt.getTime() + HOUR),
      totalAmount: 100_000,
      depositAmount: 30_000,
      holdExpiresAt: new Date(Date.now() + holdMs),
      payments: {
        create: Array.from({ length: attempts }, (_, index) => ({
          txnRef: `RACE${number}-${index}`,
          amount: 30_000,
        })),
      },
    },
    include: { payments: { orderBy: { txnRef: 'asc' } } },
  });
}
type Unpaid = Awaited<ReturnType<typeof unpaid>>;

/** VNPay reports that a payment succeeded. Returns the RspCode. */
const pay = (payment: { txnRef: string; amount: number }, server: number) =>
  sendIpn(servers[server % 2]!, reportOf(payment)).then(({ status, body }) => {
    expect(status).toBe(200);
    return body.RspCode as string;
  });

/** VNPay reports a failure (24), or that it was paid but looks like fraud (07, or 00 with 07). */
const reportAs = (vnpCode: '24' | '07' | '00', txnRef: string, server: number) =>
  sendIpn(
    servers[server % 2]!,
    reportOf({ txnRef, amount: 30_000, vnpCode, vnpStatus: '07' }),
  ).then(({ body }) => body.RspCode as string);

const cancel = (booking: { id: string }, server: number, customer = customers[0]!) =>
  api(servers[server % 2]!, customer.cookie)
    .post(`bookings/${booking.id}/cancel`)
    .then((response) => response);

const stateOf = async ({ id }: { id: string }) => {
  const row = await prisma.booking.findUniqueOrThrow({
    where: { id },
    include: { payments: { orderBy: { txnRef: 'asc' } } },
  });
  return [row.status, ...row.payments.map((p) => `${p.status} ${p.refundAmount}`)].join(', ');
};

/** Runs `round` many times on an empty table and counts how the race ended. */
async function repeat(round: (number: number) => Promise<string>) {
  const endings: Record<string, number> = {};
  for (let number = 0; number < ROUNDS; number++) {
    await clear();
    const ending = await round(number);
    expect(await brokenRules(prisma)).toEqual([]);
    endings[ending] = (endings[ending] ?? 0) + 1;
  }
  process.stdout.write(`${expect.getState().currentTestName}: ${JSON.stringify(endings)}\n`);
}

/** Who gets a head start of a few milliseconds changes from round to round. */
const headStart = (number: number) => ({
  first: () => sleep(Math.max(0, number - ROUNDS / 2) * 2),
  second: () => sleep(Math.max(0, ROUNDS / 2 - number) * 2),
});

/** A start on a half hour, at least `hours` from now and at most half an hour more. */
const startIn = (hours: number) =>
  new Date(Math.ceil((Date.now() + hours * HOUR) / (30 * MINUTE)) * 30 * MINUTE);

describe('a payment and a cancellation at the same moment', () => {
  // [hours before the start, refund when the payment comes first]. The other way round the money
  // arrives for a booking that no longer exists, so all of it goes back.
  it.each([
    [30, 'REFUND_PENDING 30000'],
    [10, 'REFUND_PENDING 15000'],
    [3, 'SUCCESS 0'],
  ])('%d hours before the start', (hours, refund) =>
    repeat(async (number) => {
      const booking = await unpaid({ startAt: startIn(hours) });
      const { first, second } = headStart(number);
      const [code, answer] = await Promise.all([
        first().then(() => pay(booking.payments[0]!, number)),
        second().then(() => cancel(booking, number + 1)),
      ]);
      expect([code, answer.status]).toEqual(['00', 200]);

      const state = await stateOf(booking);
      // The answer of the cancellation shows which of the two came first
      const wasPaid = answer.body.payments[0].status !== 'PENDING';
      expect(state).toBe(`CANCELLED, ${wasPaid ? refund : 'REFUND_PENDING 30000'}`);
      return wasPaid ? 'paid first' : 'cancelled first';
    }),
  );

  it('with two payments for the booking, and every call sent twice', () =>
    repeat(async (number) => {
      const booking = await unpaid({ startAt: startIn(10), attempts: 2 });
      const [one, two] = booking.payments as [Unpaid['payments'][0], Unpaid['payments'][0]];
      const { first, second } = headStart(number);
      const [codes, answers] = await Promise.all([
        first().then(() => Promise.all([pay(one, 0), pay(two, 1), pay(one, 1), pay(two, 0)])),
        second().then(() => Promise.all([cancel(booking, 0), cancel(booking, 1)])),
      ]);
      expect(codes.sort()).toEqual(['00', '00', '02', '02']);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);

      const state = await stateOf(booking);
      // At most one of the two was the deposit, and gets half of it back
      const possible = [
        'CANCELLED, REFUND_PENDING 30000, REFUND_PENDING 30000',
        'CANCELLED, REFUND_PENDING 15000, REFUND_PENDING 30000',
        'CANCELLED, REFUND_PENDING 30000, REFUND_PENDING 15000',
      ];
      expect(possible).toContain(state);
      return state;
    }));
});

describe('money for an hour that several people want', () => {
  it('confirms one of three late payments whose hours overlap', () =>
    repeat(async (number) => {
      // Nobody paid in time. 18:00, 18:30 and 18:00 again, each for one hour.
      const bookings = [];
      for (const [index, minutes] of [0, 30, 0].entries()) {
        const booking = await unpaid({
          startAt: new Date(TOMORROW.getTime() + minutes * MINUTE),
          customer: customers[index]!,
          holdMs: -1,
        });
        // The constraint allows the next one only after this one is stored as over
        await prisma.booking.update({ where: { id: booking.id }, data: { status: 'EXPIRED' } });
        bookings.push(booking);
      }
      const codes = await Promise.all(
        bookings.map((booking, index) => pay(booking.payments[0]!, number + index)),
      );
      expect(codes).toEqual(['00', '00', '00']);

      const states = await Promise.all(bookings.map(stateOf));
      expect([...states].sort()).toEqual([
        'CONFIRMED, SUCCESS 0',
        'EXPIRED, REFUND_PENDING 30000',
        'EXPIRED, REFUND_PENDING 30000',
      ]);
      return `number ${states.indexOf('CONFIRMED, SUCCESS 0') + 1} won`;
    }));

  it('gives an hour that is being cancelled to at most one of five others', () =>
    repeat(async (number) => {
      const booking = await unpaid();
      expect(await pay(booking.payments[0]!, 0)).toBe('00');
      const { first, second } = headStart(number);
      const range = { courtId, date: dateIn(2), startMinute: 1080, endMinute: 1140 };
      const [cancelled, answers] = await Promise.all([
        first().then(() => cancel(booking, number)),
        second().then(() =>
          Promise.all(
            customers
              .slice(1, 6)
              .map((customer, index) => book(servers[index % 2]!, customer, range)),
          ),
        ),
      ]);
      expect(cancelled.status).toBe(200);
      expect(await stateOf(booking)).toBe('CANCELLED, REFUND_PENDING 30000');
      const counts = countAnswers(answers);
      const sold = counts['201'] ?? 0;
      expect(sold).toBeLessThanOrEqual(1);
      expect(counts).toEqual({ ...(sold && { '201': 1 }), '409 SLOT_TAKEN': 5 - sold });
      return sold ? 'sold again' : 'still free';
    }));
});

describe('VNPay contradicts itself at the same moment', () => {
  it('counts the money, whether the failure comes before or after it', () =>
    repeat(async (number) => {
      const booking = await unpaid();
      const { txnRef } = booking.payments[0]!;
      const { first, second } = headStart(number);
      const [failures, successes] = await Promise.all([
        first().then(() => Promise.all([0, 1].map((server) => reportAs('24', txnRef, server)))),
        second().then(() =>
          Promise.all([0, 1, 0].map((server) => pay(booking.payments[0]!, server))),
        ),
      ]);
      // One of the three successes is processed, whatever the failures did before
      expect(successes.sort()).toEqual(['00', '02', '02']);
      expect(['00,02', '02,02']).toContain(failures.sort().join());
      expect(await stateOf(booking)).toBe('CONFIRMED, SUCCESS 0');
      return failures.includes('00') ? 'failed first' : 'paid first';
    }));

  it('believes the first of "paid" and "paid, but suspected" after a failure', () =>
    repeat(async (number) => {
      const booking = await unpaid();
      const { txnRef } = booking.payments[0]!;
      expect(await reportAs('24', txnRef, 0)).toBe('00');
      const { first, second } = headStart(number);
      const [suspected, paid] = await Promise.all([
        first().then(() => reportAs(number % 2 ? '07' : '00', txnRef, 0)),
        second().then(() => pay(booking.payments[0]!, 1)),
      ]);
      expect([suspected, paid].sort()).toEqual(['00', '02']);
      const state = await stateOf(booking);
      expect(state).toBe(
        paid === '00' ? 'CONFIRMED, SUCCESS 0' : 'PENDING_PAYMENT, REFUND_PENDING 30000',
      );
      return state;
    }));
});

it('lets a customer start no second payment once the first one is saved', () =>
  repeat(async (number) => {
    const booking = await unpaid();
    const { first, second } = headStart(number);
    const [code, link] = await Promise.all([
      first().then(() => pay(booking.payments[0]!, number)),
      second().then(() =>
        api(servers[(number + 1) % 2]!, customers[0]!.cookie)
          .post(`bookings/${booking.id}/payments`)
          .then((response) => response),
      ),
    ]);
    expect(code).toBe('00');
    if (link.status !== 201) {
      expect([link.status, link.body.code]).toEqual([409, 'INVALID_STATUS']);
      return 'no link';
    }
    // The link came first. Paying it as well must not cost the customer anything.
    expect(await pay({ txnRef: link.body.txnRef, amount: 30_000 }, number)).toBe('00');
    expect((await stateOf(booking)).split(', ').sort()).toEqual([
      'CONFIRMED',
      'REFUND_PENDING 30000',
      'SUCCESS 0',
    ]);
    return 'link, paid twice';
  }));

// Everything at once: the pairs above cannot show what three or four different flows do together.
it('keeps every deposit accounted for when all of this happens together', async () => {
  const random = randomFrom(11);
  const endings: Record<string, number> = {};
  const problems: string[] = [];

  for (let round = 0; round < 12; round++) {
    await clear();
    // Eight customers want five overlapping hours. Some holds are over, some end in a moment.
    const bookings: { booking: Unpaid; customer: Customer }[] = [];
    for (const customer of customers.slice(0, 8)) {
      const startAt = new Date(startIn(5 + 24 * random(2)).getTime() + random(5) * 30 * MINUTE);
      const isOver = random(2) === 0;
      const holdMs = isOver ? -1 : random(3) === 0 ? 40 : 10 * MINUTE;
      const booking = await unpaid({ startAt, customer, holdMs, attempts: 1 + random(2) }).catch(
        () => undefined, // the hour is taken by one of the holds before
      );
      if (!booking) continue;
      if (isOver) {
        await prisma.booking.update({ where: { id: booking.id }, data: { status: 'EXPIRED' } });
      }
      bookings.push({ booking, customer });
    }
    expect(bookings.length).toBeGreaterThan(1);

    const paid = new Set<string>();
    const calls: (() => Promise<unknown>)[] = [];
    for (const { booking, customer } of bookings) {
      for (const payment of booking.payments) {
        if (random(3) === 0) {
          calls.push(async () => {
            const code = await reportAs('24', payment.txnRef, random(2));
            if (!['00', '02'].includes(code)) problems.push(`failure answered ${code}`);
          });
        }
        if (random(5) === 0) continue; // the customer gave up
        paid.add(payment.txnRef);
        // VNPay may repeat itself, also to the other server
        for (let times = 0; times <= random(2); times++) {
          calls.push(async () => {
            const code = await pay(payment, times);
            if (!['00', '02'].includes(code)) problems.push(`IPN answered ${code}`);
          });
        }
      }
      if (random(2) === 0) {
        calls.push(async () => {
          const { status, body } = await cancel(booking, random(2), customer);
          if (status !== 200 && body.code !== 'INVALID_STATUS') problems.push(`cancel ${status}`);
        });
      }
    }
    for (const customer of customers.slice(8)) {
      const startAt = startIn(5 + 24 * random(2));
      const minute = (startAt.getTime() - instantOf(dateIn(0, startAt), 0).getTime()) / MINUTE;
      if (minute > 1380) continue; // one hour must fit into the day
      const range = {
        courtId,
        date: dateIn(0, startAt),
        startMinute: minute,
        endMinute: minute + 60,
      };
      calls.push(async () => {
        const { status, body } = await book(servers[random(2)]!, customer, range);
        if (status !== 201 && body.code !== 'SLOT_TAKEN') problems.push(`book ${status}`);
      });
    }
    calls.push(...servers.map((server) => () => server.get(BookingStatusJob).run()));

    // In a random order, spread over 60 milliseconds
    await Promise.all(calls.map((call) => sleep(random(60)).then(call)));

    expect(await brokenRules(prisma)).toEqual([]);
    const rows = await prisma.payment.findMany({ include: { booking: true } });
    // Whatever happened: money that arrived is on record, and money that did not is not
    expect(new Set(rows.filter((row) => row.paidAt).map((row) => row.txnRef))).toEqual(paid);
    for (const row of rows) {
      const ending = `${row.booking.status} ${row.status} ${row.refundAmount}`;
      endings[ending] = (endings[ending] ?? 0) + 1;
    }
  }
  process.stdout.write(`all together: ${JSON.stringify(endings)}\n`);
  expect(problems).toEqual([]);
});

// The races above depend on luck. Here somebody holds a lock, so that the order is certain.
describe('while the booking is locked', () => {
  /** Runs `act` while the row of the booking is locked, and `change` before the lock ends. */
  async function whileLocked<T>(
    booking: Unpaid,
    act: () => Promise<T>,
    change: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<unknown>,
  ) {
    const { waiting } = await other.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE`;
        const waiting = act();
        await untilWaiting(prisma);
        await change(tx);
        return { waiting };
      },
      { timeout: 30_000 },
    );
    return waiting;
  }

  it('makes no payment link for a booking that was cancelled meanwhile', async () => {
    const booking = await unpaid();
    const link = await whileLocked(
      booking,
      () =>
        api(servers[0], customers[0]!.cookie)
          .post(`bookings/${booking.id}/payments`)
          .then((response) => response),
      (tx) =>
        tx.booking.update({
          where: { id: booking.id },
          data: { status: 'CANCELLED', cancelledAt: new Date() },
        }),
    );
    expect([link.status, link.body.code]).toEqual([409, 'INVALID_STATUS']);
    expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
  });

  it('refunds a payment when the booking was cancelled meanwhile', async () => {
    const booking = await unpaid();
    const code = await whileLocked(
      booking,
      () => pay(booking.payments[0]!, 0),
      (tx) =>
        tx.booking.update({
          where: { id: booking.id },
          data: { status: 'CANCELLED', cancelledAt: new Date() },
        }),
    );
    expect(code).toBe('00');
    expect(await stateOf(booking)).toBe('CANCELLED, REFUND_PENDING 30000');
  });
});

// PostgreSQL ends a deadlock by itself and the app tries again, so no answer above would show it
it('needed no help of PostgreSQL to end a deadlock', async () => {
  await sleep(1_500); // the counter is updated at most once a second
  const [row] = await prisma.$queryRaw<{ deadlocks: number }[]>`
    SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`;
  expect(row!.deadlocks).toBe(0);
});
