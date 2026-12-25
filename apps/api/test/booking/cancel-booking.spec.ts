import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { api, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { book, cookieFor, createCustomers, type Customer, freezeTime } from './helpers';
import { addPayment, callIpn, createUnpaid, signedQuery, vnpayEnv } from './vnpay-helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
let prisma: PrismaService;
let owner: { id: string; cookie: string };
let courtId: string;
let customer: Customer;
let stranger: Customer;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), { env: vnpayEnv });
  await app.listen(0);
  prisma = app.get(PrismaService);
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  courtId = (await createVenue(app, owner.id)).courts[0]!.id;
  [customer, stranger] = (await createCustomers(app, 2)) as [Customer, Customer];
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

const HOUR = 60 * 60_000;

const unpaid = (overrides: Parameters<typeof createUnpaid>[3] = {}) =>
  createUnpaid(app, { courtId, userId: customer.id }, dateIn(3), overrides);

/** A confirmed booking with a paid deposit. */
async function paid(overrides: Parameters<typeof createUnpaid>[3] = {}) {
  const created = await unpaid({ status: 'CONFIRMED', ...overrides });
  await prisma.payment.update({
    where: { id: created.payment.id },
    data: { status: 'SUCCESS', paidAt: new Date() },
  });
  return created;
}

const cancel = (id: string, body?: object, cookie = customer.cookie) =>
  api(app, cookie).post(`bookings/${id}/cancel`).send(body);

/** Presses "cancel" `msBefore` the start of the booking. */
async function cancelBefore(booking: { id: string; startAt: Date }, msBefore: number) {
  freezeTime(new Date(booking.startAt.getTime() - msBefore));
  return cancel(booking.id, undefined, await cookieFor(app, customer.id));
}

const paymentOf = ({ payment }: { payment: { id: string } }) =>
  prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });

describe('the refund', () => {
  it.each([
    [24 * HOUR, 100, 48_000],
    [24 * HOUR - 1, 50, 24_000],
    [6 * HOUR, 50, 24_000],
    [6 * HOUR - 1, 0, 0],
    [1, 0, 0],
  ])('%d ms before the start is %d%% of the deposit', async (msBefore, _percent, refundAmount) => {
    const created = await paid();
    const response = await cancelBefore(created.booking, msBefore);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'CUSTOMER',
      cancellation: null,
    });
    const row = await prisma.booking.findUniqueOrThrow({ where: { id: created.booking.id } });
    expect(row.cancelledById).toBe(customer.id);
    expect(response.body.payments).toEqual([
      expect.objectContaining({
        status: refundAmount > 0 ? 'REFUND_PENDING' : 'SUCCESS',
        refundAmount,
      }),
    ]);
    expect(await paymentOf(created)).toMatchObject({ amount: 48_000, refundAmount });
  });

  it('is the amount that the customer was shown before', async () => {
    const { booking } = await paid();
    freezeTime(new Date(booking.startAt.getTime() - 7 * HOUR));
    const cookie = await cookieFor(app, customer.id);
    const before = await api(app, cookie).get(`bookings/${booking.id}`);
    expect(before.body.cancellation).toEqual({ refundPercent: 50, refundAmount: 24_000 });
    expect(before.body.cancelledBy).toBeNull();
    const after = await cancel(booking.id, undefined, cookie);
    expect(after.body.payments[0].refundAmount).toBe(24_000);
  });

  it('leaves other payments of the booking alone', async () => {
    const created = await paid();
    const failed = await addPayment(app, created.booking, { status: 'FAILED' });
    const twice = await addPayment(app, created.booking, {
      status: 'REFUND_PENDING',
      refundAmount: 48_000,
    });
    await cancelBefore(created.booking, 7 * HOUR);
    const rows = await prisma.payment.findMany();
    expect(new Map(rows.map((row) => [row.id, [row.status, row.refundAmount]]))).toEqual(
      new Map([
        [created.payment.id, ['REFUND_PENDING', 24_000]],
        [failed.id, ['FAILED', 0]],
        [twice.id, ['REFUND_PENDING', 48_000]],
      ]),
    );
  });
});

describe('an unpaid hold', () => {
  it('is cancelled at once and frees the slot', async () => {
    const created = await unpaid();
    const response = await cancel(created.booking.id);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'CANCELLED', cancelReason: null });
    expect(await paymentOf(created)).toMatchObject({ status: 'PENDING', refundAmount: 0 });

    const range = { courtId, date: dateIn(3), startMinute: 1080, endMinute: 1140 };
    expect((await book(app, stranger, range)).status).toBe(201);
  });

  it('gives everything back when the money comes after the cancellation', async () => {
    // Booked at the last moment. After a payment, cancelling now would give nothing back.
    const created = await unpaid();
    await prisma.booking.update({
      where: { id: created.booking.id },
      data: { holdExpiresAt: created.booking.startAt },
    });
    expect((await cancelBefore(created.booking, 1 * HOUR)).status).toBe(200);
    const { body } = await callIpn(app, signedQuery({ vnp_TxnRef: created.payment.txnRef }));
    expect(body.RspCode).toBe('00');
    expect(await paymentOf(created)).toMatchObject({
      status: 'REFUND_PENDING',
      refundAmount: 48_000,
    });
  });
});

it('changes nothing when it is pressed twice', async () => {
  const created = await paid();
  const first = await cancel(created.booking.id, { reason: 'Bận việc đột xuất.' });
  expect(first.body).toMatchObject({ cancelReason: 'Bận việc đột xuất.' });

  // Two days later the refund would only be 50%
  const second = await cancelBefore(created.booking, 7 * HOUR);
  expect(second.status).toBe(200);
  expect({ ...second.body, serverTime: '' }).toEqual({ ...first.body, serverTime: '' });
  expect(await paymentOf(created)).toMatchObject({ refundAmount: 48_000 });
});

describe('is refused', () => {
  const expectUnchanged = async (created: Awaited<ReturnType<typeof paid>>) => {
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: created.booking.id } });
    expect(booking).toMatchObject({ status: created.booking.status, cancelledAt: null });
    expect(await paymentOf(created)).toMatchObject({ refundAmount: 0 });
  };

  it('for the booking of somebody else', async () => {
    const created = await paid();
    const response = await cancel(created.booking.id, {}, stranger.cookie);
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect((await cancel('00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await cancel(created.booking.id, {}, '')).status).toBe(401);
    await expectUnchanged(created);
  });

  it.each([
    ['at the start', 0, {}],
    ['after the end, when the job has not run yet', -2 * HOUR, {}],
    ['when it is COMPLETED', -2 * HOUR, { status: 'COMPLETED' }],
    ['after a NO_SHOW', -2 * HOUR, { status: 'NO_SHOW' }],
  ] as const)('%s with BOOKING_STARTED', async (_name, msBefore, overrides) => {
    const created = await paid(overrides);
    const response = await cancelBefore(created.booking, msBefore);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('BOOKING_STARTED');
    await expectUnchanged(created);
  });

  it.each(['EXPIRED', 'PENDING_PAYMENT'] as const)(
    'when the hold is over and %s is stored',
    async (status) => {
      const created = await unpaid({ status, holdExpiresAt: new Date() });
      const response = await cancel(created.booking.id);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('INVALID_STATUS');
      await expectUnchanged(created);
    },
  );

  it('with a reason that is too long', async () => {
    const created = await paid();
    const response = await cancel(created.booking.id, { reason: 'x'.repeat(5_000) });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    await expectUnchanged(created);
  });
});
