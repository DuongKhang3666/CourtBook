// Paying and cancelling against the real API and database. Only VNPay itself is stood in for: its
// page is a blank one, and the tests sign what it would send to the browser and to the API.
import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import type { AdminRefundListResponse } from '@courtbook/shared';
import { daysFromToday } from './booking-mocks';
import { endHolds } from './database';
import { fillLogin, signUp } from './helpers';
import { cell, holdButton, test, type LiveCourt } from './live-booking';
import { API_URL, VNPAY, WEB_URL } from './stack';

const date = daysFromToday(3);

/** Signs as VNPay does (and as the API checks): sorted, encoded like a form, HMAC-SHA512. */
function signed(fields: Record<string, string>) {
  const params = new URLSearchParams(fields);
  params.sort();
  const hash = createHmac('sha512', VNPAY.hashSecret).update(params.toString()).digest('hex');
  params.set('vnp_SecureHash', hash);
  return params.toString();
}

/** What VNPay reports about the payment that `paymentUrl` asked for. */
function answerOf(paymentUrl: string, code = '00') {
  const asked = new URL(paymentUrl).searchParams;
  return signed({
    vnp_TmnCode: VNPAY.tmnCode,
    vnp_TxnRef: asked.get('vnp_TxnRef')!,
    vnp_Amount: asked.get('vnp_Amount')!,
    vnp_OrderInfo: asked.get('vnp_OrderInfo')!,
    vnp_ResponseCode: code,
    vnp_TransactionStatus: code === '00' ? '00' : '02',
    vnp_TransactionNo: '14000001',
    vnp_BankCode: 'NCB',
  });
}

async function callIpn(page: Page, query: string) {
  // VNPay calls the API itself, not through the web server
  const response = await page.request.get(`${API_URL}/api/v1/payments/vnpay/ipn?${query}`);
  expect(await response.json()).toMatchObject({ RspCode: '00' });
}

async function hold(page: Page, court: LiveCourt, times: string) {
  await page.goto(court.path(date, times));
  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  return page.url().split('/checkout/')[1]!;
}

