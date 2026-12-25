import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SafeLogger } from '../../src/common/logging/safe-logger';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createCustomers, type Customer } from '../booking/helpers';
import { api, createBooking, createVenue, dateIn, signUp, type TestApp } from '../catalog/helpers';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { flakyDatabase } from './flaky-database';
import { brokenRules, fakeVnpay, reportOf, sendIpn, sign } from './payment-helpers';

// VNPay calls again only when it gets a code it knows, so every call needs an answer with status
// 200 and a RspCode, whatever is wrong with the call or with us. And a payment that could not be
// saved must still be saved by the next call.

jest.setTimeout(180_000);

let container: StartedPostgreSqlContainer;
/** Connected directly. Used to prepare data and to look at the result. */
let app: TestApp;
/** The one under test in the second half: its database can fail. */
let fragile: TestApp;
let database: Awaited<ReturnType<typeof flakyDatabase>>;
let prisma: PrismaService;
let courtId: string;
let customer: Customer;
let stranger: Customer;

beforeAll(async () => {
  container = await startPostgres();
  database = await flakyDatabase(container.getConnectionUri());
  app = await createTestApp(container.getConnectionUri(), { env: fakeVnpay });
  fragile = await createTestApp(database.url, { env: fakeVnpay });
  await Promise.all([app.listen(0), fragile.listen(0)]);
  prisma = app.get(PrismaService);
  const owner = await signUp(app, 'owner@example.test', 'OWNER');
  courtId = (await createVenue(app, owner.id)).courts[0]!.id;
  [customer, stranger] = (await createCustomers(app, 2)) as [Customer, Customer];
}, 180_000);

afterEach(async () => {
  database.repair();
  expect(await brokenRules(prisma)).toEqual([]);
  await prisma.paymentEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.booking.deleteMany();
});

afterAll(async () => {
  await Promise.all([app?.close(), fragile?.close()]);
  await database?.close();
  await container?.stop();
});

let sequence = 0;
async function unpaid(startMinute = 1080) {
  const booking = await createBooking(
    app,
    { courtId, userId: customer.id },
    dateIn(3),
    startMinute,
    startMinute + 60,
    { status: 'PENDING_PAYMENT', holdExpiresAt: new Date(Date.now() + 10 * 60_000) },
  );
  const payment = await prisma.payment.create({
    data: { bookingId: booking.id, txnRef: `ANSWER${++sequence}`, amount: booking.depositAmount },
  });
  return { booking, payment };
}

async function stateOf({ booking }: Awaited<ReturnType<typeof unpaid>>) {
  const { status, payments } = await prisma.booking.findUniqueOrThrow({
    where: { id: booking.id },
    include: { payments: true },
  });
  return [status, ...payments.map((payment) => `${payment.status} ${payment.refundAmount}`)];
}
const UNTOUCHED = ['PENDING_PAYMENT', 'PENDING 0'];
const PAID = ['CONFIRMED', 'SUCCESS 0'];

/** Sends the path byte by byte as it is. Test clients like supertest would repair it first. */
const callRaw = (query: string) =>
  new Promise<{ status?: number; body: { RspCode?: string } }>((resolve, reject) => {
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    get({ port, path: `/api/v1/payments/vnpay/ipn${query}` }, (response) => {
      let text = '';
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(text) }));
    }).on('error', reject);
  });

