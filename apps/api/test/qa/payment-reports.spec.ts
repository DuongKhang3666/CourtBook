import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { createCustomers, type Customer } from '../booking/helpers';
import { createVenue, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { HOUR, MINUTE, Model, type ModelBooking } from './booking-model';
import { brokenRules, fakeVnpay, type Outcome, reportOf, sendIpn } from './payment-helpers';

// VNPay may report the same payment several times, and change its mind. Here it says everything it
// can say, up to three times in a row, about a booking in every situation. No example is left out,
// so no combination has to be thought of first.

jest.setTimeout(240_000);

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let ownerId: string;
let customer: Customer;
let courtId: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: fakeVnpay });
  await app.listen(0);
  prisma = app.get(PrismaService);
  ownerId = (await signUp(app, 'owner@example.test', 'OWNER')).id;
  courtId = (await createVenue(app, ownerId)).courts[0]!.id;
  [customer] = (await createCustomers(app, 1)) as [Customer];
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const REPORTS = {
  // A status of 07 alone says nothing about the money, so this is still a failure
  failed: { vnpCode: '24', vnpStatus: '07' },
  paid: { vnpCode: '00', vnpStatus: '00' },
  '07': { vnpCode: '07', vnpStatus: '07' },
  '00+07': { vnpCode: '00', vnpStatus: '07' },
} satisfies Record<string, Outcome>;
type Report = keyof typeof REPORTS;
const ALL = Object.keys(REPORTS) as Report[];

/** What has happened to the booking before VNPay says anything about the payment. */
const SITUATIONS = [
  'on hold',
  'the hold is over',
  'the hold is over and the hour is sold',
  'the hold is over and the game has started',
  'cancelled without a payment',
  'paid by another attempt',
  'paid by another attempt and cancelled for half',
] as const;
type Situation = (typeof SITUATIONS)[number];

const DEPOSIT = 30_000;
const NOW = Math.floor(Date.now() / (30 * MINUTE)) * 30 * MINUTE;
let sequence = 0;

/** The same booking in the database and in the model. Every one gets its own hour. */
async function createBoth(situation: Situation, model: Model): Promise<ModelBooking> {
  const number = ++sequence;
  const isCancelled = situation.includes('cancelled');
  const isPaid = situation.startsWith('paid');
  const isOver = situation.startsWith('the hold is over');
  const start = isCancelled
    ? NOW + 10 * HOUR // these take no hour from each other
    : situation.endsWith('started')
      ? NOW // a hold that is over takes no hour either
      : NOW + (24 + number) * HOUR;
  const time = { court: 0, start, end: start + HOUR };
  const row = {
    ...{ courtId, startAt: new Date(time.start), endAt: new Date(time.end), totalAmount: 100_000 },
  };
  const holdEnds = isOver ? Date.now() - MINUTE : Date.now() + HOUR;
  const other = { txnRef: `OTHER${number}`, amount: DEPOSIT };
  const refund = isCancelled ? DEPOSIT / 2 : 0;
  const { id } = await prisma.booking.create({
    data: {
      ...{ ...row, code: `R${number}`, userId: customer.id, createdById: customer.id },
      ...{ source: 'ONLINE', depositAmount: DEPOSIT, holdExpiresAt: new Date(holdEnds) },
      status: isCancelled
        ? 'CANCELLED'
        : isPaid
          ? 'CONFIRMED'
          : isOver
            ? 'EXPIRED'
            : 'PENDING_PAYMENT',
      ...(isCancelled && { cancelledAt: new Date(), cancelledById: customer.id }),
      payments: {
        create: [
          { txnRef: `R${number}`, amount: DEPOSIT },
          ...(isPaid
            ? [
                {
                  ...{ ...other, paidAt: new Date(), refundAmount: refund },
                  status: isCancelled ? 'REFUND_PENDING' : 'SUCCESS',
                } satisfies Prisma.PaymentUncheckedCreateWithoutBookingInput,
              ]
            : []),
        ],
      },
    },
  });
  const booking: ModelBooking = {
    ...{ ...time, id, source: 'ONLINE', customer: 0, total: 100_000, deposit: DEPOSIT, holdEnds },
    state: isCancelled ? 'CANCELLED' : isPaid ? 'BOOKED' : 'WAITING',
    payments: [
      { txnRef: `R${number}`, amount: DEPOSIT, status: 'PENDING', refundAmount: 0 },
      ...(isPaid
        ? [{ ...other, status: isCancelled ? 'REFUND_PENDING' : 'SUCCESS', refundAmount: refund }]
        : []),
    ],
  };
  model.bookings.push(booking);

  if (situation.endsWith('sold')) {
    const sold = await prisma.booking.create({
      data: {
        ...{ ...row, code: `S${number}`, createdById: ownerId, customerName: 'Anh Tư' },
        ...{ source: 'WALK_IN', status: 'CONFIRMED', depositAmount: 0 },
      },
    });
    model.bookings.push({
      ...{ ...time, id: sold.id, source: 'WALK_IN', total: 100_000, deposit: 0, holdEnds: 0 },
      ...{ state: 'BOOKED', payments: [] },
    });
  }
  return booking;
}

const newModel = () =>
  new Model(
    [{ venue: 0, open: 0, close: 1440, pricePerHour: 100_000, isOn: true, since: -Infinity }],
    Date.now(),
  );

