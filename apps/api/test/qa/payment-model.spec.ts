import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from '../booking/helpers';
import { allWeek, api, createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { brokenRules, fakeVnpay, type Outcome, reportOf, sendIpn } from './payment-helpers';

// A second, much simpler version of the rules: plain objects in memory, no database, no locks, and
// nothing imported from the app. Random events happen to both. After every single event the
// answer, every booking and every payment must be the same in both.
//
// The model is written from sections 4 and 6.2 of the spec, not from the code.

jest.setTimeout(400_000);

const SEQUENCES = 40;
const EVENTS = 60;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Status = 'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
type ModelPayment = { txnRef: string; amount: number; status: string; refundAmount: number };
type ModelBooking = {
  id: string;
  customer: number;
  court: number;
  start: number;
  end: number;
  deposit: number;
  holdEnds: number;
  state: 'WAITING' | 'BOOKED' | 'CANCELLED';
  payments: ModelPayment[];
};

class Model {
  bookings: ModelBooking[] = [];
  now = 0;

  statusOf(booking: ModelBooking): Status {
    if (booking.state === 'CANCELLED') return 'CANCELLED';
    if (booking.state === 'BOOKED') return booking.end <= this.now ? 'COMPLETED' : 'CONFIRMED';
    return booking.holdEnds <= this.now ? 'EXPIRED' : 'PENDING_PAYMENT';
  }

  inTheWay({ court, start, end }: Pick<ModelBooking, 'court' | 'start' | 'end'>) {
    return this.bookings.filter(
      (other) =>
        other.court === court &&
        other.start < end &&
        other.end > start &&
        !['CANCELLED', 'EXPIRED'].includes(this.statusOf(other)),
    );
  }

  /** Whether a new hold is allowed. The same request sent again gives the first hold back. */
  hold(wanted: Pick<ModelBooking, 'customer' | 'court' | 'start' | 'end'>): ModelBooking | boolean {
    const mine = this.bookings.filter(
      (booking) =>
        booking.customer === wanted.customer && this.statusOf(booking) === 'PENDING_PAYMENT',
    );
    const same = mine.find(
      ({ court, start, end }) =>
        court === wanted.court && start === wanted.start && end === wanted.end,
    );
    if (same) return same;
    return wanted.start > this.now && mine.length < 2 && this.inTheWay(wanted).length === 0;
  }

  canPay(booking: ModelBooking) {
    return booking.state === 'WAITING' && booking.holdEnds - this.now >= MINUTE;
  }

  /** VNPay reports a payment. Returns the RspCode. */
  report(txnRef: string, amount: number, isPaid: boolean): string {
    const booking = this.bookings.find((one) => one.payments.some((p) => p.txnRef === txnRef));
    const payment = booking?.payments.find((one) => one.txnRef === txnRef);
    if (!booking || !payment) return '01';
    if (payment.amount !== amount) return '04';
    if (payment.status !== 'PENDING') return '02';
    if (!isPaid) {
      payment.status = 'FAILED';
      return '00';
    }
    const status = this.statusOf(booking);
    const isBackInTime =
      status === 'EXPIRED' && booking.start > this.now && this.inTheWay(booking).length === 0;
    if (status === 'PENDING_PAYMENT' || isBackInTime) {
      booking.state = 'BOOKED';
      payment.status = 'SUCCESS';
    } else {
      payment.status = 'REFUND_PENDING';
      payment.refundAmount = payment.amount;
    }
    return '00';
  }

  /** What the customer would get back now, or null when it is too late to cancel. */
  refundOf(booking: ModelBooking): number | null {
    const isOpen = ['PENDING_PAYMENT', 'CONFIRMED'].includes(this.statusOf(booking));
    const left = booking.start - this.now;
    if (!isOpen || left <= 0) return null;
    const paid = booking.payments.find((payment) => payment.status === 'SUCCESS')?.amount ?? 0;
    return left >= 24 * HOUR ? paid : left >= 6 * HOUR ? Math.ceil(paid / 2) : 0;
  }

  /** Returns the HTTP status. */
  cancel(booking: ModelBooking): number {
    if (booking.state === 'CANCELLED') return 200;
    const refund = this.refundOf(booking);
    if (refund === null) return 409;
    booking.state = 'CANCELLED';
    const paid = booking.payments.find((payment) => payment.status === 'SUCCESS');
    if (paid && refund > 0) {
      paid.status = 'REFUND_PENDING';
      paid.refundAmount = refund;
    }
    return 200;
  }
}

/** The same random numbers on every run, so that a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let courts: { id: string }[];
let customers: Customer[];

/** Court 0 costs 100.000 an hour (deposit 30%), court 1 costs 170.000 (deposit 50%). */
const DEPOSITS = [30_000, 85_000];

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: fakeVnpay });
  await app.listen(0);
  prisma = app.get(PrismaService);
  const owner = await signUp(app, 'owner@example.test', 'OWNER');
  ({ courts } = await createVenue(app, owner.id, {
    openMinute: 480,
    closeMinute: 1320,
    courts: [{ rules: allWeek(480, 1320, 100_000) }, { rules: allWeek(480, 1320, 170_000) }],
  }));
  customers = await createCustomers(app, 3);
}, 180_000);

