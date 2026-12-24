// The page VNPay sends the customer back to, with the payment endpoints stood in for
import { expect, test, type Page } from '@playwright/test';
import {
  bookingSchema,
  vnpayReturnResponseSchema,
  type Booking,
  type VnpayReturnResponse,
} from '@courtbook/shared';
import { apiError, fakeBooking, fakePayment, json } from './booking-mocks';
import { signUp } from './helpers';

const TXN = 'CB7F3K2Q1';
// As VNPay writes it, "+" and all
const vnpayQuery = (code = '00') =>
  `vnp_Amount=5400000&vnp_OrderInfo=Tien+coc+don&vnp_ResponseCode=${code}&vnp_TxnRef=${TXN}&vnp_SecureHash=abc123`;

const attempt = (status: Parameters<typeof fakePayment>[0], more = {}) =>
  fakePayment(status, { txnRef: TXN, ...more });

/** Stands in for the two calls of the page. Returns what was asked. */
async function mockResult(
  page: Page,
  booking: () => Booking,
  answer: Partial<VnpayReturnResponse> = {},
) {
  const asked = { returnQueries: [] as string[], bookings: 0 };
  await page.route('**/api/v1/payments/vnpay/return?*', (route) => {
    asked.returnQueries.push(new URL(route.request().url()).search.slice(1));
    return json(
      route,
      200,
      vnpayReturnResponseSchema.parse({
        signatureValid: true,
        reportedSuccess: true,
        bookingId: booking().id,
        txnRef: TXN,
        ...answer,
      }),
    );
  });
  await page.route(`**/api/v1/bookings/${booking().id}`, (route) => {
    asked.bookings += 1;
    return json(
      route,
      200,
      bookingSchema.parse({ ...booking(), serverTime: new Date().toISOString() }),
    );
  });
  return asked;
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const main = (page: Page) => page.getByRole('main');
const watch = (booking: Booking, more = '') =>
  `/payment/result?booking=${booking.id}&txn=${TXN}${more}`;

test.describe('signed in', () => {
  test.beforeEach(async ({ context }) => {
    await signUp(context);
  });

  test('the query goes to the API unchanged and leaves the address', async ({ page }) => {
    const booking = fakeBooking({ payments: [attempt('PENDING')] });
    const asked = await mockResult(page, () => booking);

    const response = await page.goto(`/payment/result?${vnpayQuery()}`);
    expect(response!.headers()['referrer-policy']).toBe('no-referrer');
    await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
    await expect(page).toHaveURL(watch(booking, '&paid=1'));
    expect(asked.returnQueries).toEqual([vnpayQuery()]);
  });

  test('"booked" only after the booking is confirmed, asked every 2 seconds', async ({ page }) => {
    let booking = fakeBooking({ payments: [attempt('PENDING')] });
    const asked = await mockResult(page, () => booking);
    await page.goto(`/payment/result?${vnpayQuery()}`);

    // VNPay says paid, the booking does not: no word of "booked" and nothing to press
    await expect(main(page)).toContainText('Bạn chưa cần trả lại.');
    await expect(main(page)).not.toContainText('Đã đặt sân');
    await expect(main(page).getByRole('button')).toHaveCount(0);
    await expect.poll(() => asked.bookings, { timeout: 8_000 }).toBeGreaterThanOrEqual(2);

    booking = { ...booking, status: 'CONFIRMED', payments: [attempt('SUCCESS')] };
    await expect(heading(page)).toHaveText('Đã đặt sân');
    await expect(main(page)).toContainText(booking.code);
    await expect(main(page)).toContainText(booking.venue.address);
    await expect(main(page)).toContainText('Còn trả tại sân 126.000đ.');
    await expect(page.getByRole('link', { name: 'Xem đơn' })).toHaveAttribute(
      'href',
      `/me/bookings/${booking.id}`,
    );

    const calls = asked.bookings;
    await page.waitForTimeout(3_000);
    expect(asked.bookings).toBe(calls); // settled: no more asking
  });

  test('after 30 seconds it stops asking and offers to check by hand', async ({ page }) => {
    let booking = fakeBooking({ payments: [attempt('PENDING')] });
    const asked = await mockResult(page, () => booking);
    await page.clock.install();
    await page.goto(watch(booking, '&paid=1'));
    await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');

    await page.clock.fastForward(31_000);
    await expect(main(page)).toContainText(
      'VNPay chưa gửi kết quả. Đơn sẽ tự cập nhật trong Đơn của tôi.',
    );
    // The request that the jump itself set off may still be on its way
    await page.waitForTimeout(500);
    const calls = asked.bookings;
    await page.clock.runFor(10_000);
    await page.waitForTimeout(500);
    expect(asked.bookings).toBe(calls);

    booking = { ...booking, status: 'CONFIRMED', payments: [attempt('SUCCESS')] };
    await page.getByRole('button', { name: 'Kiểm tra lại' }).click();
    await expect(heading(page)).toHaveText('Đã đặt sân');
  });

  test('a failed payment and a cancelled one read differently, both can pay again', async ({
    page,
  }) => {
    const booking = fakeBooking({ payments: [attempt('FAILED')] });
    await mockResult(page, () => booking, { reportedSuccess: false });

    await page.goto(`/payment/result?${vnpayQuery('51')}`);
    await expect(heading(page)).toHaveText('Thanh toán chưa thành công');
    await expect(main(page)).toContainText(/Chỗ được giữ đến \d\d:\d\d\./);
    await expect(page.getByRole('button', { name: 'Thanh toán lại' })).toBeEnabled();

    await page.goto(`/payment/result?${vnpayQuery('24')}`);
    await expect(heading(page)).toHaveText('Bạn đã hủy thanh toán');
    await expect(page.getByRole('button', { name: 'Thanh toán lại' })).toBeEnabled();
  });

  test('an expired hold leads to choosing another time', async ({ page }) => {
    const booking = fakeBooking({
      status: 'EXPIRED',
      cancellation: null,
      payments: [attempt('FAILED')],
    });
    await mockResult(page, () => booking);

    await page.goto(watch(booking));
    await expect(heading(page)).toHaveText('Đã hết thời gian giữ chỗ');
    await expect(page.getByRole('link', { name: 'Chọn giờ khác' })).toHaveAttribute(
      'href',
      new RegExp(`^/venues/${booking.venue.slug}\\?date=`),
    );
  });

  test('money that came too late is promised back, without a date', async ({ page }) => {
    let booking = fakeBooking({
      status: 'EXPIRED',
      cancellation: null,
      payments: [
        attempt('REFUND_PENDING', { refundAmount: 54_000, paidAt: new Date().toISOString() }),
      ],
    });
    await mockResult(page, () => booking);

    await page.goto(watch(booking, '&paid=1'));
    await expect(main(page)).toContainText(
      'Tiền đến sau khi hết giờ giữ và sân đã có người đặt. Bạn sẽ được hoàn 100%.',
    );
    await expect(main(page)).toContainText('Chờ hoàn 54.000đ.');
    await expect(main(page)).toContainText('không về ngay');
    await expect(page.getByRole('link', { name: 'Xem đơn' })).toBeVisible();

    // The same when the start time has passed: nobody else needs to have booked it then
    booking = { ...booking, startAt: new Date(Date.now() - 3_600_000).toISOString() };
    await page.reload();
    await expect(main(page)).toContainText('Tiền đến sau khi đã tới giờ chơi.');
  });

  test('opened again days later it tells how the booking stands', async ({ page }) => {
    let booking = fakeBooking({
      status: 'CANCELLED',
      cancellation: null,
      cancelledAt: new Date().toISOString(),
      payments: [attempt('REFUNDED', { refundAmount: 27_000 })],
    });
    await mockResult(page, () => booking);

    await page.goto(`/payment/result?${vnpayQuery()}`);
    await expect(heading(page)).toHaveText('Đơn đã hủy');
    await expect(main(page)).toContainText('Đã hoàn 27.000đ.');

    booking = { ...booking, status: 'COMPLETED', payments: [attempt('SUCCESS')] };
    await page.reload();
    await expect(heading(page)).toHaveText('Đơn này: đã chơi');
  });

  test('a wrong signature, an unknown payment and an empty address each get a way on', async ({
    page,
  }) => {
    const booking = fakeBooking();
    let answer: Partial<VnpayReturnResponse> = {
      signatureValid: false,
      reportedSuccess: false,
      bookingId: null,
      txnRef: null,
    };
    const asked = { bookings: 0 };
    await page.route('**/api/v1/payments/vnpay/return?*', (route) =>
      json(route, 200, vnpayReturnResponseSchema.parse(answer)),
    );
    await page.route(`**/api/v1/bookings/${booking.id}`, (route) => {
      asked.bookings += 1;
      return route.abort();
    });
    const toBookings = main(page).getByRole('link', { name: 'Đơn của tôi' });

    await page.goto(`/payment/result?${vnpayQuery()}`);
    await expect(heading(page)).toHaveText('Đường dẫn không hợp lệ');
    await expect(toBookings).toBeVisible();

    answer = { signatureValid: true, reportedSuccess: true, bookingId: null, txnRef: TXN };
    await page.reload();
    await expect(heading(page)).toHaveText('Không tìm thấy lần thanh toán này');
    await expect(main(page)).not.toContainText('Đã đặt sân');

    for (const address of ['/payment/result', '/payment/result?booking=../../auth/me']) {
      await page.goto(address);
      await expect(heading(page)).toHaveText('Chưa có kết quả nào để xem');
      await expect(toBookings).toBeVisible();
    }
    expect(asked.bookings).toBe(0);
  });

  test('a booking of another account is not shown', async ({ page }) => {
    const booking = fakeBooking();
    await page.route(`**/api/v1/bookings/${booking.id}`, (route) =>
      apiError(route, 404, 'NOT_FOUND', 'Không tìm thấy.'),
    );

    await page.goto(watch(booking, '&paid=1'));
    await expect(heading(page)).toHaveText('Không tìm thấy đơn đặt sân');
    await expect(main(page)).toContainText('thuộc tài khoản khác');
  });

  test('when the API does not answer, the query is kept for another try', async ({ page }) => {
    const booking = fakeBooking({ payments: [attempt('PENDING')] });
    await mockResult(page, () => booking);
    let down = true;
    await page.route('**/api/v1/payments/vnpay/return?*', (route) =>
      down ? apiError(route, 503, 'INTERNAL_ERROR', 'Máy chủ đang bận.') : route.fallback(),
    );

    await page.goto(`/payment/result?${vnpayQuery()}`);
    await expect(heading(page)).toHaveText('Chưa đọc được kết quả thanh toán');
    expect(page.url()).toContain('vnp_SecureHash=abc123');
    down = false;
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  });
});

test('a session that ran out logs in again without taking VNPay along', async ({ page }) => {
  const booking = fakeBooking({ payments: [attempt('PENDING')] });
  await mockResult(page, () => booking);

  await page.goto(`/payment/result?${vnpayQuery()}`);
  await expect(page).toHaveURL(/\/login\?next=/);
  const next = new URL(page.url()).searchParams.get('next');
  expect(next).toBe(watch(booking, '&paid=1'));
  expect(page.url()).not.toContain('vnp_');
});
