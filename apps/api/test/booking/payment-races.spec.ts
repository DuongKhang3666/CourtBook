import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  book,
  countAnswers,
  createCustomers,
  type Customer,
  newClient,
  untilWaiting,
  withLockedCourt,
} from './helpers';
import { addPayment, callIpn, createUnpaid, signedQuery, vnpayEnv } from './vnpay-helpers';

// Things that happen to one booking at the same moment. Every race runs many times, and half of
// the calls go to a second server on the same database. Whoever wins, the money and the booking
// must fit together afterwards, and nobody may see an error.

jest.setTimeout(170_000);

const ROUNDS = 15;

let container: StartedPostgreSqlContainer;
let app: TestApp;
let secondApp: TestApp;
let other: PrismaClient;
let prisma: PrismaService;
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
  const owner = await signUp(app, 'owner@example.test', 'OWNER');
  courtId = (await createVenue(app, owner.id)).courts[0]!.id;
  [customer, ...rivals] = (await createCustomers(app, 11)) as [Customer, ...Customer[]];
}, 180_000);

afterEach(async () => {
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
});

afterAll(async () => {
  await other?.$disconnect();
  await Promise.all([app?.close(), secondApp?.close()]);
  await container?.stop();
});

const date = dateIn(2);
const range = () => ({ courtId, date, startMinute: 1080, endMinute: 1140 });
const unpaid = (overrides: Parameters<typeof createUnpaid>[3] = {}) =>
  createUnpaid(app, { courtId, userId: customer.id }, date, overrides);
const ipn = (txnRef: string, server = app) => callIpn(server, signedQuery({ vnp_TxnRef: txnRef }));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = ({ body }: { body: { RspCode?: string } }) => body.RspCode;

async function stateOf(bookingId: string) {
  const { status, payments } = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { payments: { orderBy: { txnRef: 'asc' } } },
  });
  return [status, ...payments.map((payment) => `${payment.status} ${payment.refundAmount}`)];
}

async function repeat(round: (number: number) => Promise<void>) {
  for (let number = 0; number < ROUNDS; number++) {
    await round(number);
    // The next round uses the same hour
    await prisma.booking.updateMany({ data: { status: 'CANCELLED' } });
  }
}

it('processes the same call once, however many arrive together', () =>
  repeat(async () => {
    const { booking, payment } = await unpaid();
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, index) => ipn(payment.txnRef, index % 2 ? app : secondApp)),
    );
    expect(answers.map(codeOf).sort()).toEqual(['00', '02', '02', '02', '02', '02']);
    expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
  }));

it('keeps one of two payments for the same booking and refunds the other', () =>
  repeat(async () => {
    const { booking, payment } = await unpaid();
    const second = await addPayment(app, booking);
    const answers = await Promise.all([ipn(payment.txnRef), ipn(second.txnRef, secondApp)]);
    expect(answers.map(codeOf)).toEqual(['00', '00']);
    const [status, ...payments] = await stateOf(booking.id);
    expect(status).toBe('CONFIRMED');
    expect(payments.sort()).toEqual(['REFUND_PENDING 48000', 'SUCCESS 0']);
  }));

it('refunds in full when a payment meets a cancellation', () =>
  repeat(async (number) => {
    const { booking, payment } = await unpaid();
    const cancel = () => api(secondApp, customer.cookie).post(`bookings/${booking.id}/cancel`);
    // supertest sends a request when it is awaited, so the order of the two is swapped each round
    const calls = [ipn(payment.txnRef), cancel()];
    const answers = await Promise.all(number % 2 ? calls : calls.reverse());
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    // Two days before the start both orders give back 100%
    expect(await stateOf(booking.id)).toEqual(['CANCELLED', 'REFUND_PENDING 48000']);
  }));

it('cancels once when the button is pressed many times', () =>
  repeat(async () => {
    const { booking, payment } = await unpaid();
    await ipn(payment.txnRef);
    const answers = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        api(index % 2 ? app : secondApp, customer.cookie)
          .post(`bookings/${booking.id}/cancel`)
          .send({ reason: `Lần ${index}` }),
      ),
    );
    expect(countAnswers(answers)).toEqual({ '200': 5 });
    // All of them describe the same, first cancellation
    expect(
      new Set(answers.map(({ body }) => `${body.cancelReason} ${body.cancelledAt}`)).size,
    ).toBe(1);
    expect(await stateOf(booking.id)).toEqual(['CANCELLED', 'REFUND_PENDING 48000']);
  }));

