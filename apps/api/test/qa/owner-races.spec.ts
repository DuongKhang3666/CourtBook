import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma, PrismaClient } from '../../src/generated/prisma/client';
import { instantOf } from '../../src/modules/availability/vietnam-time';
import { BookingStatusJob } from '../../src/modules/bookings/booking-status.job';
import {
  book,
  cookieFor,
  countAnswers,
  createCustomers,
  type Customer,
  freezeTime,
  newClient,
  untilWaiting,
} from '../booking/helpers';
import { allWeek, api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { DAY, HOUR, MINUTE, Model, type ModelBooking } from './booking-model';
import { brokenRules, fakeVnpay, reportOf, sendIpn } from './payment-helpers';
import { randomFrom } from './random';

// The owner, an admin, the customers, VNPay and the job act on the same bookings at the same
// moment, through HTTP on two servers. After each round the database is asked in SQL whether a
// rule about the money is broken (`brokenRules`).

jest.setTimeout(300_000);

const ROUNDS = 20;

let container: StartedPostgreSqlContainer;
let servers: [TestApp, TestApp];
let prisma: PrismaService;
/** Holds locks, like a third server. */
let other: PrismaClient;
let owner: { id: string; cookie: string };
let admins: { id: string; cookie: string }[];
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
  prisma = servers[0].get(PrismaService);
  other = newClient(url);
  owner = await signUp(servers[0], 'owner@example.test', 'OWNER');
  admins = [
    await signUp(servers[0], 'admin-1@example.test', 'ADMIN'),
    await signUp(servers[0], 'admin-2@example.test', 'ADMIN'),
  ];
  // To see which of the two is written down
  for (const { id } of admins) {
    await prisma.user.update({ where: { id }, data: { fullName: `Admin ${id}` } });
  }
  const { courts } = await createVenue(servers[0], owner.id, {
    openMinute: 0,
    closeMinute: 1440,
    courts: [{ rules: allWeek(0, 1440, 100_000) }],
  });
  courtId = courts[0]!.id;
  const longAgo = new Date('2026-01-01T00:00:00Z');
  await prisma.court.update({ where: { id: courtId }, data: { createdAt: longAgo } });
  customers = await createCustomers(servers[0], 10);
}, 180_000);

afterEach(async () => {
  jest.useRealTimers();
  await clear();
});

afterAll(async () => {
  await other?.$disconnect();
  await Promise.all((servers ?? []).map((server) => server.close()));
  await container?.stop();
});

