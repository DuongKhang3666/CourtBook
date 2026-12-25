import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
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
  untilWaiting,
  withLockedCourt,
} from './helpers';
import { callIpn, createUnpaid, signedQuery, vnpayEnv } from './vnpay-helpers';

// The owner and the customers act on the same court at the same moment. Like payment-races.spec.ts:
// many rounds, two servers, and afterwards the database must make sense whoever came first.

jest.setTimeout(170_000);

const ROUNDS = 15;
const HOUR = 60 * 60_000;

let container: StartedPostgreSqlContainer;
let app: TestApp;
let secondApp: TestApp;
let other: PrismaClient;
let prisma: PrismaService;
let owner: { id: string; cookie: string };
let courtId: string;
let customer: Customer;
let rivals: Customer[];

beforeAll(async () => {
  container = await startPostgres();
  const url = container.getConnectionUri();
  app = await createTestApp(url, { env: vnpayEnv });
  secondApp = await createTestApp(url, { env: vnpayEnv });
  await Promise.all([app.listen(0), secondApp.listen(0)]);
  other = newClient(url);
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  courtId = (await createVenue(app, owner.id)).courts[0]!.id;
  [customer, ...rivals] = (await createCustomers(app, 9)) as [Customer, ...Customer[]];
}, 180_000);

afterEach(async () => {
  jest.useRealTimers();
  await clear();
});

afterAll(async () => {
  await other?.$disconnect();
  await Promise.all([app?.close(), secondApp?.close()]);
  await container?.stop();
});

const date = dateIn(2);
/** 18:00-19:00 */
const range = { date, startMinute: 1080, endMinute: 1140 };
const start = instantOf(date, 1080);
const end = instantOf(date, 1140);

async function clear() {
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
}

/** Each round says who won. The totals are printed, to show that both sides had a chance. */
async function repeat(round: (number: number) => Promise<string>) {
  const results: Record<string, number> = {};
  for (let number = 0; number < ROUNDS; number++) {
    const result = await round(number);
    results[result] = (results[result] ?? 0) + 1;
    await clear();
  }
  process.stdout.write(`${expect.getState().currentTestName}: ${JSON.stringify(results)}\n`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Gives one side a head start in the first rounds and the other side in the last ones. */
const race = <A, B>(number: number, a: () => PromiseLike<A>, b: () => PromiseLike<B>) =>
  Promise.all([
    sleep(Math.max(0, number - 7) * 4).then(a),
    sleep(Math.max(0, 7 - number) * 4).then(b),
  ]);

const walkIn = (server: TestApp, cookie = owner.cookie) =>
  api(server, cookie)
    .post(`owner/courts/${courtId}/walk-ins`)
    .send({ ...range, customerName: 'Anh Tư' });
const block = (server: TestApp, startMinute: number, endMinute: number, cookie = owner.cookie) =>
  api(server, cookie).post(`owner/courts/${courtId}/blocks`).send({ date, startMinute, endMinute });
const cancel = (server: TestApp, id: string, cookie: string) =>
  api(server, cookie).post(`bookings/${id}/cancel`);
const noShow = (server: TestApp, id: string, cookie: string) =>
  api(server, cookie).post(`owner/bookings/${id}/no-show`);
const unpaid = (overrides: Parameters<typeof createUnpaid>[3] = {}) =>
  createUnpaid(app, { courtId, userId: customer.id }, date, overrides);
const ipn = (server: TestApp, txnRef: string) =>
  callIpn(server, signedQuery({ vnp_TxnRef: txnRef }));

/** A confirmed booking with a paid deposit of 48.000. */
async function paid() {
  const created = await unpaid({ status: 'CONFIRMED' });
  await prisma.payment.update({
    where: { id: created.payment.id },
    data: { status: 'SUCCESS', paidAt: new Date() },
  });
  return created.booking;
}

async function stateOf(bookingId: string) {
  const { status, payments } = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { payments: true },
  });
  return [status, ...payments.map((payment) => `${payment.status} ${payment.refundAmount}`)];
}

