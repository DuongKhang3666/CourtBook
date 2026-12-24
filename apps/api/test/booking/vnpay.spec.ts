import { createHmac } from 'node:crypto';
import { vietnamTimestampOf } from '../../src/modules/availability/vietnam-time';
import { paymentUrlOf } from '../../src/modules/payments/vnpay';
import {
  dataToSign,
  hasValidSignature,
  signatureOf,
} from '../../src/modules/payments/vnpay-signature';
import { signedQuery, vnpayEnv } from './vnpay-helpers';

// Copied from https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html (December 2026).
// VNPay does not publish the secrets of these examples, so their hashes cannot be recalculated.
// What they do prove is the text that is signed: order, "+" for a space and "%3A" for a colon.
const DOCUMENTED_REQUEST =
  'vnp_Amount=1806000&vnp_Command=pay&vnp_CreateDate=20210801153333&vnp_CurrCode=VND' +
  '&vnp_IpAddr=127.0.0.1&vnp_Locale=vn&vnp_OrderInfo=Thanh+toan+don+hang+%3A5' +
  '&vnp_OrderType=other&vnp_ReturnUrl=https%3A%2F%2Fdomainmerchant.vn%2FReturnUrl' +
  '&vnp_TmnCode=DEMOV210&vnp_TxnRef=5&vnp_Version=2.1.0';
const DOCUMENTED_IPN =
  'vnp_Amount=1000000&vnp_BankCode=NCB&vnp_BankTranNo=VNP14226112&vnp_CardType=ATM' +
  '&vnp_OrderInfo=Thanh+toan+don+hang+thoi+gian%3A+2023-12-07+17%3A00%3A44' +
  '&vnp_PayDate=20231207170112&vnp_ResponseCode=00&vnp_TmnCode=CTTVNP01' +
  '&vnp_TransactionNo=14226112&vnp_TransactionStatus=00&vnp_TxnRef=166117';
const DOCUMENTED_HASH =
  'b6dababca5e07a2d8e32fdd3cf05c29cb426c721ae18e9589f7ad0e2db4b657c' +
  '6e0e5cc8e271cf745162bcb100fdf2f64520554a6f5275bc4c5b5b3e57dc4b4b';

const SECRET = vnpayEnv.VNP_HASH_SECRET;

/** What the server does with a query it receives. */
const accepts = (query: string, secret = SECRET) =>
  hasValidSignature(new URLSearchParams(query), secret);

const shuffled = (query: string) => query.split('&').reverse().join('&');

describe('the text that is signed', () => {
  it.each([
    ['payment request', DOCUMENTED_REQUEST],
    ['IPN call', DOCUMENTED_IPN],
  ])('is the one in the %s of the VNPay documentation, byte for byte', (_name, query) => {
    const received = `${shuffled(query)}&vnp_SecureHash=${DOCUMENTED_HASH}`;
    expect(dataToSign(new URLSearchParams(received))).toBe(query);
  });

  it('leaves out the signature itself and everything that is not from VNPay', () => {
    const params = new URLSearchParams(
      'utm_source=x&vnp_TxnRef=5&vnp_SecureHashType=HMACSHA512&vnp_SecureHash=abc&vnp_Amount=100',
    );
    expect(dataToSign(params)).toBe('vnp_Amount=100&vnp_TxnRef=5');
  });
});

