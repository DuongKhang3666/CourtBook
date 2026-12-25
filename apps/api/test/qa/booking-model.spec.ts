import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AdminRefundListResponse } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from '../booking/helpers';
import { allWeek, api, createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  type Codes,
  DAY,
  HOUR,
  MINUTE,
  Model,
  type ModelBooking,
  type ModelCourt,
  type ModelPayment,
  RULES,
  type Source,
  type Verdict,
  verdictOf,
} from './booking-model';
import { brokenRules, fakeVnpay, type Outcome, reportOf, sendIpn } from './payment-helpers';
import { randomFrom } from './random';

// Random events happen to the app and to the model in booking-model.ts. After every single event
// the answer, every booking and every payment must be the same in both, and after each sequence
// the figures of the dashboard as well.

jest.setTimeout(400_000);

const SEQUENCES = 40;
const EVENTS = 80;

/** Monday 4 January 2027, 00:00 in Vietnam. */
const MONDAY = Date.parse('2027-01-04T00:00:00+07:00');
/** The date in Vietnam, `day` days after that Monday. */
const dateOf = (day: number) => new Date(MONDAY + day * DAY + 7 * HOUR).toISOString().slice(0, 10);

/**
 * Venue 0 has the usual evening, venue 1 is open around the clock. Its court was added on Tuesday
 * at 00:30, which is still Monday in UTC. A deposit is 30% on court 0 and 50% on the others.
 */
const COURTS: ModelCourt[] = [
  { venue: 0, open: 480, close: 1320, pricePerHour: 100_000, isOn: true, since: -Infinity },
  { venue: 0, open: 480, close: 1320, pricePerHour: 170_000, isOn: true, since: -Infinity },
  { venue: 1, open: 0, close: 1440, pricePerHour: 150_000, isOn: true, since: MONDAY + DAY },
];
/** What the owner may change the hours of a venue to. Then some bookings are outside of them. */
const HOURS: [open: number, close: number][][] = [
  [
    [480, 1320],
    [480, 1320],
    [1050, 1140],
  ],
  [
    [0, 1440],
    [0, 1440],
    [30, 1410],
  ],
];
/** Only a few different hours, so that they often collide. On court 2 those next to midnight. */
const STARTS = [
  [1020, 1050, 1080, 1110],
  [1020, 1050, 1080, 1110],
  [0, 30, 1350, 1380],
];

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let venues: { id: string }[];
let courts: { id: string }[];
let customers: Customer[];
let users: Record<'owner' | 'otherOwner', string>;
let admins: { id: string; fullName: string }[];

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: fakeVnpay });
  await app.listen(0);
  prisma = app.get(PrismaService);
  users = {
    owner: (await signUp(app, 'owner@example.test', 'OWNER')).id,
    otherOwner: (await signUp(app, 'other@example.test', 'OWNER')).id,
  };
  admins = [];
  for (const fullName of ['Admin Một', 'Admin Hai']) {
    const { id } = await signUp(app, `admin-${admins.length}@example.test`, 'ADMIN');
    await prisma.user.update({ where: { id }, data: { fullName } });
    admins.push({ id, fullName });
  }
  const created = [];
  for (const venue of [0, 1]) {
    const mine = COURTS.filter((court) => court.venue === venue);
    const { open: openMinute, close: closeMinute } = mine[0]!;
    created.push(
      await createVenue(app, users.owner, {
        openMinute,
        closeMinute,
        courts: mine.map(({ open, close, pricePerHour }) => ({
          rules: allWeek(open, close, pricePerHour),
        })),
      }),
    );
  }
  venues = created;
  courts = created.flatMap((venue) => venue.courts);
  for (const [index, { since }] of COURTS.entries()) {
    const createdAt = new Date(since === -Infinity ? '2026-01-01T00:00:00Z' : since + 30 * MINUTE);
    await prisma.court.update({ where: { id: courts[index]!.id }, data: { createdAt } });
  }
  customers = await createCustomers(app, 3);
}, 180_000);

