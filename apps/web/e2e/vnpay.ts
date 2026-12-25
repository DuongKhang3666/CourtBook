// What VNPay does in a real payment, done by the tests: nothing here talks to VNPay.
import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { API_URL, VNPAY } from './stack';

/** Presses the button that starts the payment. Returns the address the browser was sent to. */
export async function leaveForVnpay(page: Page, press: () => Promise<void>) {
  await page.route(`${VNPAY.payUrl}*`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>VNPay</h1>' }),
  );
  await press();
  await page.waitForURL(`${VNPAY.payUrl}*`);
  return page.url();
}

/** The signed report "paid" about the payment that `paymentUrl` asked for. */
export function paidAnswer(paymentUrl: string) {
  const asked = new URL(paymentUrl).searchParams;
  const answer = new URLSearchParams({
    vnp_TmnCode: VNPAY.tmnCode,
    vnp_TxnRef: asked.get('vnp_TxnRef')!,
    vnp_Amount: asked.get('vnp_Amount')!,
    vnp_OrderInfo: asked.get('vnp_OrderInfo')!,
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: '14000001',
    vnp_BankCode: 'NCB',
  });
  answer.sort();
  const hash = createHmac('sha512', VNPAY.hashSecret).update(answer.toString()).digest('hex');
  return `${answer}&vnp_SecureHash=${hash}`;
}

/** VNPay calls the API itself, so this works while the browser has no network. */
export async function callIpn(answer: string) {
  const response = await fetch(`${API_URL}/api/v1/payments/vnpay/ipn?${answer}`);
  expect(await response.json()).toMatchObject({ RspCode: '00' });
}