it('sells an hour once, at the counter or online', () =>
  repeat(async (number) => {
    const [counter, online] = await race(
      number,
      () => Promise.all([walkIn(app), walkIn(secondApp)]),
      () =>
        Promise.all(
          rivals.map((rival, index) =>
            book(index % 2 ? app : secondApp, rival, { courtId, ...range }),
          ),
        ),
    );
    expect(countAnswers([...counter, ...online])).toEqual({
      '201': 1,
      '409 SLOT_TAKEN': rivals.length + 1,
    });
    const [winner, ...others] = await prisma.booking.findMany();
    expect(others).toEqual([]);
    return winner!.source;
  }));

it('blocks an evening only when nobody has booked a part of it', () =>
  repeat(async (number) => {
    const [blocked, booked] = await race(
      number,
      () => block(app, 1020, 1260),
      // Four different hours, so that all of them could succeed
      () =>
        Promise.all(
          [1020, 1080, 1140, 1200].map((startMinute, index) =>
            book(index % 2 ? app : secondApp, rivals[index]!, {
              courtId,
              date,
              startMinute,
              endMinute: startMinute + 60,
            }),
          ),
        ),
    );
    const sold = booked.filter(({ status }) => status === 201).length;
    expect(await prisma.booking.count()).toBe(blocked.status === 201 ? 1 : sold);
    if (blocked.status === 201) {
      expect(countAnswers(booked)).toEqual({ '409 SLOT_TAKEN': 4 });
      return 'blocked';
    }
    expect(blocked.body.code).toBe('SLOT_TAKEN');
    expect(sold).toBeGreaterThan(0);
    return 'booked';
  }));

it('never blocks the rest of a game that is being written down', async () => {
  // 18:05, and somebody plays since 18:00
  freezeTime(new Date(start.getTime() + 5 * 60_000));
  const cookie = await cookieFor(app, owner.id);
  await repeat(async (number) => {
    const answers = await race(
      number,
      () => walkIn(app, cookie),
      () => block(secondApp, 1110, 1200, cookie),
    );
    expect(countAnswers(answers)).toEqual({ '201': 1, '409 SLOT_TAKEN': 1 });
    const [winner, ...others] = await prisma.booking.findMany();
    expect(others).toEqual([]);
    return winner!.source;
  });
});

it('gives the hour to the counter or to a late payment, never to both', () =>
  repeat(async (number) => {
    const { booking, payment } = await unpaid({
      status: number % 2 ? 'EXPIRED' : 'PENDING_PAYMENT',
      holdExpiresAt: new Date(Date.now() - 1),
    });
    const [counter, answer] = await race(
      number,
      () => walkIn(app),
      () => ipn(secondApp, payment.txnRef),
    );
    expect(answer.body.RspCode).toBe('00');
    if (counter.status === 201) {
      expect(await stateOf(booking.id)).toEqual(['EXPIRED', 'REFUND_PENDING 48000']);
      return 'counter';
    }
    expect(counter.body.code).toBe('SLOT_TAKEN');
    expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
    return 'late payment';
  }));

it('refunds a payment in full, or keeps the booking, when the owner cancels meanwhile', () =>
  repeat(async (number) => {
    const { booking, payment } = await unpaid();
    const [cancelled, answer] = await race(
      number,
      () => cancel(app, booking.id, owner.cookie),
      () => ipn(secondApp, payment.txnRef),
    );
    expect(answer.body.RspCode).toBe('00');
    if (cancelled.status === 200) {
      expect(await stateOf(booking.id)).toEqual(['CANCELLED', 'REFUND_PENDING 48000']);
      return 'cancelled after the payment';
    }
    // Too early: the customer was still paying
    expect(cancelled.body.code).toBe('INVALID_STATUS');
    expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
    return 'refused before the payment';
  }));