it('gives the slot to either the late payment or the next customer, never to both', async () => {
  const winners: Record<string, number> = {};
  await repeat(async (number) => {
    const { booking, payment } = await unpaid({
      status: number % 2 ? 'EXPIRED' : 'PENDING_PAYMENT',
      holdExpiresAt: new Date(Date.now() - 1),
    });
    // First the customers get a head start, in the last rounds the payment does
    const [answer, answers] = await Promise.all([
      sleep(Math.max(0, 7 - number) * 8).then(() => ipn(payment.txnRef)),
      sleep(Math.max(0, number - 7) * 8).then(() =>
        Promise.all(
          rivals.map((rival, index) => book(index % 2 ? app : secondApp, rival, range())),
        ),
      ),
    ]);
    expect(codeOf(answer)).toBe('00');

    const [status, paymentState] = await stateOf(booking.id);
    const counts = countAnswers(answers);
    if (status === 'CONFIRMED') {
      expect(paymentState).toBe('SUCCESS 0');
      expect(counts).toEqual({ '409 SLOT_TAKEN': rivals.length });
    } else {
      expect([status, paymentState]).toEqual(['EXPIRED', 'REFUND_PENDING 48000']);
      expect(counts).toEqual({ '201': 1, '409 SLOT_TAKEN': rivals.length - 1 });
    }
    winners[status!] = (winners[status!] ?? 0) + 1;
    // The holds of the winners must not count for the next round
    await prisma.booking.updateMany({ data: { status: 'CANCELLED' } });
  });
  // Shows that the race was a race
  process.stdout.write(`late payment against next customers: ${JSON.stringify(winners)}\n`);
});

it('has the same result whether the payment or the job comes first', () =>
  repeat(async () => {
    const { booking, payment } = await unpaid({ holdExpiresAt: new Date(Date.now() - 1) });
    const [answer] = await Promise.all([
      ipn(payment.txnRef),
      app.get(BookingStatusJob).run(),
      secondApp.get(BookingStatusJob).run(),
    ]);
    expect(codeOf(answer)).toBe('00');
    expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
    // Also when the job runs again afterwards
    await app.get(BookingStatusJob).run();
    expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
  }));

// The races above depend on luck. These two hold the court, so that the order is certain.
describe('while somebody else is working on the court', () => {
  it('a late payment waits, and then sees that the slot is gone', async () => {
    const { booking, payment } = await unpaid({ status: 'EXPIRED', holdExpiresAt: new Date() });
    const answer = await withLockedCourt(other, courtId, async (tx) => {
      const waiting = ipn(payment.txnRef).then((response) => response);
      await untilWaiting(prisma);
      await tx.booking.create({
        data: {
          ...{ code: 'RIVAL', courtId, userId: rivals[0]!.id, createdById: rivals[0]!.id },
          ...{ source: 'ONLINE', status: 'CONFIRMED' },
          ...{ startAt: booking.startAt, endAt: booking.endAt },
          ...{ totalAmount: 160_000, depositAmount: 48_000 },
        },
      });
      return { waiting };
    });
    expect(codeOf(await answer.waiting)).toBe('00');
    expect(await stateOf(booking.id)).toEqual(['EXPIRED', 'REFUND_PENDING 48000']);
  });

  it('a cancellation waits, and then refunds the payment that was saved meanwhile', async () => {
    const { booking, payment } = await unpaid();
    const answer = await withLockedCourt(other, courtId, async (tx) => {
      const waiting = api(app, customer.cookie)
        .post(`bookings/${booking.id}/cancel`)
        .then((response) => response);
      await untilWaiting(prisma);
      await tx.booking.update({ where: { id: booking.id }, data: { status: 'CONFIRMED' } });
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'SUCCESS' } });
      return { waiting };
    });
    expect((await answer.waiting).status).toBe(200);
    expect(await stateOf(booking.id)).toEqual(['CANCELLED', 'REFUND_PENDING 48000']);
  });
});