async function clear() {
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.court.updateMany({ data: { isActive: true } });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Half of the calls go to the second server. */
const server = (number: number) => servers[number % 2]!;

const date = dateIn(2);
/** 18:00-19:00, two days from now. */
const range = { date, startMinute: 1080, endMinute: 1140 };
const EVENING = instantOf(date, 1080);

let sequence = 0;
/** One hour from `startAt`, straight to the database. Paid, unless `changes` say otherwise. */
const booking = (
  startAt: Date,
  changes: Partial<Prisma.BookingUncheckedCreateInput> = {},
  payment: Partial<Prisma.PaymentUncheckedCreateWithoutBookingInput> = {
    status: 'SUCCESS',
    paidAt: new Date(),
  },
) => {
  const number = ++sequence;
  return prisma.booking.create({
    data: {
      code: `OWN${number}`,
      courtId,
      userId: customers[0]!.id,
      createdById: customers[0]!.id,
      source: 'ONLINE',
      status: 'CONFIRMED',
      startAt,
      endAt: new Date(startAt.getTime() + HOUR),
      totalAmount: 100_000,
      depositAmount: 30_000,
      payments: { create: { txnRef: `OWN${number}`, amount: 30_000, ...payment } },
      ...changes,
    },
    include: { payments: true },
  });
};
/** Waits for its payment. */
const hold = (startAt = EVENING, holdMs = 10 * MINUTE) =>
  booking(
    startAt,
    {
      status: holdMs > 0 ? 'PENDING_PAYMENT' : 'EXPIRED',
      holdExpiresAt: new Date(Date.now() + holdMs),
    },
    {},
  );

const stateOf = async ({ id }: { id: string }) => {
  const row = await prisma.booking.findUniqueOrThrow({
    where: { id },
    include: { payments: { orderBy: { txnRef: 'asc' } } },
  });
  return [row.status, ...row.payments.map((p) => `${p.status} ${p.refundAmount}`)].join(', ');
};

// Supertest sends a request when somebody waits for it, so each of these is a function
const pay = (on: number, txnRef: string) => async () => {
  const { status, body } = await sendIpn(server(on), reportOf({ txnRef, amount: 30_000 }));
  expect(status).toBe(200);
  return body.RspCode as string;
};
const post = (on: number, cookie: string, path: string, body?: object) => () =>
  api(server(on), cookie)
    .post(path)
    .send(body)
    .then((response) => response);
const cancel = (on: number, id: string, cookie: string) =>
  post(on, cookie, `bookings/${id}/cancel`);
const noShow = (on: number, id: string, cookie = owner.cookie) =>
  post(on, cookie, `owner/bookings/${id}/no-show`);
const giveBack = (on: number, paymentId: string) =>
  post(on, admins[on % 2]!.cookie, `admin/refunds/${paymentId}/complete`);
const walkIn = (on: number) =>
  post(on, owner.cookie, `owner/courts/${courtId}/walk-ins`, { ...range, customerName: 'Chị Ba' });
const block = (on: number, startMinute: number, endMinute: number) =>
  post(on, owner.cookie, `owner/courts/${courtId}/blocks`, { date, startMinute, endMinute });

/**
 * Runs `round` many times on an empty table and counts how the race ended. Prints the endings, to
 * show that it was a race.
 */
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

/** The first or the last one gets a head start of a few milliseconds, changing every round. */
function race<T extends readonly (() => Promise<unknown>)[]>(number: number, ...calls: T) {
  const lead = number - ROUNDS / 2;
  return Promise.all(
    calls.map((call, index) =>
      sleep(Math.abs(lead) * (lead < 0 ? index : calls.length - 1 - index)).then(call),
    ),
  ) as Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }>;
}

it('gives one hour to one of: the counter, a block, a late payment and three customers', () =>
  repeat(async (number) => {
    const late = await hold(EVENING, -1);
    const [atCounter, blocked, code, answers] = await race(
      number,
      walkIn(0),
      block(1, 1020, 1200),
      pay(0, late.payments[0]!.txnRef),
      () =>
        Promise.all(
          customers
            .slice(1, 4)
            .map((customer, index) =>
              book(server(index), customer, { ...range, courtId }).then((response) => response),
            ),
        ),
    );
    expect(code).toBe('00');
    const counts = countAnswers([atCounter, blocked, ...answers]);
    const state = await stateOf(late);
    const isLateIn = state === 'CONFIRMED, SUCCESS 0';
    if (!isLateIn) expect(state).toBe('EXPIRED, REFUND_PENDING 30000');
    expect(counts).toEqual({ ...(!isLateIn && { '201': 1 }), '409 SLOT_TAKEN': isLateIn ? 5 : 4 });

    if (isLateIn) return 'late payment';
    if (atCounter.status === 201) return 'counter';
    return blocked.status === 201 ? 'block' : 'customer';
  }));

it('blocks a whole day, or none of it when only one of five hours is booked first', () =>
  repeat(async (number) => {
    const [blocked, answers] = await race(number, block(0, 0, 1440), () =>
      Promise.all(
        customers.slice(0, 5).map((customer, index) =>
          book(server(index), customer, {
            ...{ courtId, date, startMinute: 600 + 60 * index, endMinute: 660 + 60 * index },
          }).then((response) => response),
        ),
      ),
    );
    const sold = countAnswers(answers)['201'] ?? 0;
    expect([blocked.status, sold > 0]).toEqual(sold > 0 ? [409, true] : [201, false]);
    // While the block waited, or after it failed, every other hour was still for sale
    expect(countAnswers(answers)).toEqual(sold > 0 ? { '201': 5 } : { '409 SLOT_TAKEN': 5 });
    return sold > 0 ? 'customers' : 'block';
  }));