/** Presses the button and returns the address the browser was sent to. */
async function leaveForVnpay(page: Page, name = 'Thanh toán cọc 36.000đ') {
  await page.route(`${VNPAY.payUrl}*`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>VNPay</h1>' }),
  );
  await page.getByRole('button', { name }).click();
  await page.waitForURL(`${VNPAY.payUrl}*`);
  return page.url();
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const main = (page: Page) => page.getByRole('main');

/** The API lists the oldest payment first, so the newest one is on the last page. */
async function openLastRefundPage(admin: Page, tab: 'pending' | 'done', status: string) {
  const answer = await admin.request.get(`${WEB_URL}/api/v1/admin/refunds?status=${status}`);
  const { total, limit } = (await answer.json()) as AdminRefundListResponse;
  const page = Math.max(1, Math.ceil(total / limit));
  await admin.goto(`${WEB_URL}/admin/refunds?status=${tab}&page=${page}`);
}

test('pay the deposit, see it confirmed by the IPN, then cancel', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  const id = await hold(page, court, '&start=18:00&end=19:00');
  const paymentUrl = await leaveForVnpay(page);
  expect(new URL(paymentUrl).searchParams.get('vnp_Amount')).toBe('3600000');
  const answer = answerOf(paymentUrl);

  // The browser is back before VNPay has told the server
  await page.goto(`${WEB_URL}/payment/result?${answer}`);
  await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  await expect(page).toHaveURL(new RegExp(`/payment/result\\?booking=${id}&txn=\\w+&paid=1$`));
  await expect(main(page)).not.toContainText('Đã đặt sân');

  await callIpn(page, answer);
  await expect(heading(page)).toHaveText('Đã đặt sân');
  await expect(main(page)).toContainText('Còn trả tại sân 84.000đ.');

  await page.getByRole('link', { name: 'Xem đơn' }).click();
  await expect(main(page)).toContainText('Đã trả cọc 36.000đ.');
  await page.getByRole('button', { name: 'Hủy đơn', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Hủy đơn, nhận lại 36.000đ' })
    .click();
  await expect(main(page)).toContainText('Đã hủy đơn. Bạn được hoàn 36.000đ.');
  await expect(main(page)).toContainText('Bạn đã hủy lúc');
  await expect(main(page)).toContainText('Chờ hoàn 36.000đ.');

  await page.goto('/me/bookings?tab=cancelled');
  await expect(page.getByRole('article')).toContainText('Chờ hoàn 36.000đ.');
  await expect(page.getByRole('article')).toContainText('Bạn đã hủy');

  // The way back from VNPay opened again later tells how the booking stands now
  await page.goto(`/payment/result?${answer}`);
  await expect(heading(page)).toHaveText('Đơn đã hủy');
});

test('cancel at VNPay, try again, and a changed signature is not believed', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await hold(page, court, '&start=19:00&end=20:00');
  const first = await leaveForVnpay(page);
  const gaveUp = answerOf(first, '24');

  await page.goto(`/payment/result?${gaveUp}`);
  await expect(heading(page)).toHaveText('Bạn đã hủy thanh toán');
  await callIpn(page, gaveUp);

  const second = await leaveForVnpay(page, 'Thanh toán lại');
  expect(new URL(second).searchParams.get('vnp_TxnRef')).not.toBe(
    new URL(first).searchParams.get('vnp_TxnRef'),
  );
  const paid = answerOf(second);

  await page.goto(`/payment/result?${paid.replace('vnp_Amount=3600000', 'vnp_Amount=100')}`);
  await expect(heading(page)).toHaveText('Đường dẫn không hợp lệ');

  await callIpn(page, paid);
  await page.goto(`/payment/result?${paid}`);
  await expect(heading(page)).toHaveText('Đã đặt sân');
});

test('money that arrives after somebody else took the hour is promised back', async ({
  page,
  context,
  browser,
  court,
}) => {
  const account = await signUp(context);
  await hold(page, court, '&start=20:00&end=21:00');
  const answer = answerOf(await leaveForVnpay(page));
  endHolds(account.email);

  const other = await browser.newContext({ baseURL: WEB_URL });
  await signUp(other);
  await hold(await other.newPage(), court, '&start=20:00&end=21:00');
  await other.close();

  await callIpn(page, answer);
  await page.goto(`/payment/result?${answer}`);
  await expect(main(page)).toContainText(
    'Khoản tiền này không dùng được cho đơn, bạn sẽ được hoàn 100%.',
  );
  await expect(main(page)).toContainText('Chờ hoàn 36.000đ.');
});

// Code 07: VNPay took the money but suspects fraud. The booking is not confirmed, the money goes
// back, and the customer may pay again while the hold lasts
test('a payment VNPay is unsure about is promised back and can be made again', async ({
  page,
  context,
  browser,
  court,
}) => {
  await signUp(context);
  await hold(page, court, '&start=14:00&end=15:00');
  const answer = answerOf(await leaveForVnpay(page, 'Thanh toán cọc 24.000đ'), '07');

  await callIpn(page, answer);
  await page.goto(`/payment/result?${answer}`);
  await expect(main(page)).toContainText(
    'Khoản thanh toán này chưa được chấp nhận, bạn sẽ được hoàn 100%. Chỗ vẫn đang được giữ',
  );
  await expect(main(page)).toContainText('Chờ hoàn 24.000đ.');
  await expect(main(page)).not.toContainText(/gian lận|đã có người đặt/);
  await expect(page.getByRole('timer')).toBeVisible();

  const paid = answerOf(await leaveForVnpay(page, 'Thanh toán lại'));
  await callIpn(page, paid);
  await page.goto(`/payment/result?${paid}`);
  await expect(heading(page)).toHaveText('Đã đặt sân');
  const [code] = (await main(page).innerText()).match(/CB[2-9A-HJ-NP-Z]{6}/)!;

  // The admin is told which money VNPay is unsure about
  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`${WEB_URL}/login`);
  await fillLogin(admin, 'demo.admin@example.test', 'courtbook-admin');
  await expect(admin).toHaveURL(`${WEB_URL}/admin/venues`);
  await openLastRefundPage(admin, 'pending', 'REFUND_PENDING');
  const row = admin.getByRole('row').filter({ hasText: code });
  await expect(row).toContainText('VNPay nghi ngờ giao dịch');
  await row.getByRole('button', { name: /^Đã chuyển tiền/ }).click();
  await expect(admin.getByRole('alertdialog')).toContainText('mã 07');
  await admin.context().close();
});

// VNPay may say "failed" and take the money afterwards: paying again then would pay twice
test('money reported after a failure is waited for, not asked for again', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await hold(page, court, '&start=16:00&end=17:00');
  const address = await leaveForVnpay(page, 'Thanh toán cọc 24.000đ');
  await callIpn(page, answerOf(address, '24'));

  const paid = answerOf(address);
  await page.goto(`/payment/result?${paid}`);
  await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  await expect(page.getByRole('button', { name: 'Thanh toán lại' })).toHaveCount(0);

  await callIpn(page, paid);
  await expect(heading(page)).toHaveText('Đã đặt sân');
});

