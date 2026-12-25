import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AdminRefundListResponse } from '@courtbook/shared';
import { SafeLogger } from '../../src/common/logging/safe-logger';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { cookieFor, createCustomers, type Customer, freezeTime } from './helpers';
import {
  addPayment,
  callIpn,
  createUnpaid,
  openReturn,
  signedQuery,
  vnpayEnv,
} from './vnpay-helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let courtId: string;
let owner: { id: string; cookie: string };
let admin: { id: string; cookie: string };
let customer: Customer;
let other: Customer;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: vnpayEnv });
  await app.listen(0);
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  admin = await signUp(app, 'admin@example.test', 'ADMIN');
  courtId = (await createVenue(app, owner.id)).courts[0]!.id;
  [customer, other] = (await createCustomers(app, 2)) as [Customer, Customer];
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

const MINUTE = 60_000;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

const unpaid = (overrides: Parameters<typeof createUnpaid>[3] = {}) =>
  createUnpaid(app, { courtId, userId: customer.id }, dateIn(1), overrides);

/** What the database says now. */
const saved = async ({ booking, payment }: Awaited<ReturnType<typeof unpaid>>) => ({
  booking: (await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status,
  payment: (await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status,
});

const success = (txnRef: string, fields = {}) => signedQuery({ vnp_TxnRef: txnRef, ...fields });

const answer = async (query: string, server = app) => {
  const response = await callIpn(server, query);
  expect(response.status).toBe(200);
  expect(Object.keys(response.body)).toEqual(['RspCode', 'Message']);
  return response.body.RspCode as string;
};

/** Everything the server writes during `work`, with the logger of main.ts. */
async function logOf(server: TestApp, work: () => Promise<unknown>) {
  const lines: string[] = [];
  const spies = [process.stdout, process.stderr].map((stream) =>
    jest.spyOn(stream, 'write').mockImplementation((text) => {
      lines.push(String(text));
      return true;
    }),
  );
  try {
    server.useLogger(new SafeLogger());
    await work();
  } finally {
    server.useLogger(false);
    for (const spy of spies) spy.mockRestore();
  }
  return lines.join('');
}

function expectNoSecrets(logged: string) {
  expect(logged).not.toContain(vnpayEnv.VNP_HASH_SECRET);
  expect(logged).not.toMatch(/vnp_|[0-9a-f]{128}|vpcpay/i);
}

describe('a successful payment', () => {
  it('confirms the booking', async () => {
    const { booking, payment } = await unpaid();
    expect(await answer(success(payment.txnRef))).toBe('00');

    const { body } = await api(app, customer.cookie).get(`bookings/${booking.id}`);
    expect(body).toMatchObject({ status: 'CONFIRMED', depositAmount: 48_000 });
    expect(body.payments).toEqual([
      expect.objectContaining({ status: 'SUCCESS', amount: 48_000, refundAmount: 0 }),
    ]);
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(row).toMatchObject({ providerTxnNo: '14226112', responseCode: '00' });
    expect(Math.abs(row.paidAt!.getTime() - Date.now())).toBeLessThan(5_000);
  });

  it('works from the link to the confirmed booking', async () => {
    const booking = await createBooking(
      app,
      { courtId, userId: customer.id },
      dateIn(1),
      1080,
      1140,
      {
        status: 'PENDING_PAYMENT',
        holdExpiresAt: new Date(Date.now() + 10 * MINUTE),
      },
    );
    const { body } = await api(app, customer.cookie).post(`bookings/${booking.id}/payments`);
    const sent = new URL(body.paymentUrl).searchParams;
    const query = signedQuery({
      vnp_TxnRef: sent.get('vnp_TxnRef')!,
      vnp_Amount: sent.get('vnp_Amount')!,
      vnp_OrderInfo: sent.get('vnp_OrderInfo')!,
    });
    expect(await answer(query)).toBe('00');
    const { status } = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(status).toBe('CONFIRMED');
  });

  it('is processed once when VNPay sends it twice', async () => {
    const unpaidBooking = await unpaid();
    const query = success(unpaidBooking.payment.txnRef);
    expect(await answer(query)).toBe('00');
    const before = await prisma.payment.findMany();

    expect(await answer(query)).toBe('02');
    expect(await prisma.payment.findMany()).toEqual(before);
    expect(await saved(unpaidBooking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
  });
});

describe('a call that is not accepted', () => {
  it.each([
    ['a wrong signature', '97', (ref: string) => signedQuery({ vnp_TxnRef: ref }, 'other secret')],
    ['no signature', '97', (ref: string) => success(ref).replace(/&vnp_SecureHash=.*/, '')],
    ['an amount changed on the way', '97', (ref: string) => success(ref).replace('=4800000', '=1')],
    ['a repeated number', '97', (ref: string) => `${success('NOBODY')}&vnp_TxnRef=${ref}`],
    ['a number written as a list', '97', (ref: string) => `${success(ref)}&vnp_TxnRef[]=x`],
    ['an empty query', '97', () => ''],
    ['one dong less', '04', (ref: string) => success(ref, { vnp_Amount: '4799900' })],
    ['one dong more', '04', (ref: string) => success(ref, { vnp_Amount: '4800100' })],
    [
      'the amount without the factor 100',
      '04',
      (ref: string) => success(ref, { vnp_Amount: '48000' }),
    ],
    ['an unknown payment', '01', () => success('NOBODY')],
    ['an amount that is no number', '99', (ref: string) => success(ref, { vnp_Amount: '4.8e6' })],
    ['no response code', '99', (ref: string) => success(ref, { vnp_ResponseCode: undefined })],
    ['no status', '99', (ref: string) => success(ref, { vnp_TransactionStatus: undefined })],
  ])('with %s answers %s and changes nothing', async (_name, code, queryFor) => {
    const booking = await unpaid();
    expect(await answer(queryFor(booking.payment.txnRef))).toBe(code);
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'PENDING' });
  });

  // The customer has this address, and it is signed with the same secret as an IPN
  it('is our own payment link', async () => {
    const { booking } = await unpaid();
    const { body } = await api(app, customer.cookie).post(`bookings/${booking.id}/payments`);
    const { search } = new URL(body.paymentUrl);
    expect(await answer(search.slice(1))).toBe('99');
    expect(await answer(`${search.slice(1)}&vnp_ResponseCode=00&vnp_TransactionStatus=00`)).toBe(
      '97',
    );
    expect(await prisma.payment.count({ where: { status: { not: 'PENDING' } } })).toBe(0);
  });

  it('can still be followed by the right one', async () => {
    const booking = await unpaid();
    const { txnRef } = booking.payment;
    expect(await answer(signedQuery({ vnp_TxnRef: txnRef }, 'other secret'))).toBe('97');
    expect(await answer(success(txnRef, { vnp_Amount: '100' }))).toBe('04');
    expect(await answer(success(txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
  });
});

describe('a failed payment', () => {
  it.each([
    ['24', '02'],
    ['11', '02'],
    ['00', '02'],
    ['00', '01'],
    ['99', '00'],
    // Nothing here says that money was taken, see isPaidButSuspected
    ['24', '07'],
    ['', ''],
  ])('with code "%s" and status "%s" leaves the booking on hold', async (code, status) => {
    const booking = await unpaid();
    const query = success(booking.payment.txnRef, {
      vnp_ResponseCode: code,
      vnp_TransactionStatus: status,
    });
    expect(await answer(query)).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'FAILED' });
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: booking.payment.id } });
    expect(row).toMatchObject({ paidAt: null, refundAmount: 0, responseCode: code });
  });

  it('can be followed by a second attempt that succeeds', async () => {
    const first = await unpaid();
    expect(await answer(success(first.payment.txnRef, { vnp_ResponseCode: '24' }))).toBe('00');
    const { body } = await api(app, customer.cookie).post(`bookings/${first.booking.id}/payments`);
    expect(await answer(success(body.txnRef))).toBe('00');
    expect(await saved(first)).toEqual({ booking: 'CONFIRMED', payment: 'FAILED' });
  });
});

