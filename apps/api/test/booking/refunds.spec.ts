import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { AdminRefundListResponse } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { countAnswers, createCustomers, type Customer } from './helpers';
import { addPayment } from './vnpay-helpers';

let container: StartedPostgreSqlContainer;
let app: TestApp;
/** A second server on the same database. */
let secondApp: TestApp;
let prisma: PrismaService;
type Admin = { id: string; cookie: string; fullName: string };
let admin: Admin;
let secondAdmin: Admin;
let owner: { id: string; cookie: string };
let customer: Customer;
let venue: Awaited<ReturnType<typeof createVenue>>;
let booking: Awaited<ReturnType<typeof createBooking>>;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  secondApp = await createTestApp(container.getConnectionUri());
  await Promise.all([app.listen(0), secondApp.listen(0)]);
  prisma = app.get(PrismaService);
  const newAdmin = async (email: string, fullName: string): Promise<Admin> => {
    const user = await signUp(app, email, 'ADMIN');
    await prisma.user.update({ where: { id: user.id }, data: { fullName } });
    return { ...user, fullName };
  };
  admin = await newAdmin('admin@example.test', 'Trần Thu Hà');
  secondAdmin = await newAdmin('admin2@example.test', 'Lê Quang Minh');
  owner = await signUp(app, 'owner@example.test', 'OWNER');
  venue = await createVenue(app, owner.id);
  [customer] = (await createCustomers(app, 1)) as [Customer];
  booking = await createBooking(
    app,
    { courtId: venue.courts[0]!.id, userId: customer.id },
    dateIn(1),
    1080,
    1140,
    { status: 'CANCELLED' },
  );
}, 180_000);

afterEach(() => prisma.payment.deleteMany());

afterAll(async () => {
  await Promise.all([app?.close(), secondApp?.close()]);
  await container?.stop();
});

/** 30.000 dong were paid, 15.000 of them go back. */
const due = (overrides: Partial<Prisma.PaymentUncheckedCreateInput> = {}) =>
  addPayment(app, booking, {
    status: 'REFUND_PENDING',
    refundAmount: 15_000,
    paidAt: new Date('2026-12-20T03:00:00Z'),
    providerTxnNo: '14226112',
    ...overrides,
  });

const list = async (query = '') =>
  (await api(app, admin.cookie).get(`admin/refunds${query}`).expect(200))
    .body as AdminRefundListResponse;

const complete = (paymentId: string, cookie = admin.cookie, server = app) =>
  api(server, cookie).post(`admin/refunds/${paymentId}/complete`);

it('shows what an admin needs to send the money back', async () => {
  const payment = await due({ responseCode: '07' });
  expect(await list()).toEqual({
    items: [
      {
        paymentId: payment.id,
        txnRef: payment.txnRef,
        providerTxnNo: '14226112',
        responseCode: '07',
        isSuspected: true,
        status: 'REFUND_PENDING',
        amount: 30_000,
        refundAmount: 15_000,
        paidAt: '2026-12-20T03:00:00.000Z',
        refundedAt: null,
        refundedBy: null,
        booking: {
          id: booking.id,
          code: booking.code,
          status: 'CANCELLED',
          startAt: booking.startAt.toISOString(),
          endAt: booking.endAt.toISOString(),
          venueName: venue.name,
          courtName: 'Sân 1',
        },
        customer: {
          id: customer.id,
          fullName: customer.fullName,
          email: customer.email,
          phone: customer.phone,
        },
      },
    ],
    page: 1,
    limit: 20,
    total: 1,
  });
});

it('lists the open refunds first, the oldest at the top, and no other payments', async () => {
  const on = (day: number) => new Date(`2026-12-${day}T03:00:00Z`);
  const done = await due({ status: 'REFUNDED', refundedAt: on(21), createdAt: on(10) });
  const young = await due({ createdAt: on(12) });
  const old = await due({ createdAt: on(11) });
  for (const status of ['PENDING', 'FAILED', 'SUCCESS'] as const) {
    await addPayment(app, booking, { status });
  }
  const idsOf = async (query: string) => (await list(query)).items.map((item) => item.paymentId);

  expect(await idsOf('')).toEqual([old.id, young.id, done.id]);
  expect(await idsOf('?status=REFUND_PENDING')).toEqual([old.id, young.id]);
  expect(await idsOf('?status=REFUNDED')).toEqual([done.id]);
  expect(await idsOf('?limit=2&page=2')).toEqual([done.id]);
  expect((await list('?limit=2&page=2')).total).toBe(3);
  await api(app, admin.cookie).get('admin/refunds?status=SUCCESS').expect(400);
});

it('marks a refund as done, once', async () => {
  const payment = await due();
  const other = await due();
  const first = await complete(payment.id).expect(200);
  expect(first.body).toMatchObject({
    paymentId: payment.id,
    status: 'REFUNDED',
    amount: 30_000,
    refundedBy: admin.fullName,
  });
  expect(Math.abs(Date.parse(first.body.refundedAt) - Date.now())).toBeLessThan(5_000);

  const second = await complete(payment.id, secondAdmin.cookie).expect(200);
  expect(second.body).toEqual(first.body);
  const saved = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
  expect(saved.refundedById).toBe(admin.id);
  // Nothing else has changed, and the customer sees it too
  expect(await prisma.payment.findUniqueOrThrow({ where: { id: other.id } })).toEqual(other);
  const { body } = await api(app, customer.cookie).get(`bookings/${booking.id}`).expect(200);
  expect(body.payments).toContainEqual(
    expect.objectContaining({ status: 'REFUNDED', refundedAt: first.body.refundedAt }),
  );
});

it('writes one time when many admins press the button together', async () => {
  for (let round = 0; round < 15; round++) {
    const payment = await due();
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        index % 2 ? complete(payment.id) : complete(payment.id, secondAdmin.cookie, secondApp),
      ),
    );
    expect(countAnswers(answers)).toEqual({ '200': 8 });
    const saved = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const { fullName } = [admin, secondAdmin].find(({ id }) => id === saved.refundedById)!;
    expect(new Set(answers.map(({ body }) => `${body.refundedAt} ${body.refundedBy}`))).toEqual(
      new Set([`${saved.refundedAt!.toISOString()} ${fullName}`]),
    );
  }
});

it.each(['PENDING', 'SUCCESS', 'FAILED'] as const)(
  'refuses a payment that is %s',
  async (status) => {
    const payment = await due({ status, refundAmount: 0 });
    const response = await complete(payment.id);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('INVALID_STATUS');
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(payment);
  },
);

it('is only for admins', async () => {
  const payment = await due();
  for (const [cookie, status] of [
    ['', 401],
    [customer.cookie, 403],
    [owner.cookie, 403],
  ] as const) {
    expect((await api(app, cookie).get('admin/refunds')).status).toBe(status);
    expect((await complete(payment.id, cookie)).status).toBe(status);
  }
  await complete('00000000-0000-4000-8000-000000000000').expect(404);
  await complete('not-an-id').expect(400);
  expect((await list()).items[0]!.status).toBe('REFUND_PENDING');
});