// VNPay said "failed" first, and now it says that the money was taken
describe('a payment that failed before', () => {
  const failed = async (overrides: Parameters<typeof unpaid>[0] = {}) => {
    const created = await unpaid(overrides);
    await prisma.payment.update({
      where: { id: created.payment.id },
      data: { status: 'FAILED', responseCode: '24' },
    });
    return created;
  };
  const isOver = { status: 'EXPIRED', holdExpiresAt: new Date(0) } as const;
  /** Gives one side a head start in the first rounds and the other side in the last ones. */
  const race = <A, B>(number: number, a: () => PromiseLike<A>, b: () => PromiseLike<B>) =>
    Promise.all([
      sleep(Math.max(0, number - 7) * 5).then(a),
      sleep(Math.max(0, 7 - number) * 5).then(b),
    ]);
  const failure = (txnRef: string, server = app) =>
    callIpn(server, signedQuery({ vnp_TxnRef: txnRef, vnp_ResponseCode: '24' }));

  it('is processed once, also when the old failure comes again', () =>
    repeat(async () => {
      const { booking, payment } = await failed();
      const answers = await Promise.all([
        ...[app, secondApp, app].map((server) => ipn(payment.txnRef, server)),
        ...[app, secondApp].map((server) => failure(payment.txnRef, server)),
      ]);
      expect(answers.slice(0, 3).map(codeOf).sort()).toEqual(['00', '02', '02']);
      expect(answers.slice(3).map(codeOf)).toEqual(['02', '02']);
      expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
    }));

  it('is refunded in full when the customer cancels meanwhile', () =>
    repeat(async (number) => {
      const { booking, payment } = await failed();
      const [answer, cancelled] = await race(
        number,
        () => ipn(payment.txnRef),
        () => api(secondApp, customer.cookie).post(`bookings/${booking.id}/cancel`),
      );
      expect([codeOf(answer), cancelled.status]).toEqual(['00', 200]);
      expect(await stateOf(booking.id)).toEqual(['CANCELLED', 'REFUND_PENDING 48000']);
    }));

  it('confirms the booking while the job ends its hold', () =>
    repeat(async (number) => {
      const { booking, payment } = await failed({ holdExpiresAt: new Date(Date.now() - 1) });
      const [answer] = await race(
        number,
        () => ipn(payment.txnRef),
        () => secondApp.get(BookingStatusJob).run(),
      );
      expect(codeOf(answer)).toBe('00');
      expect(await stateOf(booking.id)).toEqual(['CONFIRMED', 'SUCCESS 0']);
    }));

  it('and another attempt never both pay for the booking', () =>
    repeat(async (number) => {
      const { booking, payment } = await failed(number % 2 ? isOver : {});
      const second = await addPayment(app, booking);
      const answers = await race(
        number,
        () => ipn(payment.txnRef),
        () => ipn(second.txnRef, secondApp),
      );
      expect(answers.map(codeOf)).toEqual(['00', '00']);
      const [status, ...payments] = await stateOf(booking.id);
      expect(status).toBe('CONFIRMED');
      expect(payments.sort()).toEqual(['REFUND_PENDING 48000', 'SUCCESS 0']);
    }));

  it('gets the slot, or its money back when the next customer was faster', async () => {
    const winners: Record<string, number> = {};
    await repeat(async (number) => {
      const { booking, payment } = await failed(isOver);
      const [answer, booked] = await race(
        number,
        () => ipn(payment.txnRef),
        () => book(secondApp, rivals[0]!, range()),
      );
      expect(codeOf(answer)).toBe('00');
      expect(await stateOf(booking.id)).toEqual(
        booked.status === 201 ? ['EXPIRED', 'REFUND_PENDING 48000'] : ['CONFIRMED', 'SUCCESS 0'],
      );
      const winner = booked.status === 201 ? 'next customer' : 'late payment';
      winners[winner] = (winners[winner] ?? 0) + 1;
      await prisma.booking.updateMany({ data: { status: 'CANCELLED' } });
    });
    process.stdout.write(`failed payment against the next customer: ${JSON.stringify(winners)}\n`);
  });
});

it('gives no payment link for a booking that is being cancelled', () =>
  repeat(async () => {
    const { booking } = await unpaid();
    const [cancelled, link] = await Promise.all([
      api(app, customer.cookie).post(`bookings/${booking.id}/cancel`),
      api(secondApp, customer.cookie).post(`bookings/${booking.id}/payments`),
    ]);
    expect(cancelled.status).toBe(200);
    // Before the cancellation it is a normal attempt, after it there must be none
    const attempts = await prisma.payment.count({ where: { bookingId: booking.id } });
    expect([link.status, attempts]).toEqual(link.status === 201 ? [201, 2] : [409, 1]);
  }));

// A deadlock is repaired by running the transaction again, so no answer above would show it
it('never needed PostgreSQL to resolve a deadlock', async () => {
  await sleep(1_500); // the counter is updated at most once a second
  const [row] = await prisma.$queryRaw<{ deadlocks: number }[]>`
    SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`;
  expect(row!.deadlocks).toBe(0);
});
