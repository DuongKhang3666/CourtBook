// Paying the deposit, with the payment endpoints and VNPay itself stood in for
import { expect, test, type Page } from '@playwright/test';
import { bookingSchema, type Booking } from '@courtbook/shared';
import { apiError, fakeBooking, fakePayment, json } from './booking-mocks';
import { signUp } from './helpers';

const VNPAY = 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html';
const PAY_BUTTON = 'Thanh toán cọc 54.000đ';

test.beforeEach(async ({ context }) => {
  await signUp(context);
});

const answerBooking = (page: Page, booking: () => Booking) =>
  page.route(`**/api/v1/bookings/${booking().id}`, (route) =>
    json(route, 200, bookingSchema.parse({ ...booking(), serverTime: new Date().toISOString() })),
  );

/** Counts the attempts and stands in for the page of VNPay. */
async function mockPayments(page: Page, booking: Booking, paymentUrl = `${VNPAY}?vnp_TxnRef=1`) {
  const attempts = { count: 0 };
  await page.route(`**/api/v1/bookings/${booking.id}/payments`, (route) => {
    attempts.count += 1;
    return json(route, 201, {
      paymentId: booking.id,
      txnRef: 'CB7F3K2Q1',
      paymentUrl,
      expiresAt: booking.holdExpiresAt,
    });
  });
  await page.route(`${VNPAY}*`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>VNPay giả</h1>' }),
  );
  return attempts;
}

test('one press sends the browser to VNPay, and "Back" allows another try', async ({ page }) => {
  const booking = fakeBooking();
  await answerBooking(page, () => booking);
  const attempts = await mockPayments(page, booking);
  await page.goto(`/checkout/${booking.id}`);

  // Twice before the page has drawn the locked button
  await page.getByRole('button', { name: PAY_BUTTON }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole('heading', { name: 'VNPay giả' })).toBeVisible();
  expect(attempts.count).toBe(1);

  await page.goBack();
  await page.getByRole('button', { name: PAY_BUTTON }).click();
  await expect(page.getByRole('heading', { name: 'VNPay giả' })).toBeVisible();
  expect(attempts.count).toBe(2);
});

test('a page restored from memory gets its button back', async ({ page }) => {
  const booking = fakeBooking();
  await answerBooking(page, () => booking);
  await mockPayments(page, booking);
  // "204 No Content" keeps the browser where it is, as a restored page would be: still locked
  await page.route(`${VNPAY}*`, (route) => route.fulfill({ status: 204 }));
  await page.goto(`/checkout/${booking.id}`);

  await page.getByRole('button', { name: PAY_BUTTON }).click();
  const leaving = page.getByRole('button', { name: 'Đang chuyển sang VNPay…' });
  await expect(leaving).toBeDisabled();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(page.getByRole('button', { name: PAY_BUTTON })).toBeEnabled();
});

test('a refusal is told, and a hold that is gone shows as such', async ({ page }) => {
  let booking = fakeBooking();
  await answerBooking(page, () => booking);
  let outcome: 'off' | 'expired' = 'off';
  await page.route(`**/api/v1/bookings/${booking.id}/payments`, (route) => {
    if (outcome === 'off') {
      return apiError(route, 503, 'PAYMENT_UNAVAILABLE', 'Thanh toán online đang tạm ngưng.');
    }
    booking = { ...booking, status: 'EXPIRED', cancellation: null };
    return apiError(route, 409, 'HOLD_EXPIRED', 'Đã hết thời gian giữ chỗ.');
  });
  await page.goto(`/checkout/${booking.id}`);

  const main = page.getByRole('main');
  await page.getByRole('button', { name: PAY_BUTTON }).click();
  await expect(main.getByRole('alert')).toContainText('Thanh toán online đang tạm ngưng.');
  outcome = 'expired';
  await page.getByRole('button', { name: PAY_BUTTON }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã hết thời gian giữ chỗ');
  await expect(page.getByRole('button', { name: PAY_BUTTON })).toBeHidden();
});

test('a link that is not https is not followed', async ({ page }) => {
  const booking = fakeBooking();
  await answerBooking(page, () => booking);
  await mockPayments(page, booking, 'javascript:document.title="hacked"');
  await page.goto(`/checkout/${booking.id}`);

  await page.getByRole('button', { name: PAY_BUTTON }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Đường dẫn thanh toán không hợp lệ.',
  );
  await expect(page).not.toHaveTitle('hacked');
});

test('no payment in the last minute of the hold, and why', async ({ page }) => {
  const booking = fakeBooking({
    holdExpiresAt: new Date(Date.now() + 45_000).toISOString(),
    payments: [fakePayment('PENDING')],
  });
  await answerBooking(page, () => booking);
  await page.goto(`/checkout/${booking.id}`);

  await expect(page.getByRole('button', { name: PAY_BUTTON })).toBeDisabled();
  await expect(page.getByRole('main')).toContainText('Còn chưa đầy 1 phút giữ chỗ');
  await expect(page.getByRole('main')).toContainText('Nếu bạn vừa trả xong ở VNPay');
});
