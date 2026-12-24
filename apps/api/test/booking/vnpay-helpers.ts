import { createHmac } from 'node:crypto';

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
