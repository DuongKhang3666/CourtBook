import { createHmac } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma } from '../../src/generated/prisma/client';
import { createBooking, type TestApp } from '../catalog/helpers';

/** Invented values: tests never talk to VNPay and need no real secret. */
export const vnpayEnv = {
  VNP_TMN_CODE: 'TESTCODE',
  VNP_HASH_SECRET: 'not-a-real-vnpay-secret-only-for-tests',
  VNP_PAY_URL: 'https://vnpay.example.test/paymentv2/vpcpay.html',
  VNP_RETURN_URL: 'http://localhost:3000/payment/result',
};

/**
 * `urlencode` of PHP, which the sample code of VNPay uses. Written again here on purpose: a test
 * that signs with the function it wants to check would pass with any mistake in it.
 */
const urlencode = (text: string) =>
  [...Buffer.from(text, 'utf8')]
    .map((byte) => {
      const character = String.fromCharCode(byte);
      if (/[A-Za-z0-9_.-]/.test(character)) return character;
      if (character === ' ') return '+';
      return `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');

/** The query VNPay sends for a successful payment of 48.000 dong. `undefined` leaves one out. */
export function signedQuery(
  fields: Record<string, string | undefined> = {},
  secret = vnpayEnv.VNP_HASH_SECRET,
): string {
  const params = Object.entries({
    vnp_Amount: '4800000',
    vnp_BankCode: 'NCB',
    vnp_BankTranNo: 'VNP14226112',
    vnp_CardType: 'ATM',
    vnp_OrderInfo: 'Tien coc don',
    vnp_PayDate: '20261225013205',
    vnp_ResponseCode: '00',
    vnp_TmnCode: vnpayEnv.VNP_TMN_CODE,
    vnp_TransactionNo: '14226112',
    vnp_TransactionStatus: '00',
    ...fields,
  });
  const data = params
    .filter((param): param is [string, string] => param[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${urlencode(name)}=${urlencode(value)}`)
    .join('&');
  return `${data}&vnp_SecureHash=${createHmac('sha512', secret).update(data).digest('hex')}`;
}

/** Calls the IPN like the server of VNPay does: no cookie, no Origin, the query as it is. */
export const callIpn = (app: TestApp, query: string) =>
  request(app.getHttpServer()).get(`/api/v1/payments/vnpay/ipn?${query}`);

export const openReturn = (app: TestApp, query: string) =>
  request(app.getHttpServer()).get(`/api/v1/payments/vnpay/return?${query}`);

let sequence = 0;

/** A booking of 18:00-19:00 with one unpaid payment, straight to the database. */
export async function createUnpaid(
  app: TestApp,
  who: { courtId: string; userId: string },
  date: string,
  overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
) {
  const booking = await createBooking(app, who, date, 1080, 1140, {
    status: 'PENDING_PAYMENT',
    holdExpiresAt: new Date(Date.now() + 10 * 60_000),
    totalAmount: 160_000,
    depositAmount: 48_000,
    ...overrides,
  });
  return { booking, payment: await addPayment(app, booking) };
}

export const addPayment = (
  app: TestApp,
  booking: { id: string; depositAmount: number },
  overrides: Partial<Prisma.PaymentUncheckedCreateInput> = {},
) =>
  app.get(PrismaService).payment.create({
    data: {
      bookingId: booking.id,
      txnRef: `TEST${++sequence}`,
      amount: booking.depositAmount,
      ...overrides,
    },
  });