const paymentsOf = (bookingId: string) =>
  prisma.payment.findMany({ where: { bookingId }, orderBy: { txnRef: 'desc' } }); // R before OTHER

/** One payment in a few words, with the two codes that it was decided by. */
const textOf = (status: string, refundAmount: number, codes?: (string | null)[]) =>
  `${status} ${refundAmount} ${codes?.some(Boolean) ? codes.join('+') : 'no codes'}`;

/** The status of the booking, of the payment that is reported, and of the other attempt. */
async function stateOf(bookingId: string) {
  const { status } = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  const payments = await paymentsOf(bookingId);
  return [
    status,
    ...payments.map((one) =>
      textOf(one.status, one.refundAmount, [one.responseCode, one.transactionStatus]),
    ),
  ];
}

async function report(booking: ModelBooking, name: Report) {
  const { txnRef } = booking.payments[0]!;
  const { status, body } = await sendIpn(
    app,
    reportOf({ txnRef, amount: DEPOSIT, ...REPORTS[name] }),
  );
  expect(status).toBe(200);
  return body.RspCode as string;
}

/** All lists of one, two or three reports. */
const lists = ALL.flatMap((one) => [
  [one],
  ...ALL.flatMap((two) => [[one, two], ...ALL.map((three) => [one, two, three])]),
]);

it.each(SITUATIONS)('up to three reports in every order: %s', async (situation) => {
  expect(lists).toHaveLength(4 + 16 + 64);
  const wrong: string[] = [];
  for (const reports of lists) {
    const model = newModel();
    const booking = await createBoth(situation, model);
    const payment = booking.payments[0]!;
    const answers: string[] = [];
    const expected: string[] = [];
    for (const name of reports) {
      const before = await paymentsOf(booking.id);
      const { vnpCode, vnpStatus } = REPORTS[name];
      const code = await report(booking, name);
      answers.push(code);
      expected.push(model.settle(payment.txnRef, DEPOSIT, [vnpCode, vnpStatus]));
      // "Already confirmed" means that not even the time of the last change is different
      if (code === '02') expect(await paymentsOf(booking.id)).toEqual(before);
    }
    const state = await stateOf(booking.id);
    const wanted = [
      model.statusOf(booking),
      ...booking.payments.map((one) => textOf(one.status, one.refundAmount, one.codes)),
    ];
    if (`${answers} ${state}` !== `${expected} ${wanted}`) {
      wrong.push(`${reports}: ${answers} ${state} instead of ${expected} ${wanted}`);
    }
    // Every call is on record, with what was answered
    const events = await prisma.paymentEvent.findMany({
      where: { payment: { txnRef: payment.txnRef } },
    });
    expect(events.map(({ resultCode }) => resultCode).sort()).toEqual([...answers].sort());
  }
  expect(wrong).toEqual([]);
  expect(await brokenRules(prisma)).toEqual([]);
});

// Worked out by hand from section 6.2, so that a mistake in the model shows as well
it.each<[Situation, Report[], codes: string, booking: string, reported: string, other?: string]>([
  ['on hold', ['failed'], '00', 'PENDING_PAYMENT', 'FAILED 0 24+07'],
  ['on hold', ['failed', 'paid'], '00 00', 'CONFIRMED', 'SUCCESS 0 00+00'],
  ['the hold is over', ['failed', 'paid'], '00 00', 'CONFIRMED', 'SUCCESS 0 00+00'],
  [
    'the hold is over and the hour is sold',
    ['failed', 'paid'],
    ...(['00 00', 'EXPIRED', 'REFUND_PENDING 30000 00+00'] as const),
  ],
  [
    'paid by another attempt',
    ['failed', 'paid'],
    ...(['00 00', 'CONFIRMED', 'REFUND_PENDING 30000 00+00', 'SUCCESS 0 no codes'] as const),
  ],
  [
    'cancelled without a payment',
    ['failed', 'paid'],
    ...(['00 00', 'CANCELLED', 'REFUND_PENDING 30000 00+00'] as const),
  ],
  [
    // Half of the deposit goes back by the rules of cancelling, and all of the second payment
    'paid by another attempt and cancelled for half',
    ['failed', 'paid'],
    ...([
      '00 00',
      'CANCELLED',
      'REFUND_PENDING 30000 00+00',
      'REFUND_PENDING 15000 no codes',
    ] as const),
  ],
  ['on hold', ['00+07', 'paid'], '00 02', 'PENDING_PAYMENT', 'REFUND_PENDING 30000 00+07'],
  ['on hold', ['failed', '00+07'], '00 00', 'PENDING_PAYMENT', 'REFUND_PENDING 30000 00+07'],
  ['on hold', ['paid', 'failed', '07'], '00 02 02', 'CONFIRMED', 'SUCCESS 0 00+00'],
  ['the hold is over', ['00+07'], '00', 'EXPIRED', 'REFUND_PENDING 30000 00+07'],
])('by hand: %s, then %j', async (situation, reports, codes, ...state) => {
  const booking = await createBoth(situation, newModel());
  const answers = [];
  for (const name of reports) answers.push(await report(booking, name));
  expect(answers.join(' ')).toBe(codes);
  expect(await stateOf(booking.id)).toEqual(state);
});