describe('an address that makes no sense', () => {
  it.each([
    ['no query', ''],
    ['an empty query', '?'],
    ['only separators', '?&&==&'],
    ['a lonely percent sign', '?%&vnp_TxnRef=%&vnp_SecureHash=%zz'],
    ['broken UTF-8', '?vnp_TxnRef=%C3%28&vnp_%FF=%E0%A4&vnp_SecureHash=%F0%28%8C%28'],
    ['characters nobody can store', '?vnp_TxnRef=%00&vnp_%00=%00&vnp_A=%EF%BF%BF%F4%8F%BF%BF'],
    ['half of an emoji', '?vnp_TxnRef=%ED%A0%BD&vnp_SecureHash=%ED%B0%80'],
    ['names of object properties', '?__proto__=1&vnp___proto__=1&constructor[a]=1&vnp_a[b]=1'],
    ['a signature that is not hexadecimal', `?vnp_SecureHash=${'%C4%91'.repeat(128)}`],
    ['two signatures', `?vnp_SecureHash=${sign('')}&vnp_SecureHash=${sign('')}`],
    ['2.000 parameters', `?${'vnp_a=1&'.repeat(1_900)}`],
    // Node itself refuses everything over 16 KB with 431. A real call has about 500 characters.
    ['15.000 characters', `?vnp_TxnRef=${'x'.repeat(15_000)}`],
  ])('is answered: %s', async (_name, query) => {
    const booking = await unpaid();
    expect(await callRaw(query)).toMatchObject({ status: 200, body: { RspCode: '97' } });
    expect(await stateOf(booking)).toEqual(UNTOUCHED);
    // The call is on record as well
    expect(await prisma.paymentEvent.count({ where: { signatureValid: false } })).toBe(1);
  });

  it.each(['%00', '%EF%BF%BD', 'x'.repeat(5_000), '%27%3B+DROP+TABLE+payments%3B--'])(
    'is answered also when it is signed: vnp_TxnRef=%.40s',
    async (txnRef) => {
      const data = `vnp_Amount=3000000&vnp_ResponseCode=00&vnp_TransactionStatus=00&vnp_TxnRef=${txnRef}`;
      const { status, body } = await callRaw(`?${data}&vnp_SecureHash=${sign(data)}`);
      expect(status).toBe(200);
      expect(['01', '99']).toContain(body.RspCode);
    },
  );
});

describe('a signed amount', () => {
  it.each([
    ['1e400', '99'],
    ['9'.repeat(400), '04'],
    ['-3000000', '99'],
    ['3000000.0', '99'],
    ['%2B3000000', '99'],
    ['0x2DC6C0', '99'],
    ['%D9%A3000000', '99'], // starts with the Arabic digit 3
    ['3000000%0A', '99'],
    ['', '99'],
    ['0', '04'],
    ['30000', '04'],
  ])('of %.12s confirms nothing', async (amount, code) => {
    const booking = await unpaid();
    const data = `vnp_Amount=${amount}&vnp_ResponseCode=00&vnp_TransactionStatus=00&vnp_TxnRef=${booking.payment.txnRef}`;
    const answer = await callRaw(`?${data}&vnp_SecureHash=${sign(data)}`);
    expect(answer).toMatchObject({ status: 200, body: { RspCode: code } });
    expect(await stateOf(booking)).toEqual(UNTOUCHED);
  });
});

describe('a real call that was changed on the way', () => {
  type Change = (report: string, other: string) => string;
  it.each<[string, Change]>([
    ['the number of another payment', (report, other) => report.replace(/(?<=TxnRef=)\w+/, other)],
    ['another number first', (report, other) => `vnp_TxnRef=${other}&${report}`],
    ['another number last', (report, other) => `${report}&vnp_TxnRef=${other}`],
    ['an additional parameter', (report) => `${report}&vnp_Extra=1`],
    ['a parameter less', (report) => report.replace(/&vnp_BankCode=\w+/, '')],
    ['names in capital letters', (report) => report.replaceAll('vnp_', 'VNP_')],
    ['two values swapped', (report) => report.replace('NCB', 'ATM').replace(/ATM(?!.*ATM)/, 'NCB')],
    [
      'the border between two parameters moved',
      (report) => report.replace('&vnp_Bank', '%26vnp_Bank'),
    ],
    ['a signature cut short', (report) => report.slice(0, -1)],
    ['a signature that is empty', (report) => report.replace(/(?<=SecureHash=).*/, '')],
    // 'undefined' and '' are what a forgotten setting would sign with
    [
      'a signature without a secret',
      (report) => {
        const data = report.replace(/&vnp_SecureHash=.*/, '');
        return `${data}&vnp_SecureHash=${sign(data, 'undefined')}`;
      },
    ],
  ])('is refused: %s', async (_name, change) => {
    const booking = await unpaid();
    const other = await unpaid(1140);
    const query = change(reportOf(booking.payment), other.payment.txnRef);
    expect(query).not.toBe(reportOf(booking.payment));
    expect(await callRaw(`?${query}`)).toMatchObject({ status: 200, body: { RspCode: '97' } });
    expect(await stateOf(booking)).toEqual(UNTOUCHED);
    expect(await stateOf(other)).toEqual(UNTOUCHED);
  });

  // What a proxy may do. The values are the same, so this is still what VNPay has signed.
  it('is accepted when only the order, the encoding or foreign parameters changed', async () => {
    const booking = await unpaid();
    const query = reportOf(booking.payment)
      .split('&')
      .reverse()
      .join('&')
      .replaceAll('+', '%20')
      .replace('ANSWER', '%41NSWER');
    expect(await callRaw(`?utm_source=x&${query}`)).toMatchObject({ body: { RspCode: '00' } });
    expect(await stateOf(booking)).toEqual(PAID);
  });
});