it('refunds once when the owner and the customer cancel together', async () => {
  // The customer would get 50% now, the owner has to give 100%
  freezeTime(new Date(start.getTime() - 7 * HOUR));
  const ownerCookie = await cookieFor(app, owner.id);
  const customerCookie = await cookieFor(app, customer.id);
  await repeat(async (number) => {
    const booking = await paid();
    const answers = await race(
      number,
      () => cancel(app, booking.id, ownerCookie),
      () => cancel(secondApp, booking.id, customerCookie),
    );
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const [status, payment] = await stateOf(booking.id);
    expect(status).toBe('CANCELLED');
    // The amount fits to whoever is written down, and both are told the same
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    const byOwner = row.cancelledById === owner.id;
    expect(row.cancelledById).toBe(byOwner ? owner.id : customer.id);
    expect(payment).toBe(byOwner ? 'REFUND_PENDING 48000' : 'REFUND_PENDING 24000');
    for (const { body } of answers) {
      expect(`${body.payments[0].status} ${body.payments[0].refundAmount}`).toBe(payment);
      expect(body.cancelledBy).toBe(byOwner ? 'OWNER' : 'CUSTOMER');
    }
    return payment!;
  });
});

describe('around the start of the game', () => {
  // Never both: before the start only cancelling is possible, from the start on only the no-show
  it.each([
    ['one millisecond before it', -1, ['CANCELLED', 'REFUND_PENDING 48000'], [200, 409]],
    ['at the start', 0, ['NO_SHOW', 'SUCCESS 0'], [409, 200]],
  ] as const)('a cancellation meets a no-show %s', async (_name, ms, state, statuses) => {
    freezeTime(new Date(start.getTime() + ms));
    const cookie = await cookieFor(app, owner.id);
    await repeat(async (number) => {
      const booking = await paid();
      const answers = await race(
        number,
        () => cancel(app, booking.id, cookie),
        () => noShow(secondApp, booking.id, cookie),
      );
      expect(answers.map(({ status }) => status)).toEqual(statuses);
      expect(await stateOf(booking.id)).toEqual(state);
      return state[0];
    });
  });

  // Both requests wait for the court, and the game starts meanwhile
  it('decides with the time after waiting for the lock', async () => {
    const booking = await paid();
    freezeTime(new Date(start.getTime() - 1));
    const cookie = await cookieFor(app, owner.id);
    const { answers } = await withLockedCourt(other, courtId, async () => {
      const waiting = [cancel(app, booking.id, cookie), noShow(app, booking.id, cookie)].map(
        (request) => request.then((response) => response),
      );
      await untilWaiting(prisma, 2);
      jest.setSystemTime(start);
      return { answers: waiting };
    });
    const [cancelled, marked] = await Promise.all(answers);
    expect(cancelled!.body.code).toBe('BOOKING_STARTED');
    expect(marked!.status).toBe(200);
    expect(await stateOf(booking.id)).toEqual(['NO_SHOW', 'SUCCESS 0']);
  });
});

it('sees that the court was switched off while the owner waited for it', async () => {
  const { answers } = await withLockedCourt(other, courtId, async (tx) => {
    const waiting = [walkIn(app), block(secondApp, 1140, 1200)].map((request) =>
      request.then((response) => response),
    );
    await untilWaiting(prisma, 2);
    await tx.court.update({ where: { id: courtId }, data: { isActive: false } });
    return { answers: waiting };
  });
  const codes = (await Promise.all(answers)).map(({ body }) => body.code);
  await prisma.court.update({ where: { id: courtId }, data: { isActive: true } });
  expect(codes).toEqual(['COURT_UNAVAILABLE', 'COURT_UNAVAILABLE']);
});

it('keeps a no-show when the job completes the same booking at the same time', async () => {
  freezeTime(end);
  const cookie = await cookieFor(app, owner.id);
  await repeat(async (number) => {
    const booking = await paid();
    const [marked, { completed }] = await race(
      number,
      () => noShow(app, booking.id, cookie),
      () => secondApp.get(BookingStatusJob).run(),
    );
    expect(marked.status).toBe(200);
    expect(await stateOf(booking.id)).toEqual(['NO_SHOW', 'SUCCESS 0']);
    // The next run must not turn it back
    await app.get(BookingStatusJob).run();
    expect(await stateOf(booking.id)).toEqual(['NO_SHOW', 'SUCCESS 0']);
    return completed ? 'job first' : 'no-show first';
  });
});

// A deadlock is repaired by running the transaction again, so no answer above would show it
it('never needed PostgreSQL to resolve a deadlock', async () => {
  await sleep(1_500); // the counter is updated at most once a second
  const [row] = await prisma.$queryRaw<{ deadlocks: number }[]>`
    SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`;
  expect(row!.deadlocks).toBe(0);
});