// A second card on the page of VNPay, or a bank that changed its answer. Decided by the user: the
// customer must not lose money because of what VNPay said first.
describe('a payment that failed first and then took the money', () => {
  const failed = async (overrides: Parameters<typeof unpaid>[0] = {}) => {
    const created = await unpaid(overrides);
    const query = success(created.payment.txnRef, {
      vnp_ResponseCode: '24',
      vnp_TransactionStatus: '02',
    });
    expect(await answer(query)).toBe('00');
    expect((await saved(created)).payment).toBe('FAILED');
    return { ...created, failure: query };
  };
  const paymentOf = ({ payment }: { payment: { id: string } }) =>
    prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });

  it('confirms the booking while it is on hold, whatever VNPay says after that', async () => {
    const booking = await failed();
    const query = success(booking.payment.txnRef);
    expect(await answer(query)).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
    const row = await paymentOf(booking);
    expect(row).toMatchObject({ responseCode: '00', refundAmount: 0, paidAt: expect.any(Date) });

    expect(await answer(query)).toBe('02');
    expect(await answer(booking.failure)).toBe('02');
    expect(await paymentOf(booking)).toEqual(row);
    expect((await saved(booking)).booking).toBe('CONFIRMED');
  });

  it('confirms a booking whose hold is over, when the slot is still free', async () => {
    const booking = await failed({ status: 'EXPIRED', holdExpiresAt: minutesAgo(1) });
    expect(await answer(success(booking.payment.txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
  });

  it.each(['somebody else has the slot', 'the game has started'])(
    'goes back in full when %s',
    async (reason) => {
      const booking = await failed({ status: 'EXPIRED', holdExpiresAt: minutesAgo(1) });
      if (reason === 'the game has started') freezeTime(booking.booking.startAt);
      else await createBooking(app, { courtId, userId: other.id }, dateIn(1), 1110, 1170);
      expect(await answer(success(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: 'EXPIRED', payment: 'REFUND_PENDING' });
      expect((await paymentOf(booking)).refundAmount).toBe(48_000);
    },
  );

  it('goes back in full when the booking was cancelled', async () => {
    const booking = await failed();
    await api(app, customer.cookie).post(`bookings/${booking.booking.id}/cancel`).expect(200);
    expect(await answer(success(booking.payment.txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CANCELLED', payment: 'REFUND_PENDING' });
  });

  it('goes back in full when another attempt has paid the booking', async () => {
    const booking = await failed();
    const second = await addPayment(app, booking.booking);
    expect(await answer(success(second.txnRef))).toBe('00');
    expect(await answer(success(booking.payment.txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'REFUND_PENDING' });
    expect((await paymentOf({ payment: second })).status).toBe('SUCCESS');
  });

  it.each([
    ['07', '07'],
    ['00', '07'],
  ])('goes back in full with the codes %s and %s', async (code, status) => {
    const booking = await failed();
    const fields = { vnp_ResponseCode: code, vnp_TransactionStatus: status };
    expect(await answer(success(booking.payment.txnRef, fields))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'REFUND_PENDING' });
  });

  it('still needs the right amount, and a second failure changes nothing', async () => {
    const booking = await failed();
    const before = await paymentOf(booking);
    const { txnRef } = booking.payment;
    expect(await answer(success(txnRef, { vnp_Amount: '100' }))).toBe('04');
    expect(await answer(booking.failure)).toBe('02');
    expect(await answer(success(txnRef, { vnp_ResponseCode: '51' }))).toBe('02');
    expect(await paymentOf(booking)).toEqual(before);
  });
});

it.each(['SUCCESS', 'REFUND_PENDING', 'REFUNDED'] as const)(
  'answers 02 for a payment that is %s, whatever VNPay says',
  async (status) => {
    const { booking } = await unpaid({ status: 'CONFIRMED' });
    const payment = await addPayment(app, booking, { status, paidAt: minutesAgo(5) });
    for (const code of ['00', '07', '24']) {
      expect(await answer(success(payment.txnRef, { vnp_ResponseCode: code }))).toBe('02');
    }
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(payment);
  },
);

// VNPay took the money and suspects fraud. Decided by the user: never confirm, give it back.
describe('a payment that VNPay suspects', () => {
  const suspected = (txnRef: string, code = '07', status = '07') =>
    success(txnRef, { vnp_ResponseCode: code, vnp_TransactionStatus: status });

  it.each([
    ['07', '07'],
    ['07', '00'],
    ['07', '02'],
    ['00', '07'],
  ])(
    'with code %s and status %s goes back in full, and the booking stays on hold',
    async (code, status) => {
      const booking = await unpaid();
      expect(await answer(suspected(booking.payment.txnRef, code, status))).toBe('00');
      expect(await saved(booking)).toEqual({
        booking: 'PENDING_PAYMENT',
        payment: 'REFUND_PENDING',
      });
      const row = await prisma.payment.findUniqueOrThrow({ where: { id: booking.payment.id } });
      expect(row).toMatchObject({
        refundAmount: 48_000,
        paidAt: expect.any(Date),
        responseCode: code,
        providerTxnNo: '14226112',
      });

      expect(await answer(suspected(booking.payment.txnRef, code, status))).toBe('02');
      // Not even a success later on can use this payment
      expect(await answer(success(booking.payment.txnRef))).toBe('02');
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toEqual(row);
    },
  );

  it('still needs the right signature and amount', async () => {
    const booking = await unpaid();
    const { txnRef } = booking.payment;
    const fields = { vnp_TxnRef: txnRef, vnp_ResponseCode: '07' };
    expect(await answer(signedQuery(fields, 'other secret'))).toBe('97');
    expect(await answer(signedQuery({ ...fields, vnp_Amount: '100' }))).toBe('04');
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'PENDING' });
  });

  it('can be followed by another attempt that confirms the booking', async () => {
    const first = await unpaid();
    await answer(suspected(first.payment.txnRef));
    const { body } = await api(app, customer.cookie).post(`bookings/${first.booking.id}/payments`);
    expect(await answer(success(body.txnRef))).toBe('00');
    expect(await saved(first)).toEqual({ booking: 'CONFIRMED', payment: 'REFUND_PENDING' });
    const second = await prisma.payment.findUniqueOrThrow({ where: { txnRef: body.txnRef } });
    expect(second).toMatchObject({ status: 'SUCCESS', refundAmount: 0 });
  });

  it.each(['EXPIRED', 'CANCELLED', 'CONFIRMED'] as const)(
    'does not change a booking that is %s',
    async (status) => {
      const booking = await unpaid({ status });
      expect(await answer(suspected(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: status, payment: 'REFUND_PENDING' });
    },
  );

  it('is no revenue and nothing to refund twice when the booking is cancelled', async () => {
    const created = await unpaid();
    await answer(suspected(created.payment.txnRef));
    const { body } = await api(app, customer.cookie).post(`bookings/${created.booking.id}/cancel`);
    expect(body.status).toBe('CANCELLED');
    expect(body.payments).toEqual([
      expect.objectContaining({ status: 'REFUND_PENDING', amount: 48_000, refundAmount: 48_000 }),
    ]);
    const day = dateIn(1);
    const report = await api(app, owner.cookie)
      .get('owner/reports/summary')
      .query({ from: day, to: day });
    expect(report.body).toMatchObject({ revenue: 0, bookingCount: 0 });
  });
});

// All of them wait for the admin, but only some need a second look before the money is sent
describe('the warning in the list of refunds', () => {
  const report = (txnRef: string, code: string, status: string) =>
    answer(success(txnRef, { vnp_ResponseCode: code, vnp_TransactionStatus: status }));
  /** Whether the admin is warned about the only refund there is. */
  const isSuspected = async () => {
    const { body } = await api(app, admin.cookie).get('admin/refunds').expect(200);
    const { items } = body as AdminRefundListResponse;
    expect(items.map(({ status }) => status)).toEqual(['REFUND_PENDING']);
    return items[0]!.isSuspected;
  };

  it.each([
    ['07', '07'],
    ['07', '00'],
    ['00', '07'],
  ])('is there for the codes %s and %s, also once it is refunded', async (code, status) => {
    const { payment } = await unpaid();
    expect(await report(payment.txnRef, code, status)).toBe('00');
    expect(await isSuspected()).toBe(true);
    const done = await api(app, admin.cookie).post(`admin/refunds/${payment.id}/complete`);
    expect(done.body).toMatchObject({ status: 'REFUNDED', isSuspected: true });
  });

  it('is there when the suspicion comes after a failure', async () => {
    const { payment } = await unpaid();
    await report(payment.txnRef, '24', '02');
    await report(payment.txnRef, '00', '07');
    expect(await isSuspected()).toBe(true);
  });

  it('is not there for money that only came too late', async () => {
    const { payment } = await unpaid({ status: 'EXPIRED', holdExpiresAt: minutesAgo(1) });
    await createBooking(app, { courtId, userId: other.id }, dateIn(1), 1080, 1140);
    await report(payment.txnRef, '00', '00');
    expect(await isSuspected()).toBe(false);
  });

  it('is not there for a booking that was paid and then cancelled', async () => {
    const { booking, payment } = await unpaid();
    await report(payment.txnRef, '00', '00');
    await api(app, customer.cookie).post(`bookings/${booking.id}/cancel`).expect(200);
    expect(await isSuspected()).toBe(false);
  });

  // Only the call that took the money counts, not an earlier one
  it('is not there when only the failure before it had a 07', async () => {
    const { payment } = await unpaid({ status: 'CANCELLED' });
    await report(payment.txnRef, '24', '07');
    await report(payment.txnRef, '00', '00');
    expect(await isSuspected()).toBe(false);
  });

  // payment_events is only a history: it is limited, and written after the payment is saved
  describe('does not depend on payment_events', () => {
    afterEach(() => prisma.$executeRaw`DROP TRIGGER IF EXISTS no_event ON payment_events`);

    it('which a customer can fill by sending a signed failure again and again', async () => {
      const { payment } = await unpaid();
      for (let count = 0; count < 20; count++) await report(payment.txnRef, '24', '02');
      await report(payment.txnRef, '00', '07');
      expect(await prisma.paymentEvent.count({ where: { resultCode: '00' } })).toBe(1);
      expect(await isSuspected()).toBe(true);
    });

    it('which may not be saved', async () => {
      const { payment } = await unpaid();
      await prisma.$executeRaw`
        CREATE OR REPLACE FUNCTION no_event() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'broken on purpose'; END $$`;
      await prisma.$executeRaw`
        CREATE TRIGGER no_event BEFORE INSERT ON payment_events EXECUTE FUNCTION no_event()`;
      expect(await report(payment.txnRef, '00', '07')).toBe('00');
      expect(await prisma.paymentEvent.count()).toBe(0);
      expect(await isSuspected()).toBe(true);
    });
  });
});

describe('money that comes too late', () => {
  // The job writes EXPIRED once a minute. The result must be the same before and after it.
  describe.each(['EXPIRED', 'PENDING_PAYMENT'] as const)('while %s is stored', (status) => {
    const late = () => unpaid({ status, holdExpiresAt: minutesAgo(1) });

    it('confirms the booking when the slot is still free', async () => {
      const booking = await late();
      expect(await answer(success(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
    });

    it('goes back in full once the game has started', async () => {
      const booking = await late();
      freezeTime(booking.booking.startAt);
      expect(await answer(success(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: status, payment: 'REFUND_PENDING' });
    });

    it('still confirms the booking one millisecond before the game', async () => {
      const booking = await late();
      freezeTime(new Date(booking.booking.startAt.getTime() - 1));
      expect(await answer(success(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
    });
  });

  const expired = () => unpaid({ status: 'EXPIRED', holdExpiresAt: minutesAgo(1) });
  const takenBy = (overrides: Parameters<typeof createBooking>[5]) =>
    createBooking(app, { courtId, userId: other.id }, dateIn(1), 1110, 1170, overrides);

  it.each([
    ['a confirmed booking', { status: 'CONFIRMED' }],
    [
      'a customer who is paying',
      { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(Date.now() + 9 * MINUTE) },
    ],
    [
      'hours the owner has blocked',
      { status: 'CONFIRMED', source: 'BLOCK', depositAmount: 0, totalAmount: 0 },
    ],
  ] as const)('goes back in full when half of the slot belongs to %s', async (_name, overrides) => {
    const booking = await expired();
    const winner = await takenBy(overrides);
    expect(await answer(success(booking.payment.txnRef))).toBe('00');

    expect(await saved(booking)).toEqual({ booking: 'EXPIRED', payment: 'REFUND_PENDING' });
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: booking.payment.id } });
    expect(row).toMatchObject({
      refundAmount: 48_000,
      paidAt: expect.any(Date),
      responseCode: '00',
      providerTxnNo: '14226112',
    });
    const { status } = await prisma.booking.findUniqueOrThrow({ where: { id: winner.id } });
    expect(status).toBe(winner.status);
  });

  it('confirms the booking when the next customer did not pay in time either', async () => {
    const booking = await expired();
    const next = await takenBy({ status: 'PENDING_PAYMENT', holdExpiresAt: new Date() });
    expect(await answer(success(booking.payment.txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
    const { status } = await prisma.booking.findUniqueOrThrow({ where: { id: next.id } });
    expect(status).toBe('EXPIRED');
  });

  // Decided by the user: a hold always lasts 10 minutes, also across the start of the game
  it('is in time while the hold lasts, even after the start', async () => {
    const booking = await unpaid();
    await prisma.booking.update({
      where: { id: booking.booking.id },
      data: { holdExpiresAt: new Date(booking.booking.startAt.getTime() + 5 * MINUTE) },
    });
    freezeTime(new Date(booking.booking.startAt.getTime() + 4 * MINUTE));
    expect(await answer(success(booking.payment.txnRef))).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
  });
});

describe('money for a booking that needs none', () => {
  it.each(['CANCELLED', 'COMPLETED', 'NO_SHOW'] as const)(
    'goes back in full when the booking is %s',
    async (status) => {
      const booking = await unpaid({ status });
      expect(await answer(success(booking.payment.txnRef))).toBe('00');
      expect(await saved(booking)).toEqual({ booking: status, payment: 'REFUND_PENDING' });
      const row = await prisma.payment.findUniqueOrThrow({ where: { id: booking.payment.id } });
      expect(row.refundAmount).toBe(48_000);
    },
  );

  it('goes back in full when it is the second payment', async () => {
    const first = await unpaid();
    const second = await addPayment(app, first.booking);
    expect(await answer(success(first.payment.txnRef))).toBe('00');
    expect(await answer(success(second.txnRef))).toBe('00');

    expect(await saved(first)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({
      status: 'REFUND_PENDING',
      refundAmount: 48_000,
    });
  });
});

// Our own code always writes both together. Rows changed by hand must not make VNPay see 99 for
// ever, which is what the unique index payments_one_success_per_booking would lead to.
it('refunds a second payment also when the booking still waits for the first one', async () => {
  const first = await unpaid();
  await prisma.payment.update({ where: { id: first.payment.id }, data: { status: 'SUCCESS' } });
  const second = await addPayment(app, first.booking);
  expect(await answer(success(second.txnRef))).toBe('00');
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: second.id } });
  expect(row).toMatchObject({ status: 'REFUND_PENDING', refundAmount: 48_000 });
});

describe('when saving fails', () => {
  afterEach(() => prisma.$executeRaw`DROP TRIGGER IF EXISTS broken ON payments`);

  it('answers 99, undoes everything, and the next call of VNPay succeeds', async () => {
    const booking = await unpaid();
    const query = success(booking.payment.txnRef);
    // The booking is confirmed first, then this makes saving the payment fail
    await prisma.$executeRaw`
      CREATE OR REPLACE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'broken on purpose'; END $$`;
    await prisma.$executeRaw`
      CREATE TRIGGER broken BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION fail()`;

    expect(await answer(query)).toBe('99');
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'PENDING' });

    await prisma.$executeRaw`DROP TRIGGER broken ON payments`;
    expect(await answer(query)).toBe('00');
    expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });

    const events = await prisma.paymentEvent.findMany({ orderBy: { receivedAt: 'asc' } });
    expect(events.map(({ resultCode, paymentId }) => [resultCode, paymentId])).toEqual([
      ['99', booking.payment.id],
      ['00', booking.payment.id],
    ]);
  });

  // The money may have been taken, so the log must say which payment to look for
  it('answers 99 without a database, and logs the number of the payment', async () => {
    const offline = await createTestApp('postgresql://nobody:nothing@127.0.0.1:1/none', {
      env: vnpayEnv,
    });
    const logged = await logOf(offline, async () => {
      const response = await callIpn(offline, success('CBABC1231'));
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ RspCode: '99', Message: 'Unknown error' });
    });
    expect(logged).toContain('CBABC1231');
    expectNoSecrets(logged);

    // Anybody can call this address, and must not be able to write a line of the log
    const forged = await logOf(offline, () =>
      answer(`vnp_TxnRef=CB1%0A%1B[31m[Nest] forged ${'A'.repeat(500)}`, offline),
    );
    expect(forged).toContain('CB1');
    expect(forged).not.toContain('[Nest] forged');
    expect(forged).not.toContain('A'.repeat(50));
    await offline.close();
  });

  it('saves the call as usual when the secret is missing', async () => {
    const { payment } = await unpaid();
    const query = success(payment.txnRef);
    const incomplete = await createTestApp(container.getConnectionUri(), {
      env: { ...vnpayEnv, VNP_HASH_SECRET: '' },
    });
    expect(await answer(query, incomplete)).toBe('99');
    expect(await prisma.paymentEvent.findMany()).toEqual([
      expect.objectContaining({
        paymentId: null,
        // Nobody could check it
        signatureValid: false,
        resultCode: '99',
        rawPayload: Object.fromEntries(new URLSearchParams(query)),
      }),
    ]);
    await incomplete.close();
  });

  it.each(['VNP_TMN_CODE', 'VNP_PAY_URL', 'VNP_RETURN_URL'])(
    'does not need %s, which is only for new links',
    async (name) => {
      const booking = await unpaid();
      const query = success(booking.payment.txnRef);
      const incomplete = await createTestApp(container.getConnectionUri(), {
        env: { ...vnpayEnv, [name]: '' },
      });
      const { body } = await openReturn(incomplete, query).expect(200);
      expect(body).toMatchObject({ signatureValid: true, bookingId: booking.booking.id });
      expect(await answer(query, incomplete)).toBe('00');
      expect(await saved(booking)).toEqual({ booking: 'CONFIRMED', payment: 'SUCCESS' });
      await incomplete.close();
    },
  );
});

describe('payment_events', () => {
  const events = () => prisma.paymentEvent.findMany({ orderBy: { receivedAt: 'asc' } });

  it('keeps what VNPay sent and what we answered', async () => {
    const { payment } = await unpaid();
    const query = success(payment.txnRef);
    await answer(`${query}&utm_source=x`);
    expect(await events()).toEqual([
      expect.objectContaining({
        paymentId: payment.id,
        signatureValid: true,
        resultCode: '00',
        rawPayload: Object.fromEntries(new URLSearchParams(query)),
      }),
    ]);
  });

  it('does not connect an unsigned call to the payment it names', async () => {
    const { payment } = await unpaid();
    await answer(signedQuery({ vnp_TxnRef: payment.txnRef }, 'other secret'));
    expect(await events()).toEqual([
      expect.objectContaining({ paymentId: null, signatureValid: false, resultCode: '97' }),
    ]);
  });

  it('can store a NUL character, which jsonb does not allow', async () => {
    expect(await answer('vnp_TxnRef=a%00b&vnp_%00=1')).toBe('97');
    // Looking for this payment is already an error in PostgreSQL, and still the call is saved
    expect(await answer(success('a\0b'))).toBe('99');
    const payloads = (await events()).map(({ rawPayload }) => rawPayload);
    expect(payloads).toEqual([
      { vnp_TxnRef: 'ab', vnp_: '1' },
      expect.objectContaining({ vnp_TxnRef: 'ab' }),
    ]);
  });

  it('does not grow without end when strangers call', async () => {
    for (let count = 0; count < 25; count++) await answer(`vnp_TxnRef=${count}`);
    expect(await prisma.paymentEvent.count()).toBe(20);

    // A signed call still has room, and so has the one that matters
    expect(await answer(success('NOBODY'))).toBe('01');
    const { payment } = await unpaid();
    const query = success(payment.txnRef);
    expect(await answer(query)).toBe('00');
    // Whoever knows a signed address, like the customer, can repeat it as well
    for (let count = 0; count < 25; count++) expect(await answer(query)).toBe('02');
    expect(await prisma.paymentEvent.count({ where: { paymentId: payment.id } })).toBe(20);
    expect(await prisma.paymentEvent.count({ where: { signatureValid: true } })).toBe(21);

    // There is room again the next day
    await prisma.paymentEvent.updateMany({ data: { receivedAt: minutesAgo(24 * 60) } });
    await answer('vnp_TxnRef=tomorrow');
    expect(await prisma.paymentEvent.count({ where: { signatureValid: false } })).toBe(21);
  });
});

it('is not rate limited: all calls of VNPay come from the same addresses', async () => {
  const limited = await createTestApp(container.getConnectionUri(), {
    env: { ...vnpayEnv, RATE_LIMIT_ENABLED: 'true' },
  });
  for (let count = 0; count < 70; count++) {
    expect((await callIpn(limited, success('NOBODY'))).body.RspCode).toBe('01');
  }
  await limited.close();
});

describe('the return address', () => {
  it('only reads', async () => {
    const booking = await unpaid();
    const response = await openReturn(app, success(booking.payment.txnRef));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      signatureValid: true,
      reportedSuccess: true,
      bookingId: booking.booking.id,
      txnRef: booking.payment.txnRef,
    });
    expect(await saved(booking)).toEqual({ booking: 'PENDING_PAYMENT', payment: 'PENDING' });
    expect(await prisma.paymentEvent.count()).toBe(0);
  });

  it.each([
    ['24', '02'],
    ['00', '02'],
    ['02', '00'],
  ])('reports no success for code %s and status %s', async (code, status) => {
    const { payment, booking } = await unpaid();
    const { body } = await openReturn(
      app,
      success(payment.txnRef, { vnp_ResponseCode: code, vnp_TransactionStatus: status }),
    );
    expect(body).toMatchObject({ reportedSuccess: false, bookingId: booking.id });
  });

  it('says nothing about a booking without a valid signature', async () => {
    const { payment } = await unpaid();
    const nothing = {
      signatureValid: false,
      reportedSuccess: false,
      bookingId: null,
      txnRef: null,
    };
    for (const query of [
      '',
      `vnp_TxnRef=${payment.txnRef}`,
      signedQuery({ vnp_TxnRef: payment.txnRef }, 'other secret'),
      `${success(payment.txnRef)}&vnp_TxnRef=${payment.txnRef}`,
    ]) {
      expect((await openReturn(app, query)).body).toEqual(nothing);
    }
  });

  it('knows no booking for a payment of another system', async () => {
    expect((await openReturn(app, success('NOBODY'))).body).toEqual({
      signatureValid: true,
      reportedSuccess: true,
      bookingId: null,
      txnRef: 'NOBODY',
    });
  });
});

it('writes no secret, signature or payment link to the log', async () => {
  const logged = await logOf(app, async () => {
    const { booking, payment } = await unpaid();
    const cookie = await cookieFor(app, customer.id);
    await api(app, cookie).post(`bookings/${booking.id}/payments`);
    await answer(success(payment.txnRef));
    await answer(signedQuery({ vnp_TxnRef: 'x' }, 'other secret'));
    await openReturn(app, success(payment.txnRef));
  });
  expect(logged).toContain('Answered 00 for');
  expect(logged).toContain('Answered 97 for an unknown payment');
  expectNoSecrets(logged);
});