/** Everything the app writes to the log while `work` runs, with the logger of main.ts. */
async function logOf(server: TestApp, work: () => Promise<unknown>) {
  let log = '';
  const spies = [process.stdout, process.stderr].map((stream) =>
    jest.spyOn(stream, 'write').mockImplementation((text) => {
      log += String(text);
      return true;
    }),
  );
  server.useLogger(new SafeLogger());
  try {
    await work();
  } finally {
    server.useLogger(false);
    spies.forEach((spy) => spy.mockRestore());
  }
  return log;
}

function expectNoSecrets(text: string) {
  expect(text).not.toContain(fakeVnpay.VNP_HASH_SECRET);
  expect(text).not.toMatch(/[0-9a-f]{128}/i); // a signature
  expect(text).not.toMatch(/vnp_SecureHash|postgres(ql)?:\/\//i);
}

describe('when the database fails', () => {
  const callFragile = async (query: string) => {
    const { status, body } = await sendIpn(fragile, query);
    expect(status).toBe(200);
    return body.RspCode as string;
  };

  it.each(['gone', 'silent'] as const)(
    'because it is %s: 99 now, and the next call confirms the booking',
    async (fault) => {
      const booking = await unpaid();
      const report = reportOf(booking.payment);
      expect(await callFragile(reportOf({ txnRef: 'NOBODY', amount: 1 }))).toBe('01'); // connected

      database.break(fault);
      const log = await logOf(fragile, async () => expect(await callFragile(report)).toBe('99'));
      expect(log).toContain('ERROR');
      expect(log).toContain(booking.payment.txnRef); // the only trace that is left of this call
      expectNoSecrets(log);
      expect(await stateOf(booking)).toEqual(UNTOUCHED);

      database.repair();
      expect(await callFragile(report)).toBe('00');
      expect(await stateOf(booking)).toEqual(PAID);
    },
  );

  it('does not let a stranger write lines of his own into the log', async () => {
    database.break('gone');
    const log = await logOf(fragile, async () =>
      expect(await callFragile('vnp_TxnRef=X%0D%0A[Nest]+LOG+Answered+00%1B[2J')).toBe('97'),
    );
    expect(log).toContain('XNestLOGAnswered002J');
    expect(log).not.toMatch(/^\[Nest\] LOG Answered/m);
  });

  it('while the payment is being saved: nothing is half done', async () => {
    const booking = await unpaid();
    const report = reportOf(booking.payment);
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR UPDATE`;
        const answer = callFragile(report);
        await untilBlocked();
        database.break('gone');
        expect(await answer).toBe('99');
      },
      { timeout: 30_000 },
    );
    expect(await stateOf(booking)).toEqual(UNTOUCHED);
    database.repair();
    expect(await callFragile(report)).toBe('00');
    expect(await stateOf(booking)).toEqual(PAID);
  });

  // The worst moment: PostgreSQL has saved everything, and we never hear about it
  it('right after saving: 99 now, 02 for the next call, and the payment counts once', async () => {
    const booking = await unpaid();
    const report = reportOf(booking.payment);
    database.break('commit without an answer');
    expect(await callFragile(report)).toBe('99');
    expect(await stateOf(booking)).toEqual(PAID);
    expect(await callFragile(report)).toBe('02');
    expect(await stateOf(booking)).toEqual(PAID);
  });

  it('right after a cancellation: pressing the button again shows the same refund', async () => {
    const booking = await unpaid();
    expect(await callFragile(reportOf(booking.payment))).toBe('00');
    const cancel = () =>
      api(fragile, customer.cookie).post(`bookings/${booking.booking.id}/cancel`);

    database.break('commit without an answer');
    expect((await cancel()).status).toBe(503);
    const again = await cancel();
    expect(again.status).toBe(200);
    expect(again.body.payments).toEqual([
      expect.objectContaining({ status: 'REFUND_PENDING', refundAmount: booking.payment.amount }),
    ]);
    expect(await stateOf(booking)).toEqual(['CANCELLED', 'REFUND_PENDING 30000']);
  });

  async function untilBlocked() {
    for (let tries = 0; tries < 250; tries++) {
      const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
      if (row!.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Nobody is waiting for the court');
  }
});

describe('when a setting is missing', () => {
  /** Reports the payment to a server without `name`. Returns the RspCode and the log. */
  async function reportWithout(name: string, report: string) {
    const incomplete = await createTestApp(container.getConnectionUri(), {
      env: { ...fakeVnpay, [name]: '' },
    });
    let code = '';
    const log = await logOf(incomplete, async () => {
      const { status, body } = await sendIpn(incomplete, report);
      expect(status).toBe(200);
      code = body.RspCode;
    });
    await incomplete.close();
    expectNoSecrets(log);
    return { code, log };
  }

  it('answers 99 without the secret, and confirms the booking once it is set', async () => {
    const booking = await unpaid();
    const report = reportOf(booking.payment);
    const { code, log } = await reportWithout('VNP_HASH_SECRET', report);
    expect(code).toBe('99');
    expect(log).toContain('VNP_HASH_SECRET'); // whoever reads the log learns what to set
    expect(await stateOf(booking)).toEqual(UNTOUCHED);
    // Enough to find the payment later, should VNPay stop calling before it is set
    expect(await prisma.paymentEvent.findMany()).toEqual([
      expect.objectContaining({
        resultCode: '99',
        signatureValid: false,
        rawPayload: expect.objectContaining({ vnp_TxnRef: booking.payment.txnRef }),
      }),
    ]);

    expect((await sendIpn(app, report)).body.RspCode).toBe('00');
    expect(await stateOf(booking)).toEqual(PAID);
  });

  // Those are only for new links. Somebody may have paid with a link from before.
  it.each(['VNP_TMN_CODE', 'VNP_PAY_URL', 'VNP_RETURN_URL'])(
    'still confirms a booking without %s',
    async (name) => {
      const booking = await unpaid();
      expect((await reportWithout(name, reportOf(booking.payment))).code).toBe('00');
      expect(await stateOf(booking)).toEqual(PAID);
    },
  );
});

describe('nothing secret leaves the server', () => {
  it('in the API documentation', async () => {
    const { status, text } = await api(app).get('docs-json');
    expect(status).toBe(200);
    expect(text).toContain('/payments/vnpay/ipn');
    expectNoSecrets(text.replaceAll('vnp_SecureHash', '')); // the name alone is public
    expect(text).not.toContain(fakeVnpay.VNP_TMN_CODE);
  });

  it('in payment_events, which keep only what VNPay has sent', async () => {
    const { payment, booking } = await unpaid();
    await api(app, customer.cookie).post(`bookings/${booking.id}/payments`);
    await sendIpn(app, `${reportOf(payment)}&password=x`);
    await sendIpn(app, `vnp_TxnRef=${payment.txnRef}&access_token=x`);
    const events = JSON.stringify(await prisma.paymentEvent.findMany());
    expect(events).toContain(payment.txnRef);
    expect(events).not.toContain(fakeVnpay.VNP_HASH_SECRET);
    expect(events).not.toMatch(/password|access_token/);
  });

  // Whoever finds this address in the history of a browser
  it('through the return address of somebody else', async () => {
    const { payment, booking } = await unpaid();
    const { body } = await api(app, stranger.cookie).get(
      `payments/vnpay/return?${reportOf(payment)}`,
    );
    // The id opens nothing: the booking itself is only for its customer
    expect(body).toEqual({
      signatureValid: true,
      reportedSuccess: true,
      bookingId: booking.id,
      txnRef: payment.txnRef,
    });
    for (const cookie of [stranger.cookie, '']) {
      const { status, text } = await api(app, cookie).get(`bookings/${booking.id}`);
      expect(status).toBe(cookie ? 404 : 401);
      expect(text).not.toContain(payment.txnRef);
    }
  });
});