afterEach(async () => {
  jest.useRealTimers();
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Everything that happened, over all sequences. Shows that the random events reach every case. */
const seen: Record<string, number> = {};
const count = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);

/** Three days from Monday 4 January 2027, 09:00 in Vietnam. */
const MONDAY = Date.parse('2027-01-04T00:00:00+07:00');
const dateOf = (day: number) => `2027-01-0${4 + day}`;

async function play(seed: number) {
  const random = randomFrom(seed);
  const pick = <T>(list: readonly T[]) => list[random(list.length)];
  const model = new Model();
  model.now = MONDAY + 9 * HOUR;
  freezeTime(new Date(model.now));

  /** Everything VNPay has said so far, exactly as it was sent. */
  const sent: string[] = [];
  /** VNPay does not change its mind about a payment. */
  const outcomes = new Map<string, Outcome>();
  const payments = () => model.bookings.flatMap((booking) => booking.payments);
  const signedIn = (customer: number) => cookieFor(app, customers[customer]!.id);

  async function cancel(booking: ModelBooking) {
    const deposit = booking.payments.find(({ status }) => status === 'SUCCESS');
    const expected = model.cancel(booking);
    const { status, body } = await api(app, await signedIn(booking.customer)).post(
      `bookings/${booking.id}/cancel`,
    );
    expect(status).toBe(expected);
    if (status === 200) expect(body.status).toBe('CANCELLED');
    const back =
      deposit && `, ${(deposit.refundAmount / deposit.amount) * 100}% of the deposit back`;
    return `cancel ${status}${back ?? ''}`;
  }

  /** The page of the booking promises a refund before the customer cancels. */
  async function look(booking: ModelBooking) {
    const { body } = await api(app, await signedIn(booking.customer)).get(`bookings/${booking.id}`);
    const refund = model.refundOf(booking);
    expect(body.status).toBe(model.statusOf(booking));
    expect(body.cancellation?.refundAmount ?? null).toBe(refund);
    return `look ${body.status}`;
  }

  const events: Record<string, () => Promise<string | undefined>> = {
    async hold() {
      const customer = random(3);
      const day = random(3);
      // Only four different hours, so that they often collide
      const startMinute = 1020 + 30 * random(4);
      const start = MONDAY + day * 24 * HOUR + startMinute * MINUTE;
      const wanted = { customer, court: random(2), start, end: start + HOUR };
      const expected = model.hold(wanted);
      const { status, body } = await book(
        app,
        { cookie: await signedIn(customer) },
        {
          courtId: courts[wanted.court]!.id,
          date: dateOf(day),
          startMinute,
          endMinute: startMinute + 60,
        },
      );
      expect(status).toBe(expected ? 201 : 409);
      if (typeof expected === 'object') expect(body.id).toBe(expected.id);
      if (expected === true) {
        model.bookings.push({
          ...wanted,
          id: body.id,
          deposit: DEPOSITS[wanted.court]!,
          holdEnds: model.now + 10 * MINUTE,
          state: 'WAITING',
          payments: [],
        });
      }
      return `hold ${typeof expected === 'object' ? 'again' : expected}`;
    },

    async link() {
      const payable = model.bookings.filter((one) => model.canPay(one));
      const booking = pick(random(4) > 0 ? payable : model.bookings);
      if (!booking) return;
      const { status, body } = await api(app, await signedIn(booking.customer)).post(
        `bookings/${booking.id}/payments`,
      );
      expect(status).toBe(model.canPay(booking) ? 201 : 409);
      if (status === 409) return 'link refused';
      const asked = new URL(body.paymentUrl).searchParams;
      expect(asked.get('vnp_Amount')).toBe(`${booking.deposit}00`);
      booking.payments.push({
        txnRef: asked.get('vnp_TxnRef')!,
        amount: booking.deposit,
        status: 'PENDING',
        refundAmount: 0,
      });
      return 'link';
    },

    async report() {
      const waiting = payments().filter(({ status }) => status === 'PENDING');
      const payment = pick(random(4) > 0 ? waiting : payments());
      if (!payment) return;
      const outcome =
        outcomes.get(payment.txnRef) ??
        (random(4) > 0
          ? { vnpCode: '00', vnpStatus: '00' }
          : pick([
              { vnpCode: '24', vnpStatus: '00' },
              { vnpCode: '00', vnpStatus: '02' },
              { vnpCode: '51', vnpStatus: '02' },
            ])!);
      outcomes.set(payment.txnRef, outcome);
      const query = reportOf({ ...payment, ...outcome });
      sent.push(query);
      const isPaid = outcome.vnpCode === '00' && outcome.vnpStatus === '00';
      const before = payment.status;
      const expected = model.report(payment.txnRef, payment.amount, isPaid);
      expect((await sendIpn(app, query)).body.RspCode).toBe(expected);
      const booking = model.bookings.find((one) => one.payments.includes(payment))!;
      const isLate = booking.holdEnds <= model.now;
      return `report ${expected} ${before === 'PENDING' ? `${payment.status}${isLate ? ' late' : ''}` : ''}`;
    },

    async 'report again'() {
      const query = pick(sent);
      if (!query) return;
      expect((await sendIpn(app, query)).body.RspCode).toBe('02');
      return 'report again';
    },

    async 'fail after success'() {
      const payment = pick(payments().filter(({ status }) => status === 'SUCCESS'));
      if (!payment) return;
      const query = reportOf({ ...payment, vnpCode: '24', vnpStatus: '02' });
      expect((await sendIpn(app, query)).body.RspCode).toBe('02');
      return 'fail after success';
    },

    async forge() {
      const payment = pick(payments());
      if (!payment) return;
      const [query, code] = pick([
        [reportOf(payment, 'a guess'), '97'],
        [reportOf({ ...payment, amount: payment.amount - 1 }), '04'],
        [reportOf({ ...payment, txnRef: `${payment.txnRef}0` }), '01'],
        [reportOf(payment).replace('vnp_ResponseCode=00', 'vnp_ResponseCode=0'), '97'],
        [`${reportOf(payment)}&vnp_Extra=1`, '97'],
      ] as const)!;
      expect((await sendIpn(app, query)).body.RspCode).toBe(code);
      return `forge ${code}`;
    },

    async 'open the return address'() {
      const payment = pick(payments());
      if (!payment) return;
      const { status } = await api(app).get(`payments/vnpay/return?${reportOf(payment)}`);
      expect(status).toBe(200);
      return 'return';
    },

    /** Exactly at a moment at which the answer changes, or one millisecond before it. */
    async 'cancel at a limit'() {
      const open = model.bookings.filter((one) => model.refundOf(one) !== null);
      const booking = pick(open);
      if (!booking) return;
      const limit =
        booking.state === 'WAITING'
          ? booking.holdEnds - random(2)
          : booking.start - pick([24, 6, 0])! * HOUR - random(2);
      if (limit <= model.now) return;
      jest.setSystemTime((model.now = limit));
      await look(booking);
      return cancel(booking);
    },

    async look() {
      const booking = pick(model.bookings);
      return booking && look(booking);
    },

    async cancel() {
      const booking = pick(model.bookings);
      return booking && cancel(booking);
    },

    async 'cancel or pay for somebody else'() {
      const booking = pick(model.bookings);
      if (!booking) return;
      const stranger = api(app, await signedIn((booking.customer + 1) % 3));
      const action = pick(['cancel', 'payments']);
      expect((await stranger.post(`bookings/${booking.id}/${action}`)).status).toBe(404);
      return 'stranger 404';
    },

    async wait() {
      const booking = pick(model.bookings.slice(-6));
      // Often exactly to a moment at which a rule changes, or one millisecond before it
      const limits = booking && [
        booking.holdEnds,
        booking.holdEnds - MINUTE,
        booking.start,
        booking.start - 6 * HOUR,
        booking.start - 24 * HOUR,
        booking.end,
      ];
      const limit = pick(limits ?? [0])! - random(2);
      model.now =
        random(3) > 0 && limit > model.now && limit - model.now < 30 * HOUR
          ? limit
          : model.now + pick([1_000, MINUTE, 4 * MINUTE, 11 * MINUTE, HOUR])!;
      jest.setSystemTime(model.now);
      return 'wait';
    },

    async job() {
      await app.get(BookingStatusJob).run();
      return 'job';
    },
  };

  // How often each event is tried, compared to the others
  const deck = [
    ...Array(6).fill('hold'),
    ...Array(8).fill('link'),
    ...Array(8).fill('report'),
    ...Array(4).fill('wait'),
    ...Array(2).fill('cancel'),
    ...Array(2).fill('cancel at a limit'),
    ...['job', 'look', 'report again', 'fail after success', 'forge'],
    ...['open the return address', 'cancel or pay for somebody else'],
  ] as string[];

  const history: string[] = [];
  for (let step = 1; step <= EVENTS; step++) {
    const name = pick(deck)!;
    history.push(name);
    try {
      const result = await events[name]!();
      if (result) {
        count(result);
        history.push(`-> ${result}`);
      }
      await expectSameState(model);
    } catch (error) {
      process.stdout.write(`seed ${seed}, event ${step}:\n${history.join(' ')}\n`);
      throw error;
    }
  }
}

async function expectSameState(model: Model) {
  const rows = await prisma.booking.findMany({
    include: { payments: { orderBy: { txnRef: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  // The job may not have run yet, so a stored status can be one step behind the clock
  const isBehind = { PENDING_PAYMENT: 'EXPIRED', CONFIRMED: 'COMPLETED' } as Record<string, string>;
  const real = rows.map((row) => {
    const isOver = row.status === 'PENDING_PAYMENT' ? row.holdExpiresAt! : row.endAt;
    const status = (isOver.getTime() <= model.now && isBehind[row.status]) || row.status;
    return [row.id, status, ...row.payments.map((p) => [p.txnRef, p.status, p.refundAmount])];
  });
  const expected = [...model.bookings]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((booking) => [
      booking.id,
      model.statusOf(booking),
      ...[...booking.payments]
        .sort((a, b) => (a.txnRef < b.txnRef ? -1 : 1))
        .map((p) => [p.txnRef, p.status, p.refundAmount]),
    ]);
  expect(real).toEqual(expected);
  expect(await brokenRules(prisma)).toEqual([]);
}

it.each(Array.from({ length: SEQUENCES }, (_, index) => index + 1))(
  'agrees with the model after every event of sequence %d',
  play,
);

// Without this, a change to the events above could quietly stop testing the difficult cases
it('has seen every kind of event', () => {
  process.stdout.write(`events: ${JSON.stringify(seen, Object.keys(seen).sort())}\n`);
  expect(Object.keys(seen)).toEqual(
    expect.arrayContaining([
      ...['report 00 SUCCESS', 'report 00 SUCCESS late', 'report 00 FAILED'],
      ...['report 00 REFUND_PENDING', 'report 00 REFUND_PENDING late', 'report again'],
      ...['cancel 200', 'cancel 409', 'fail after success', 'stranger 404'],
      ...[100, 50, 0].map((percent) => `cancel 200, ${percent}% of the deposit back`),
      'cancel 409, 0% of the deposit back',
      ...['forge 97', 'forge 04', 'forge 01'],
    ]),
  );
});