it('gives back the right amount when the owner, the customer and VNPay come together', () =>
  repeat(async (number) => {
    // 10 hours before: 50% when the customer cancels first, 100% when the owner does
    const start = new Date(Math.ceil((Date.now() + 10 * HOUR) / (30 * MINUTE)) * 30 * MINUTE);
    const wanted = await hold(start);
    const [byOwner, code, byCustomer] = await race(
      number,
      cancel(0, wanted.id, owner.cookie),
      pay(1, wanted.payments[0]!.txnRef),
      cancel(1, wanted.id, customers[0]!.cookie),
    );
    expect(code).toBe('00');
    expect(byCustomer.status).toBe(200); // before the start customers can always cancel
    const state = await stateOf(wanted);
    if (byOwner.status === 409) {
      // It was not paid yet when the owner asked
      expect(byOwner.body.code).toBe('INVALID_STATUS');
      expect(['CANCELLED, REFUND_PENDING 15000', 'CANCELLED, REFUND_PENDING 30000']).toContain(
        state,
      );
      return `owner too early, ${state}`;
    }
    expect(byOwner.status).toBe(200);
    // Both answers tell about the same cancellation, the first one
    expect(byOwner.body.cancelledAt).toBe(byCustomer.body.cancelledAt);
    const { cancelledBy } = byOwner.body;
    expect(byCustomer.body.cancelledBy).toBe(cancelledBy);
    // Half of it only goes with the name of the customer
    if (cancelledBy === 'OWNER') expect(state).toBe('CANCELLED, REFUND_PENDING 30000');
    else expect(cancelledBy).toBe('CUSTOMER');
    return `${state} by ${cancelledBy}`;
  }));

it('is either cancelled or missed when the game starts at that moment', () =>
  repeat(async (number) => {
    // Both servers run in this process and share its clock, which jumps during the calls
    freezeTime(new Date(EVENING.getTime() - 1));
    const [customerCookie, ownerCookie] = [
      await cookieFor(servers[0], customers[0]!.id),
      await cookieFor(servers[0], owner.id),
    ];
    const paid = await booking(EVENING);
    const by = number % 3 === 0 ? customerCookie : ownerCookie;
    const [cancelled, , missed] = await Promise.all([
      cancel(0, paid.id, by)(),
      sleep(number).then(() => jest.setSystemTime(EVENING)),
      noShow(1, paid.id, ownerCookie)(),
    ]);
    jest.useRealTimers();
    const answers = [cancelled.status, missed.status].join(' ');
    const expected: Record<string, string> = {
      '200 409': `CANCELLED, ${by === ownerCookie ? 'REFUND_PENDING 30000' : 'SUCCESS 0'}`,
      '409 200': 'NO_SHOW, SUCCESS 0',
      '409 409': 'CONFIRMED, SUCCESS 0', // one came too late and the other too early
    };
    expect(await stateOf(paid)).toBe(expected[answers]);
    return expected[answers]!;
  }));