describe('the signature', () => {
  it('is HMAC-SHA512 in lower case hexadecimal, as long as the documented one', () => {
    const signature = signatureOf(new URLSearchParams(DOCUMENTED_IPN), SECRET);
    expect(signature).toBe(createHmac('sha512', SECRET).update(DOCUMENTED_IPN).digest('hex'));
    expect(signature).toMatch(/^[0-9a-f]{128}$/);
    expect(signature).toHaveLength(DOCUMENTED_HASH.length);
  });

  // Without "*": the PHP sample of VNPay writes it as %2A and the Java sample leaves it as it is.
  // Nothing we send contains one.
  const valid = signedQuery({
    vnp_TxnRef: 'CBABC1231',
    vnp_OrderInfo: "Tien coc: (sân) + 50% ~!'",
  });

  it('is accepted in any order and with parameters of others in between', () => {
    expect(accepts(valid)).toBe(true);
    expect(accepts(shuffled(valid))).toBe(true);
    expect(accepts(`fbclid=1&${valid}&utm_source=x`)).toBe(true);
  });

  it.each([
    ['a changed amount', valid.replace('vnp_Amount=4800000', 'vnp_Amount=4800001')],
    ['a removed parameter', valid.replace('vnp_BankCode=NCB&', '')],
    ['an added parameter', `${valid}&vnp_Extra=1`],
    ['a repeated parameter', `${valid}&vnp_Amount=4800000`],
    ['a repeated parameter with another value', `vnp_Amount=1&${valid}`],
    ['two signatures', `${valid}&vnp_SecureHash=${'0'.repeat(128)}`],
    ['no signature', valid.replace(/&vnp_SecureHash=.*/, '')],
    ['an empty signature', valid.replace(/(&vnp_SecureHash=).*/, '$1')],
    ['a short signature', valid.slice(0, -1)],
    ['a long signature', `${valid}0`],
    [
      '128 characters that take more bytes',
      valid.replace(/(&vnp_SecureHash=).*/, `$1${'é'.repeat(128)}`),
    ],
    ['a signature of zeros', valid.replace(/(&vnp_SecureHash=).*/, `$1${'0'.repeat(128)}`)],
    ['an empty query', ''],
    ['a broken encoding', '%zz&vnp_%E0%A4%A&vnp_SecureHash=%'],
  ])('is refused with %s', (_name, query) => {
    expect(query).not.toBe(valid);
    expect(accepts(query)).toBe(false);
  });

  it('is refused when another secret was used', () => {
    expect(accepts(valid, `${SECRET}x`)).toBe(false);
  });
});

describe('the payment link', () => {
  const link = (overrides = {}) =>
    new URL(
      paymentUrlOf(
        {
          tmnCode: vnpayEnv.VNP_TMN_CODE,
          hashSecret: SECRET,
          payUrl: vnpayEnv.VNP_PAY_URL,
          returnUrl: vnpayEnv.VNP_RETURN_URL,
        },
        {
          txnRef: 'CBABC1231',
          amount: 48_000,
          orderInfo: 'Tien coc don CBABC123',
          ipAddress: '203.0.113.7',
          createdAt: new Date('2026-12-24T18:30:05.900Z'),
          expiresAt: new Date('2026-12-24T18:40:05.900Z'),
          ...overrides,
        },
      ),
    );

  it('has every parameter VNPay requires, and nothing else', () => {
    const url = link();
    expect(url.origin + url.pathname).toBe(vnpayEnv.VNP_PAY_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: vnpayEnv.VNP_TMN_CODE,
      // 48.000 dong times 100
      vnp_Amount: '4800000',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: 'CBABC1231',
      vnp_OrderInfo: 'Tien coc don CBABC123',
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl: vnpayEnv.VNP_RETURN_URL,
      vnp_IpAddr: '203.0.113.7',
      // 18:30 UTC is already the next day in Vietnam
      vnp_CreateDate: '20261225013005',
      vnp_ExpireDate: '20261225014005',
      vnp_SecureHash: expect.stringMatching(/^[0-9a-f]{128}$/),
    });
  });

  it('is signed', () => {
    expect(accepts(link().search.slice(1))).toBe(true);
  });

  it.each([
    ['::1', '127.0.0.1'], // VNPay wants at least 7 characters
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8::1234', '2001:db8::1234'],
  ])('sends the address %s as %s', (ipAddress, expected) => {
    expect(link({ ipAddress }).searchParams.get('vnp_IpAddr')).toBe(expected);
  });
});

it('writes a moment as yyyyMMddHHmmss in Vietnam', () => {
  expect(vietnamTimestampOf(new Date('2026-12-31T17:00:00Z'))).toBe('20270101000000');
  expect(vietnamTimestampOf(new Date('2026-12-31T16:59:59.999Z'))).toBe('20261231235959');
});