afterEach(async () => {
  jest.useRealTimers();
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.court.updateMany({ data: { isActive: true } });
  for (const [index, { id }] of venues.entries()) {
    const [openMinute, closeMinute] = HOURS[index]![0]!;
    await prisma.venue.update({ where: { id }, data: { openMinute, closeMinute } });
  }
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Everything that happened, over all sequences. Shows that the random events reach every case. */
const seen: Record<string, number> = {};
const count = (what: string) => (seen[what] = (seen[what] ?? 0) + 1);

const OUTCOMES: Outcome[] = [
  { vnpCode: '00', vnpStatus: '00' },
  { vnpCode: '24', vnpStatus: '00' },
  { vnpCode: '24', vnpStatus: '07' },
  { vnpCode: '00', vnpStatus: '02' },
  { vnpCode: '51', vnpStatus: '02' },
  { vnpCode: '07', vnpStatus: '07' },
  { vnpCode: '07', vnpStatus: '02' },
  { vnpCode: '00', vnpStatus: '07' },
];
const outcomesOf = (...verdicts: Verdict[]) =>
  OUTCOMES.filter(({ vnpCode, vnpStatus }) => verdicts.includes(verdictOf([vnpCode, vnpStatus])));

async function play(seed: number) {
  const random = randomFrom(seed);
  const pick = <T>(list: readonly T[]) => list[random(list.length)];
  const model = new Model(
    COURTS.map((court) => ({ ...court })),
    MONDAY + 9 * HOUR,
  );
  freezeTime(new Date(model.now));

  /** Everything VNPay has said so far, exactly as it was sent. */
  const sent: string[] = [];
  /** What VNPay said last about a payment. */
  const verdicts = new Map<string, Verdict>();
  const payments = () => model.bookings.flatMap((booking) => booking.payments);
  // A cookie lasts 15 minutes, and here hours pass between two events
  const as = async (userId: string) => api(app, await cookieFor(app, userId));
  const asCustomer = ({ customer }: ModelBooking) => as(customers[customer!]!.id);
  const online = () => model.bookings.filter(({ source }) => source === 'ONLINE');
  const today = () => Math.floor((model.now - MONDAY) / DAY);

  function pickTime(source: Source) {
    const court = random(3);
    // Sometimes the last day that is allowed, or the one after it
    const isFar = random(15) === 0;
    const day = today() + (isFar ? RULES.daysAhead[source] + random(2) : random(3));
    const { open, close } = COURTS[court]!;
    // Sometimes the customer is already there: these hours have begun, or are just over
    const minuteNow = (model.now - MONDAY - today() * DAY) / MINUTE;
    const begun = Math.floor(minuteNow / 30) * 30 - 30 * random(3);
    const isBegun = random(4) === 0 && day === today() && begun >= open && begun + 60 <= close;
    const startMinute = isBegun ? begun : pick(STARTS[court]!)!;
    const midnight = MONDAY + day * DAY;
    /** Not past midnight. */
    const time = (minutes: number) => {
      const endMinute = Math.min(startMinute + minutes, 1440);
      return {
        time: { court, start: midnight + startMinute * MINUTE, end: midnight + endMinute * MINUTE },
        range: { date: dateOf(day), startMinute, endMinute },
      };
    };
    return { court, day, midnight, time };
  }

  /** Lets time pass, but never backwards, nor until a booking of the week after next. */
  function waitUntil(moment: number): boolean {
    if (moment <= model.now || moment > model.now + 5 * DAY) return false;
    jest.setSystemTime((model.now = moment));
    return true;
  }

  /** The page of the booking promises a refund before the customer cancels. */
  async function look(booking: ModelBooking) {
    const { body } = await (await asCustomer(booking)).get(`bookings/${booking.id}`);
    expect(body.status).toBe(model.statusOf(booking));
    expect(body.cancellation?.refundAmount ?? null).toBe(model.refundOf(booking));
    expect(body.cancelledBy).toBe(booking.cancelledBy ?? null);
    // Whom VNPay suspects is between VNPay and the admin
    expect(JSON.stringify(body)).not.toMatch(/suspect|responseCode|transactionStatus/i);
    return `look ${body.status}`;
  }

  async function cancel(booking: ModelBooking, by: 'customer' | 'owner') {
    const deposit = model.depositOf(booking);
    const isPlaying = booking.start <= model.now && booking.end > model.now;
    const expected = by === 'owner' ? model.cancelAsOwner(booking) : model.cancel(booking);
    const who = by === 'owner' ? await as(users.owner) : await asCustomer(booking);
    const { status, body } = await who.post(`bookings/${booking.id}/cancel`);
    expect(status).toBe(expected);
    // Of two who cancel, the first one stays in the books
    if (status === 200) {
      expect([body.status, body.cancelledBy]).toEqual(['CANCELLED', booking.cancelledBy]);
    }
    if (isPlaying && booking.source !== 'ONLINE') {
      return `${by} cancels ${status} ${booking.source} that has begun`;
    }
    const back =
      deposit && `, ${(deposit.refundAmount / deposit.amount) * 100}% of the deposit back`;
    return `${by} cancels ${status}${back ?? ''}`;
  }

  async function miss(booking: ModelBooking) {
    const before = model.statusOf(booking);
    const expected = model.miss(booking);
    const { status } = await (await as(users.owner)).post(`owner/bookings/${booking.id}/no-show`);
    expect(status).toBe(expected);
    return `no-show ${status} ${booking.source} ${before}`;
  }

  /** `length` days from `day` on. The spec compares them with as many days before. */
  async function dashboard(day: number, length: number, venue?: number) {
    const { status, body } = await (await as(users.owner)).get('owner/reports/summary').query({
      from: dateOf(day),
      to: dateOf(day + length - 1),
      ...(venue !== undefined && { venueId: venues[venue]!.id }),
    });
    expect(status).toBe(200);
    const from = MONDAY + day * DAY;
    const { revenueByDay, ...figures } = model.figures(from, from + length * DAY, venue);
    const before = model.figures(from - length * DAY, from, venue);
    expect(body).toEqual({
      ...figures,
      from: dateOf(day),
      to: dateOf(day + length - 1),
      previousPeriod: {
        from: dateOf(day - length),
        to: dateOf(day - 1),
        revenue: before.revenue,
        bookingCount: before.bookingCount,
        occupancyRate: before.occupancyRate,
      },
      revenueByDay: revenueByDay.map((revenue, index) => ({ date: dateOf(day + index), revenue })),
    });
    return 'dashboard';
  }

  const events: Record<string, () => Promise<string | undefined>> = {
    async hold() {
      const { time, range } = pickTime('ONLINE').time(60 + 30 * random(2));
      const customer = random(3);
      const expected = model.hold({ ...time, customer });
      const { status, body } = await book(
        app,
        { cookie: await cookieFor(app, customers[customer]!.id) },
        { ...range, courtId: courts[time.court]!.id },
      );
      // An hour is the shortest booking, and there is less left before midnight
      const isTooShort = time.end - time.start < HOUR;
      expect(status).toBe(isTooShort ? 400 : expected ? 201 : 409);
      if (isTooShort) return 'hold too short';
      if (typeof expected === 'object') expect(body.id).toBe(expected.id);
      if (expected === true) {
        const price = model.priceOf(time);
        expect([body.totalAmount, body.depositAmount]).toEqual([price.total, price.deposit]);
        model.bookings.push({
          ...{ ...time, ...price, customer, id: body.id, source: 'ONLINE' },
          ...{ holdEnds: model.now + 10 * MINUTE, state: 'WAITING', payments: [] },
        });
      }
      return `hold ${typeof expected === 'object' ? 'again' : expected}`;
    },

    async 'walk-in'() {
      const { time, range } = pickTime('WALK_IN').time(60 + 30 * random(2));
      if (time.end - time.start < HOUR) return;
      const { total } = model.priceOf(time);
      const price = { totalAmount: total, depositAmount: 0, payAtVenueAmount: total };
      const path = `owner/courts/${courts[time.court]!.id}/walk-ins`;

      // The owner sees the price first, also when somebody else has the court
      const quote = await (await as(users.owner)).post(`${path}/quote`).send(range);
      expect(quote.status).toBe(model.isOffered('WALK_IN', time) ? 200 : 409);
      if (quote.status === 200) expect(quote.body).toMatchObject(price);

      const expected = model.canTake('WALK_IN', time);
      const when = time.end <= model.now ? 'over' : time.start <= model.now ? 'begun' : 'to come';
      const { status, body } = await (
        await as(users.owner)
      )
        .post(path)
        .send({ ...range, customerName: 'Anh Tư' });
      expect(status).toBe(expected ? 201 : 409);
      if (!expected) return `walk-in ${when} false`;
      expect(body).toMatchObject(price);
      model.bookings.push({
        ...{ ...time, total, deposit: 0, id: body.id, source: 'WALK_IN' },
        ...{ holdEnds: 0, state: 'BOOKED', payments: [] },
      });
      return `walk-in ${when} true`;
    },

    /** From half an hour up to the whole day. */
    async block() {
      const picked = pickTime('BLOCK');
      const { open, close } = COURTS[picked.court]!;
      const isWholeDay = random(3) === 0;
      const short = picked.time(30 + 30 * random(4));
      const range = isWholeDay
        ? { date: dateOf(picked.day), startMinute: open, endMinute: close }
        : short.range;
      const time = {
        court: picked.court,
        start: picked.midnight + range.startMinute * MINUTE,
        end: picked.midnight + range.endMinute * MINUTE,
      };
      const expected = model.canTake('BLOCK', time);
      const { status, body } = await (
        await as(users.owner)
      )
        .post(`owner/courts/${courts[time.court]!.id}/blocks`)
        .send(range);
      expect(status).toBe(expected ? 201 : 409);
      if (!expected) return 'block false';
      model.bookings.push({
        ...{ ...time, total: 0, deposit: 0, id: body.id, source: 'BLOCK' },
        ...{ holdEnds: 0, state: 'BOOKED', payments: [] },
      });
      return isWholeDay ? 'block a whole day' : 'block';
    },

    async link() {
      const payable = model.bookings.filter((one) => model.canPay(one));
      const booking = pick(random(4) > 0 ? payable : online());
      if (!booking) return;
      const { status, body } = await (
        await asCustomer(booking)
      ).post(`bookings/${booking.id}/payments`);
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

    async settle() {
      const withStatus = (wanted: string) => payments().filter(({ status }) => status === wanted);
      // Mostly the first word about a payment. Often enough also one after a failure
      const waiting = withStatus('PENDING');
      const payment = pick(
        pick([waiting, waiting, waiting, waiting, withStatus('FAILED'), payments()])!,
      );
      if (!payment) return;
      // Only a failure can still turn into something else ("fail after success" is the other way)
      const last = verdicts.get(payment.txnRef);
      const verdict =
        last && last !== 'failed'
          ? last
          : pick(['paid', 'paid', 'paid', 'paid', 'failed', 'suspected'] as const)!;
      verdicts.set(payment.txnRef, verdict);
      const outcome = pick(outcomesOf(verdict))!;
      const query = reportOf({ ...payment, ...outcome });
      sent.push(query);
      const before = payment.status;
      const codes: Codes = [outcome.vnpCode, outcome.vnpStatus];
      const expected = model.settle(payment.txnRef, payment.amount, codes);
      expect((await sendIpn(app, query)).body.RspCode).toBe(expected);
      const booking = model.bookings.find((one) => one.payments.includes(payment))!;
      const isLate = booking.holdEnds <= model.now;
      if (before === 'FAILED') return `after a failure: ${verdict} ${expected}`;
      return before === 'PENDING'
        ? `${verdict} 00 ${payment.status}${isLate ? ' late' : ''}`
        : `${verdict} ${expected}`;
    },

    async 'settle again'() {
      const query = pick(sent);
      if (!query) return;
      expect((await sendIpn(app, query)).body.RspCode).toBe('02');
      return 'settle again';
    },

    async 'fail after success'() {
      const payment = pick(payments().filter(({ status }) => status === 'SUCCESS'));
      if (!payment) return;
      const query = reportOf({ ...payment, ...pick(outcomesOf('failed', 'suspected')) });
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

    async look() {
      const booking = pick(online());
      return booking && look(booking);
    },

    async cancel() {
      const booking = pick(online());
      return booking && cancel(booking, 'customer');
    },

    /** Exactly at a moment at which the answer changes, or one millisecond before it. */
    async 'cancel at a limit'() {
      const open = online().filter((one) => model.refundOf(one) !== null);
      const paid = open.filter(({ state }) => state === 'BOOKED');
      const booking = pick(random(4) > 0 ? paid : open);
      if (!booking) return;
      const limit =
        booking.state === 'WAITING'
          ? booking.holdEnds - random(2)
          : booking.start - pick([24, 6, 0])! * HOUR - random(2);
      if (!waitUntil(limit)) return;
      await look(booking);
      return cancel(booking, 'customer');
    },

    async 'owner cancels'() {
      const booking = pick(model.bookings);
      if (!booking) return;
      if (random(3) === 0) waitUntil(booking.start - random(2));
      return cancel(booking, 'owner');
    },

    async 'no-show'() {
      const booking = pick(model.bookings);
      return booking && miss(booking);
    },

    async 'no-show at a limit'() {
      const booking = pick(model.bookings.filter(({ state }) => state === 'BOOKED'));
      if (!booking) return;
      const limit = pick([booking.start, booking.end, booking.end + RULES.noShowHours * HOUR])!;
      if (!waitUntil(limit + random(3) - 1)) return;
      return miss(booking);
    },

    async 'give back'() {
      const waiting = payments().filter(({ status }) => status === 'REFUND_PENDING');
      const payment = pick(random(3) > 0 ? waiting : payments());
      if (!payment) return;
      const { id } = await prisma.payment.findUniqueOrThrow({ where: { txnRef: payment.txnRef } });
      const before = payment.status;
      const admin = random(2);
      const expected = model.giveBack(payment, admin);
      const { status, body } = await (
        await as(admins[admin]!.id)
      ).post(`admin/refunds/${id}/complete`);
      expect(status).toBe(expected);
      if (status === 200) {
        const { refundAmount, refundedBy } = payment;
        const isSuspected = model.isSuspected(payment);
        const by = admins[refundedBy!]!.fullName;
        expect(body).toMatchObject({ refundAmount, refundedBy: by, isSuspected });
      }
      return `give back ${status} ${before}`;
    },

    /** The admin sees all money that has to go back, and which of it VNPay is unsure about. */
    async 'list the refunds'() {
      const { body } = await (await as(admins[0]!.id)).get('admin/refunds?limit=50');
      const shown = (body as AdminRefundListResponse).items.map((one) =>
        [one.txnRef, one.status, one.refundAmount, one.isSuspected].join(' '),
      );
      const expected = payments().filter(({ refundAmount }) => refundAmount > 0);
      expect(shown.sort()).toEqual(
        expected
          .map((one) =>
            [one.txnRef, one.status, one.refundAmount, model.isSuspected(one)].join(' '),
          )
          .sort(),
      );
      expect(body.total).toBe(expected.length);
      const suspected = expected.filter(model.isSuspected).length;
      return `refunds, suspected: ${suspected === 0 ? 'none' : suspected < expected.length ? 'some' : 'all'}`;
    },

    async 'switch a court'() {
      const index = random(3);
      const court = model.courts[index]!;
      court.isOn = random(3) > 0; // most of the time on
      const { status } = await (
        await as(users.owner)
      )
        .patch(`owner/courts/${courts[index]!.id}`)
        .send({ isActive: court.isOn });
      expect(status).toBe(200);
      return `switch ${court.isOn ? 'on' : 'off'}`;
    },

    async 'change the opening hours'() {
      const venue = random(2);
      const [openMinute, closeMinute] = pick(HOURS[venue]!)!;
      const { status } = await (
        await as(users.owner)
      )
        .patch(`owner/venues/${venues[venue]!.id}`)
        .send({ openMinute, closeMinute });
      expect(status).toBe(200);
      const isOutside = ({ court, start, end }: ModelBooking) => {
        const minute = (start - MONDAY) / MINUTE;
        const from = minute % 1440;
        return (
          COURTS[court]!.venue === venue &&
          (from < openMinute || from + (end - start) / MINUTE > closeMinute)
        );
      };
      for (const court of model.courts.filter((one) => one.venue === venue)) {
        Object.assign(court, { open: openMinute, close: closeMinute });
      }
      const outside = model.bookings.filter(model.takesCourt).filter(isOutside);
      const kinds = [...new Set(outside.map(({ source }) => source))].sort();
      return `opening hours, ${kinds.length ? `outside: ${kinds.join()}` : 'nothing outside'}`;
    },

    async 'somebody else'() {
      const booking = pick(model.bookings);
      if (!booking) return;
      const [userId, path] = pick([
        [users.otherOwner, `bookings/${booking.id}/cancel`],
        [users.otherOwner, `owner/bookings/${booking.id}/no-show`],
        [customers[((booking.customer ?? 0) + 1) % 3]!.id, `bookings/${booking.id}/cancel`],
        [customers[((booking.customer ?? 0) + 1) % 3]!.id, `bookings/${booking.id}/payments`],
      ] as const)!;
      expect((await (await as(userId)).post(path)).status).toBe(404);
      return 'somebody else 404';
    },

    async calendar() {
      const venue = random(2);
      const day = today() - 1 + random(3);
      const length = 1 + random(3);
      const { body } = await (
        await as(users.owner)
      )
        .get(`owner/venues/${venues[venue]!.id}/calendar`)
        .query({ from: dateOf(day), to: dateOf(day + length - 1) });
      const from = MONDAY + day * DAY;
      const expected = model.bookings.filter(
        (booking) =>
          COURTS[booking.court]!.venue === venue &&
          booking.start >= from &&
          booking.start < from + length * DAY &&
          model.takesCourt(booking),
      );
      const shown = body.bookings.map((one: ModelBooking & { status: string }) => [
        one.id,
        one.status,
      ]);
      expect(shown.sort()).toEqual(expected.map((one) => [one.id, model.statusOf(one)]).sort());
      return `calendar ${expected.length > 0 ? 'with bookings' : 'empty'}`;
    },

    dashboard: () => dashboard(today() - 1 + random(3), 1 + random(3), pick([undefined, 0, 1])),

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
      const isNear = limit > model.now && limit - model.now < 30 * HOUR;
      waitUntil(
        random(3) > 0 && isNear
          ? limit
          : model.now + pick([1_000, MINUTE, 4 * MINUTE, 11 * MINUTE, HOUR])!,
      );
      return 'wait';
    },

    async job() {
      await app.get(BookingStatusJob).run();
      return 'job';
    },
  };

  // How often each event is tried, compared to the others
  const deck = [
    ...Array(7).fill('hold'),
    ...Array(10).fill('link'),
    ...Array(13).fill('settle'),
    ...Array(3).fill('walk-in'),
    ...Array(3).fill('block'),
    ...Array(4).fill('wait'),
    ...Array(4).fill('cancel at a limit'),
    ...Array(3).fill('owner cancels'),
    ...Array(3).fill('no-show at a limit'),
    ...Array(3).fill('give back'),
    ...['cancel', 'no-show', 'job', 'look', 'settle again', 'fail after success', 'forge'],
    'list the refunds',
    ...['open the return address', 'somebody else', 'switch a court', 'calendar', 'dashboard'],
    'change the opening hours',
  ] as string[];

  const history: string[] = [];
  try {
    for (let step = 1; step <= EVENTS; step++) {
      const name = pick(deck)!;
      history.push(name);
      const result = await events[name]!();
      if (result) {
        count(result);
        history.push(`-> ${result}`);
      }
      await expectSameState(model);
    }
    history.push('the dashboard at the end');
    const days = today() + 3;
    await dashboard(0, days);
    await dashboard(today(), Math.max(...Object.values(RULES.daysAhead)) + 2);
    for (const venue of [0, 1]) await dashboard(0, days, venue);
    for (let day = 0; day < days; day++) await dashboard(day, 1);
  } catch (error) {
    process.stdout.write(`seed ${seed}:\n${history.join(' ')}\n`);
    throw error;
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
    return [
      row.id,
      status,
      row.cancelledById,
      ...row.payments.map((p) => [
        ...[p.txnRef, p.status, p.refundAmount, p.refundedById],
        ...[p.responseCode, p.transactionStatus],
      ]),
    ];
  });
  const idOf = ({ cancelledBy, customer }: ModelBooking) =>
    cancelledBy === 'OWNER' ? users.owner : cancelledBy ? customers[customer!]!.id : null;
  const adminOf = ({ refundedBy }: ModelPayment) =>
    refundedBy === undefined ? null : admins[refundedBy]!.id;
  const expected = [...model.bookings]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((booking) => [
      booking.id,
      model.statusOf(booking),
      idOf(booking),
      ...[...booking.payments]
        .sort((a, b) => (a.txnRef < b.txnRef ? -1 : 1))
        .map((p) => [
          ...[p.txnRef, p.status, p.refundAmount, adminOf(p)],
          ...(p.codes ?? [null, null]),
        ]),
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
  // RULES says how this one ends, and that is not decided yet
  expect(Object.keys(seen).join()).toMatch(/owner cancels \d+ WALK_IN that has begun/);
  expect(Object.keys(seen).join()).toMatch(/outside: [A-Z_,]*BLOCK/);
  expect(Object.keys(seen).join()).toMatch(/outside: [A-Z_,]*(ONLINE|WALK_IN)/);
  const backTo = (who: string, percents: number[]) =>
    percents.map((percent) => `${who} cancels 200, ${percent}% of the deposit back`);
  expect(Object.keys(seen)).toEqual(
    expect.arrayContaining([
      ...['paid 00 SUCCESS', 'paid 00 SUCCESS late', 'failed 00 FAILED', 'settle again'],
      ...['paid 00 REFUND_PENDING', 'paid 00 REFUND_PENDING late', 'fail after success'],
      ...['suspected 00 REFUND_PENDING', 'suspected 00 REFUND_PENDING late'],
      ...['forge 97', 'forge 04', 'forge 01', 'somebody else 404'],
      ...['customer cancels 200', 'customer cancels 409', ...backTo('customer', [100, 50, 0])],
      ...['owner cancels 200', 'owner cancels 409', ...backTo('owner', [100])],
      ...['customer cancels 409, 0% of the deposit back'],
      ...[
        'after a failure: paid 00',
        'after a failure: suspected 00',
        'after a failure: failed 02',
      ],
      ...[
        'walk-in begun true',
        'walk-in begun false',
        'walk-in to come true',
        'walk-in to come false',
        'walk-in over false',
        'block',
        'block a whole day',
        'block false',
      ],
      ...['no-show 200 ONLINE CONFIRMED', 'no-show 200 ONLINE COMPLETED'],
      ...['no-show 200 WALK_IN COMPLETED', 'no-show 409 BLOCK COMPLETED'],
      ...['no-show 409 ONLINE COMPLETED', 'no-show 409 ONLINE CONFIRMED'],
      ...['give back 200 REFUND_PENDING', 'give back 200 REFUNDED', 'give back 409 SUCCESS'],
      ...['refunds, suspected: none', 'refunds, suspected: some', 'refunds, suspected: all'],
      ...['switch off', 'switch on', 'calendar with bookings', 'dashboard'],
    ]),
  );
});
