import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { cookieFor, countAnswers, createCustomers, type Customer, freezeTime } from './helpers';
import { vnpayEnv } from './vnpay-helpers';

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
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

const MINUTE = 60_000;

/** A booking of tomorrow 18:00-19:00, on hold for `msLeft` more. */
const hold = (overrides: Parameters<typeof createBooking>[5] = {}, msLeft = 10 * MINUTE) =>
  createBooking(app, { courtId, userId: customer.id }, dateIn(1), 1080, 1140, {
    status: 'PENDING_PAYMENT',
    holdExpiresAt: new Date(Date.now() + msLeft),
    ...overrides,
  });

const pay = (bookingId: string, cookie = customer.cookie) =>
  api(app, cookie).post(`bookings/${bookingId}/payments`);

it('returns a link for the deposit that expires together with the hold', async () => {
  const booking = await hold();
  const response = await pay(booking.id);

  expect(response.status).toBe(201);
  expect(response.body).toEqual({
    paymentId: expect.any(String),
    txnRef: `${booking.code}1`,
    paymentUrl: expect.stringContaining(`${vnpayEnv.VNP_PAY_URL}?`),
    expiresAt: booking.holdExpiresAt!.toISOString(),
  });
  const sent = new URL(response.body.paymentUrl).searchParams;
  // 30.000 of 100.000 dong, times 100
  expect(sent.get('vnp_Amount')).toBe('3000000');
  expect(sent.get('vnp_TxnRef')).toBe(response.body.txnRef);

  expect(await prisma.payment.findMany()).toEqual([
    expect.objectContaining({
      id: response.body.paymentId,
      bookingId: booking.id,
      txnRef: response.body.txnRef,
      amount: 30_000,
      status: 'PENDING',
      paidAt: null,
    }),
  ]);
});

it('uses a new number for every attempt, also when they arrive together', async () => {
  const booking = await hold();
  const responses = await Promise.all(Array.from({ length: 8 }, () => pay(booking.id)));
  expect(countAnswers(responses)).toEqual({ '201': 8 });
  expect(responses.map(({ body }) => body.txnRef).sort()).toEqual(
    Array.from({ length: 8 }, (_, index) => `${booking.code}${index + 1}`),
  );
});

it('answers 404 for the booking of somebody else and for an unknown one', async () => {
  const booking = await hold();
  for (const response of [
    await pay(booking.id, stranger.cookie),
    await pay('00000000-0000-4000-8000-000000000000'),
  ]) {
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
  }
  expect((await pay(booking.id, '')).status).toBe(401);
  expect((await pay(booking.id, owner.cookie)).status).toBe(403);
  expect(await prisma.payment.count()).toBe(0);
});

it.each([
  ['CONFIRMED', 'INVALID_STATUS'],
  ['CANCELLED', 'INVALID_STATUS'],
  ['COMPLETED', 'INVALID_STATUS'],
  ['NO_SHOW', 'INVALID_STATUS'],
  ['EXPIRED', 'HOLD_EXPIRED'],
] as const)('refuses a booking that is %s with %s', async (status, code) => {
  const response = await pay((await hold({ status })).id);
  expect(response.status).toBe(409);
  expect(response.body.code).toBe(code);
  expect(await prisma.payment.count()).toBe(0);
});

describe('at the end of the hold', () => {
  it.each([
    [60_000, 201],
    [59_999, 409],
    [1, 409],
    // The status is still PENDING_PAYMENT, because the job has not run
    [0, 409],
  ])('with %d ms left it answers %d', async (msLeft, expected) => {
    freezeTime(new Date());
    const cookie = await cookieFor(app, customer.id);
    const response = await pay((await hold({}, msLeft)).id, cookie);
    expect(response.status).toBe(expected);
    if (expected === 409) expect(response.body.code).toBe('HOLD_EXPIRED');
    expect(await prisma.payment.count()).toBe(expected === 201 ? 1 : 0);
  });
});

it('is limited to 30 requests in a minute', async () => {
  const limited = await createTestApp(container.getConnectionUri(), {
    env: { ...vnpayEnv, RATE_LIMIT_ENABLED: 'true' },
  });
  const url = 'bookings/00000000-0000-4000-8000-000000000000/payments';
  for (let count = 1; count <= 30; count++) {
    expect((await api(limited, customer.cookie).post(url)).status).toBe(404);
  }
  expect((await api(limited, customer.cookie).post(url)).status).toBe(429);
  await limited.close();
});

it.each(Object.keys(vnpayEnv))('starts without %s, and only paying answers 503', async (name) => {
  const incomplete = await createTestApp(container.getConnectionUri(), {
    env: { ...vnpayEnv, [name]: '' },
  });
  const booking = await hold();
  const response = await api(incomplete, customer.cookie).post(`bookings/${booking.id}/payments`);
  expect(response.status).toBe(503);
  expect(response.body).toMatchObject({
    code: 'PAYMENT_UNAVAILABLE',
    message: 'Thanh toán online đang tạm ngưng. Vui lòng thử lại sau.',
  });
  // The names are for the log of the server, not for customers
  expect(JSON.stringify(response.body)).not.toContain('VNP_');
  expect(await prisma.payment.count()).toBe(0);
  expect((await api(incomplete, customer.cookie).get(`bookings/${booking.id}`)).status).toBe(200);
  await incomplete.close();
});