// The race above rarely meets this moment, so here the cancellation is held up on purpose
it('does not turn a cancellation that has already begun into a no-show', async () => {
  freezeTime(new Date(EVENING.getTime() - 1));
  const cookie = await cookieFor(servers[0], owner.id);
  const paid = await booking(EVENING);
  const { answers } = await other.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE booking_id = ${paid.id}::uuid FOR UPDATE`;
      const cancelled = cancel(0, paid.id, cookie)();
      await untilWaiting(prisma); // it has decided on the refund and wants to write it down
      jest.setSystemTime(EVENING);
      const missed = noShow(1, paid.id, cookie)();
      await untilWaiting(prisma, 2);
      return { answers: [cancelled, missed] };
    },
    { timeout: 30_000 },
  );
  expect((await Promise.all(answers)).map(({ status }) => status)).toEqual([200, 409]);
  expect(await stateOf(paid)).toBe('CANCELLED, REFUND_PENDING 30000');
});

it('remembers a no-show, whatever the job and late cancellations do', () =>
  repeat(async (number) => {
    const over = new Date(
      Math.floor((Date.now() - 2 * HOUR) / (30 * MINUTE)) * 30 * MINUTE, // it ended an hour ago
    );
    const paid = await booking(over);
    const [missed, again, , , byOwner, byCustomer] = await race(
      number,
      noShow(0, paid.id),
      noShow(1, paid.id),
      () => servers[0].get(BookingStatusJob).run(),
      () => servers[1].get(BookingStatusJob).run(),
      cancel(0, paid.id, owner.cookie),
      cancel(1, paid.id, customers[0]!.cookie),
    );
    expect([missed.status, again.status]).toEqual([200, 200]);
    expect(countAnswers([byOwner, byCustomer])).toEqual({ '409 BOOKING_STARTED': 2 });
    await servers[0].get(BookingStatusJob).run();
    expect(await stateOf(paid)).toBe('NO_SHOW, SUCCESS 0');
    return 'missed';
  }));

it('gives money back once, and never before there is something to give back', () =>
  repeat(async (number) => {
    const paid = await booking(EVENING);
    const paymentId = paid.payments[0]!.id;
    // The admins always press together: first too early, in the later rounds after the owner
    const [cancelled, first, second] = await Promise.all([
      cancel(0, paid.id, owner.cookie)(),
      sleep(3 * number).then(giveBack(0, paymentId)),
      sleep(3 * number).then(giveBack(1, paymentId)),
    ]);
    expect(cancelled.status).toBe(200);
    // An admin who comes before the cancellation finds nothing to do
    for (const { status, body } of [first, second]) {
      if (status !== 200) expect([status, body.code]).toEqual([409, 'INVALID_STATUS']);
    }
    const done = [first, second].filter(({ status }) => status === 200);
    const { refundedById } = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    for (const { body } of done) {
      expect(body.refundedAt).toBe(done[0]!.body.refundedAt);
      expect(body.refundedBy).toBe(`Admin ${refundedById}`);
    }
    expect(await stateOf(paid)).toBe(
      `CANCELLED, ${done.length > 0 ? 'REFUNDED' : 'REFUND_PENDING'} 30000`,
    );
    const winner = admins.findIndex(({ id }) => id === refundedById) + 1;
    return `${done.length} of 2 admins${winner ? `, number ${winner} first` : ''}`;
  }));

/** Reads the whole table into the model, which then calculates the dashboard in its own way. */
async function modelOfDatabase(): Promise<Model> {
  const model = new Model(
    [{ venue: 0, open: 0, close: 1440, pricePerHour: 100_000, isOn: true, since: -Infinity }],
    Date.now(),
  );
  const states: Record<string, ModelBooking['state']> = {
    ...{ PENDING_PAYMENT: 'WAITING', EXPIRED: 'WAITING', CANCELLED: 'CANCELLED' },
    ...{ CONFIRMED: 'BOOKED', COMPLETED: 'BOOKED', NO_SHOW: 'MISSED' },
  };
  const rows = await prisma.booking.findMany({ include: { payments: true } });
  model.bookings = rows.map((row): ModelBooking => ({
    ...{ id: row.id, source: row.source, court: 0, state: states[row.status]! },
    ...{ start: row.startAt.getTime(), end: row.endAt.getTime() },
    ...{ total: row.totalAmount, deposit: row.depositAmount, payments: row.payments },
    holdEnds: row.holdExpiresAt?.getTime() ?? 0,
  }));
  return model;
}

it('keeps bookings, money and the dashboard right when all of this happens together', async () => {
  const random = randomFrom(5);
  const endings: Record<string, number> = {};
  const problems: string[] = [];
  /** Calls that may lose the race, and what they are told then. */
  const attempt =
    (
      name: string,
      call: () => Promise<{ status: number; body: { code?: string } }>,
      ok: string[],
    ) =>
    async () => {
      const { status, body } = await call();
      if (status >= 300 && !ok.includes(body.code ?? '')) {
        problems.push(`${name}: ${status} ${body.code}`);
      }
    };

  for (let round = 0; round < 12; round++) {
    await clear();
    const half = 30 * MINUTE;
    const calls: (() => Promise<unknown>)[] = [];
    const now = Date.now();

    // Games of the last two hours: some are missed, all of them should be completed
    for (let index = 0; index < 4; index++) {
      const start = new Date(Math.floor((now - (index + 1) * HOUR) / half) * half);
      const paid = await booking(start, {}, { status: 'SUCCESS', paidAt: new Date() });
      if (random(2) === 0) calls.push(attempt('no-show', noShow(random(2), paid.id), []));
      if (random(2) === 0) {
        const { cookie } = random(2) === 0 ? owner : customers[0]!;
        calls.push(attempt('late cancel', cancel(random(2), paid.id, cookie), ['BOOKING_STARTED']));
      }
    }
    // Paid games of the evening in two days, and holds that are still open or already over
    const paidRefs = new Set<string>();
    for (let index = 0; index < 5; index++) {
      const start = new Date(EVENING.getTime() + (index - 2) * HOUR);
      const kind = random(3);
      const one = kind === 0 ? await booking(start) : await hold(start, kind === 1 ? 600_000 : -1);
      const [payment] = one.payments;
      if (kind > 0 && random(4) > 0) {
        paidRefs.add(payment!.txnRef);
        for (let times = 0; times <= random(2); times++) {
          calls.push(async () => {
            const code = await pay(times, payment!.txnRef)();
            if (!['00', '02'].includes(code)) problems.push(`IPN: ${code}`);
          });
        }
      }
      if (random(2) === 0) {
        calls.push(
          attempt('owner', cancel(random(2), one.id, owner.cookie), ['INVALID_STATUS']),
          // Later than the others, or there would hardly ever be something to give back
          attempt('admin', () => sleep(40).then(giveBack(0, payment!.id)), ['INVALID_STATUS']),
          attempt('admin', () => sleep(40).then(giveBack(1, payment!.id)), ['INVALID_STATUS']),
        );
      }
      if (random(3) === 0) {
        calls.push(
          attempt('customer', cancel(random(2), one.id, customers[0]!.cookie), ['INVALID_STATUS']),
        );
      }
    }
    // Others who want the same evening
    const from = 960 + 30 * random(8);
    calls.push(
      attempt('walk-in', walkIn(random(2)), ['SLOT_TAKEN']),
      attempt('block', block(random(2), from, from + 30 + 30 * random(6)), ['SLOT_TAKEN']),
      ...customers.slice(1, 5).map((customer, index) => {
        const startMinute = 960 + 30 * random(8);
        const wanted = { courtId, date, startMinute, endMinute: startMinute + 60 };
        return attempt('book', () => book(server(index), customer, wanted).then((r) => r), [
          'SLOT_TAKEN',
        ]);
      }),
      ...servers.map((one) => () => one.get(BookingStatusJob).run()),
    );
    // Somebody looks at the dashboard all the time
    const summary = (path = '') =>
      api(server(random(2)), owner.cookie).get(
        `owner/reports/summary?from=${dateIn(-1)}&to=${dateIn(3)}${path}`,
      );
    calls.push(async () => expect((await summary()).status).toBe(200));

    await Promise.all(calls.map((call) => sleep(random(60)).then(call)));

    expect(await brokenRules(prisma)).toEqual([]);
    const rows = await prisma.payment.findMany({ include: { booking: true } });
    // Money that arrived is on record, whatever happened to the booking
    for (const row of rows) {
      if (paidRefs.has(row.txnRef)) expect(row.paidAt).not.toBeNull();
      const ending = `${row.booking.status} ${row.status} ${row.refundAmount}`;
      endings[ending] = (endings[ending] ?? 0) + 1;
    }
    const model = await modelOfDatabase();
    const first = instantOf(dateIn(-1), 0).getTime();
    const { body } = await summary();
    expect(body).toMatchObject({
      ...model.figures(first, first + 5 * DAY),
      revenueByDay: model
        .figures(first, first + 5 * DAY)
        .revenueByDay.map((revenue, day) => ({ date: dateIn(day - 1), revenue })),
    });
  }
  process.stdout.write(`all together: ${JSON.stringify(endings)}\n`);
  expect(problems).toEqual([]);
});

// PostgreSQL ends a deadlock by itself and the app tries again, so no answer above would show it
it('needed no help of PostgreSQL to end a deadlock', async () => {
  await sleep(1_500); // the counter is updated at most once a second
  const [row] = await prisma.$queryRaw<{ deadlocks: number }[]>`
    SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()`;
  expect(row!.deadlocks).toBe(0);
});