test('a paid booking the owner cancels is refunded by the admin, and the customer reads it', async ({
  page,
  context,
  browser,
  court,
}) => {
  await signUp(context);
  await hold(page, court, '&start=10:00&end=11:00');
  const answer = answerOf(await leaveForVnpay(page, 'Thanh toán cọc 24.000đ'));
  await callIpn(page, answer);
  await page.goto(`/payment/result?${answer}`);
  await page.getByRole('link', { name: 'Xem đơn' }).click();
  await expect(page).toHaveURL(/\/me\/bookings\/[^/]+$/);
  await expect(main(page)).toContainText('Đã trả cọc 24.000đ.');
  const booking = page.url();
  const [code] = (await main(page).innerText()).match(/CB[2-9A-HJ-NP-Z]{6}/)!;

  // The owner finds it in the calendar and cancels it
  const owner = await (await browser.newContext()).newPage();
  await owner.goto(`${WEB_URL}/login`);
  await fillLogin(owner, 'demo.chusan2@example.test', 'courtbook-demo');
  await expect(owner).toHaveURL(`${WEB_URL}/owner/venues`);
  const venue = await (
    await owner.request.get(`${WEB_URL}/api/v1/venues/pickleball-sao-khue`)
  ).json();
  await owner.goto(`${WEB_URL}/owner/calendar?venue=${venue.id}&date=${date}`);
  await cell(owner, court, '10:00').click();
  const panel = owner.getByRole('region', { name: 'Chi tiết đơn' });
  await expect(panel).toContainText(code);
  await expect(panel).toContainText('Đã cọc online 24.000đ, thu tại sân 56.000đ.');
  await panel.getByRole('button', { name: 'Hủy đơn' }).click();
  const question = owner.getByRole('alertdialog');
  await expect(question).toContainText('Khách được hoàn 100% tiền cọc: 24.000đ.');
  await question.getByLabel('Lý do (không bắt buộc)').fill('Sân ngập nước');
  await question.getByRole('button', { name: 'Hủy đơn' }).click();
  await expect(owner.getByText(`Đã hủy đơn ${code}.`)).toBeVisible();
  await expect(cell(owner, court, '10:00')).toHaveAccessibleName(/còn trống$/);
  await owner.context().close();

  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`${WEB_URL}/login`);
  await fillLogin(admin, 'demo.admin@example.test', 'courtbook-admin');
  await expect(admin).toHaveURL(`${WEB_URL}/admin/venues`);
  await admin.getByRole('navigation').getByRole('link', { name: 'Hoàn tiền' }).click();
  const row = admin.getByRole('row').filter({ hasText: code });
  await expect(row).toContainText('24.000đ');
  await expect(row).toContainText('14000001'); // the transaction number of VNPay

  await row.getByRole('button', { name: /^Đã chuyển tiền/ }).click();
  const dialog = admin.getByRole('alertdialog');
  await expect(dialog).toContainText('Nút này không tự chuyển tiền.');
  await expect(dialog).toContainText('Không hoàn tác được');
  const sent: string[] = [];
  admin.on('request', (request) => {
    if (request.url().endsWith('/complete')) sent.push(request.url());
  });
  await dialog.getByRole('button', { name: 'Đã chuyển tiền' }).dblclick();
  await expect(admin.getByText('Đã ghi nhận hoàn 24.000đ')).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(sent).toHaveLength(1);

  await admin.getByRole('link', { name: 'Đã hoàn', exact: true }).click();
  await expect(admin).toHaveURL(`${WEB_URL}/admin/refunds?status=done`);
  await openLastRefundPage(admin, 'done', 'REFUNDED');
  await expect(row).toContainText('Đã hoàn lúc');
  await expect(row).toContainText('bởi Quản Trị Demo');
  await expect(row).not.toContainText('nghi ngờ');
  await expect(row.getByRole('button')).toHaveCount(0);
  await admin.context().close();

  await page.goto(booking);
  await expect(main(page)).toContainText(/Chủ sân đã hủy lúc .*Lý do: Sân ngập nước/);
  await expect(main(page)).toContainText('Đã hoàn 24.000đ.');
  await page.goto('/me/bookings?tab=cancelled');
  await expect(page.getByRole('article')).toContainText('Chủ sân đã hủy. Lý do: Sân ngập nước');
});
