import { createHmac } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { api, type TestApp } from '../catalog/helpers';

// ---- VNPay ----
//
// Written for QA without the signing code of the app or of its other tests. A mistake that those
// two share would show up here.

/** Invented values. No test talks to VNPay. */
export const fakeVnpay = {
  VNP_TMN_CODE: 'QATEST01',
  VNP_HASH_SECRET: 'qa-invented-hash-secret-0123456789',
  VNP_PAY_URL: 'https://pay.example.test/vpcpay.html',
  VNP_RETURN_URL: 'http://localhost:3000/payment/result',
};

/** application/x-www-form-urlencoded, like URLEncoder in the Java example of VNPay. */
const encode = (text: string) =>
  encodeURIComponent(text)
    .replace(/[!'()~]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
    .replaceAll('%20', '+');

export const sign = (data: string, secret = fakeVnpay.VNP_HASH_SECRET) =>
  createHmac('sha512', secret).update(data, 'utf8').digest('hex');

/** The names differ from those of a payment row on purpose, so that a row can be passed as it is. */
export type Outcome = { vnpCode: string; vnpStatus: string };
type Report = { txnRef: string; amount: number } & Partial<Outcome>;

/** What VNPay says about a payment. The IPN and the return address get the same text. */
export function reportOf(
  { txnRef, amount, vnpCode = '00', vnpStatus = '00' }: Report,
  secret?: string,
): string {
  const data = [
    ['vnp_Amount', `${amount}00`],
    ['vnp_BankCode', 'NCB'],
    ['vnp_CardType', 'ATM'],
    ['vnp_OrderInfo', `Tien coc don ${txnRef} (thu)`],
    ['vnp_PayDate', '20261225093000'],
    ['vnp_ResponseCode', vnpCode],
    ['vnp_TmnCode', fakeVnpay.VNP_TMN_CODE],
    ['vnp_TransactionNo', '15000001'],
    ['vnp_TransactionStatus', vnpStatus],
    ['vnp_TxnRef', txnRef],
  ]
    .map(([name, value]) => `${name}=${encode(value!)}`)
    .join('&');
  return `${data}&vnp_SecureHash=${sign(data, secret)}`;
}

export const sendIpn = (app: TestApp, query: string) => api(app).get(`payments/vnpay/ipn?${query}`);

// ---- What must be true about the money at any moment ----

/**
 * Asks the database directly, in SQL, for rows that break a rule of section 4 or 6.2 of the spec.
 * Must always be empty.
 */
export const brokenRules = (prisma: PrismaClient) => prisma.$queryRaw<
  { rule: string; code: string }[]
>`
  WITH paid AS (
    SELECT p.*, b.code, b.status AS booking, b.deposit_amount,
           extract(epoch FROM b.start_at - b.cancelled_at) / 3600 AS hours_left
    FROM payments p JOIN bookings b ON b.id = p.booking_id
  )
  SELECT 'two bookings on one court' AS rule, a.code
  FROM bookings a JOIN bookings b ON a.court_id = b.court_id AND a.id < b.id
  WHERE a.status NOT IN ('CANCELLED', 'EXPIRED') AND b.status NOT IN ('CANCELLED', 'EXPIRED')
    AND a.start_at < b.end_at AND b.start_at < a.end_at
  UNION ALL
  SELECT 'two deposits kept for one booking', code FROM paid
  WHERE status = 'SUCCESS' GROUP BY code HAVING count(*) > 1
  UNION ALL
  SELECT 'a court given away without a deposit', code FROM bookings b
  WHERE source = 'ONLINE' AND status IN ('CONFIRMED', 'COMPLETED', 'NO_SHOW')
    AND (SELECT count(*) FROM payments p WHERE p.booking_id = b.id AND p.status = 'SUCCESS') <> 1
  UNION ALL
  SELECT 'a deposit kept without a court', code FROM paid
  WHERE status = 'SUCCESS' AND (
    booking IN ('PENDING_PAYMENT', 'EXPIRED') OR (booking = 'CANCELLED' AND hours_left >= 6))
  UNION ALL
  SELECT 'paid_at does not fit the status', code FROM paid
  WHERE (paid_at IS NOT NULL) <> (status IN ('SUCCESS', 'REFUND_PENDING', 'REFUNDED'))
  UNION ALL
  SELECT 'refunded_at does not fit the status', code FROM paid
  WHERE (refunded_at IS NOT NULL) <> (status = 'REFUNDED')
  UNION ALL
  SELECT 'refunded by nobody, or by somebody who is no admin', code
  FROM paid LEFT JOIN users u ON u.id = paid.refunded_by
  WHERE (paid.status = 'REFUNDED') <> (u.id IS NOT NULL) OR u.role <> 'ADMIN'
  UNION ALL
  SELECT 'cancelled by nobody, or by a stranger', b.code
  FROM bookings b JOIN courts c ON c.id = b.court_id JOIN venues v ON v.id = c.venue_id
  WHERE (b.status = 'CANCELLED') <> (b.cancelled_by IS NOT NULL)
    OR (b.cancelled_by <> v.owner_id AND b.cancelled_by IS DISTINCT FROM b.user_id)
  UNION ALL
  SELECT 'a payment that is not the deposit', code FROM paid WHERE amount <> deposit_amount
  UNION ALL
  SELECT 'a refund for nothing', code FROM paid
  WHERE refund_amount <> 0 AND status NOT IN ('REFUND_PENDING', 'REFUNDED')
  UNION ALL
  -- All of it, or half of it when the customer cancelled 6 to 24 hours before
  SELECT 'a wrong refund', code FROM paid
  WHERE status IN ('REFUND_PENDING', 'REFUNDED') AND refund_amount <> amount AND NOT (
    booking = 'CANCELLED' AND hours_left >= 6 AND hours_left < 24
    AND refund_amount = ceil(amount / 2.0))`;
