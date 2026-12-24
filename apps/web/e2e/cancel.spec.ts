// Cancelling from the booking page, with the cancel endpoint stood in for
import { expect, test, type Page } from '@playwright/test';
import { bookingSchema, type Booking, type ErrorCode } from '@courtbook/shared';
import { apiError, fakeBooking, fakePayment, json } from './booking-mocks';
import { signUp } from './helpers';

test.beforeEach(async ({ context }) => {
  await signUp(context);
});

const paid = (refundPercent: number, refundAmount: number, more: Partial<Booking> = {}) =>
  fakeBooking({
    status: 'CONFIRMED',
    holdExpiresAt: null,
    payments: [fakePayment('SUCCESS')],
    cancellation: { refundPercent, refundAmount },
    ...more,
  });

async function open(page: Page, start: Booking) {
  const server = {
    booking: start,
    cancels: 0,
    refusal: null as ErrorCode | null,
  };
  await page.route(`**/api/v1/bookings/${start.id}`, (route) =>
    json(
      route,
      200,
      bookingSchema.parse({ ...server.booking, serverTime: new Date().toISOString() }),
    ),
  );
  await page.route(`**/api/v1/bookings/${start.id}/cancel`, (route) => {
    server.cancels += 1;
    if (server.refusal) return apiError(route, 409, server.refusal, 'Không được.');
    const refund = server.booking.cancellation!.refundAmount;
    server.booking = {
      ...server.booking,
      status: 'CANCELLED',
      cancelledAt: new Date().toISOString(),
      cancellation: null,
      payments: server.booking.payments.map((payment) =>
        payment.status === 'SUCCESS' && refund
          ? { ...payment, status: 'REFUND_PENDING', refundAmount: refund }
          : payment,
      ),
    };
    return json(route, 200, bookingSchema.parse(server.booking));
  });
  await page.goto(`/me/bookings/${start.id}`);
  return server;
}

const trigger = (page: Page) => page.getByRole('button', { name: 'Hủy đơn', exact: true });
const dialog = (page: Page) => page.getByRole('alertdialog');
const main = (page: Page) => page.getByRole('main');

test('keyboard: the dialog says the refund, keeps focus and gives it back', async ({ page }) => {
  const server = await open(page, paid(50, 27_000));

  await trigger(page).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('Bạn được hoàn 27.000đ (50% của 54.000đ tiền cọc');
  await expect(dialog(page)).toContainText('không về ngay');
  // The safe answer has the focus, and Tab stays inside
  const keep = dialog(page).getByRole('button', { name: 'Giữ đơn' });
  const confirm = dialog(page).getByRole('button', { name: 'Hủy đơn, nhận lại 27.000đ' });
  await expect(keep).toBeFocused();
  for (let press = 0; press < 3; press++) {
    await page.keyboard.press('Tab');
    await expect(dialog(page).locator(':focus')).toHaveCount(1);
  }

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
  expect(server.cancels).toBe(0);

  await page.keyboard.press('Enter');
  await confirm.focus();
  await page.keyboard.press('Enter');
  const result = main(page).getByText('Đã hủy đơn. Bạn được hoàn 27.000đ.');
  await expect(result).toBeFocused();
  await expect(dialog(page)).toBeHidden();
  await expect(trigger(page)).toBeHidden();
  await expect(main(page)).toContainText('Chờ hoàn 27.000đ.');
  await expect(main(page)).toContainText('Không được hoàn 27.000đ tiền cọc.');
  expect(server.cancels).toBe(1);
});

test('a refund that changed while the dialog was open has to be confirmed again', async ({
  page,
}) => {
  const server = await open(page, paid(100, 54_000));
  await trigger(page).click();
  await expect(
    dialog(page).getByRole('button', { name: 'Hủy đơn, nhận lại 54.000đ' }),
  ).toBeVisible();

  server.booking = { ...server.booking, cancellation: { refundPercent: 50, refundAmount: 27_000 } };
  await dialog(page).getByRole('button', { name: 'Hủy đơn, nhận lại 54.000đ' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Mức hoàn vừa thay đổi.');
  expect(server.cancels).toBe(0);

  // Two clicks before a render still cancel once
  await dialog(page)
    .getByRole('button', { name: 'Hủy đơn, nhận lại 27.000đ' })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
  await expect(main(page)).toContainText('Đã hủy đơn. Bạn được hoàn 27.000đ.');
  expect(server.cancels).toBe(1);
});

test('no refund and no payment each have their own words', async ({ page }) => {
  await open(page, paid(0, 0));
  await trigger(page).click();
  await expect(dialog(page)).toContainText('Còn chưa đầy 6 giờ là đến giờ chơi');
  await dialog(page).getByRole('button', { name: 'Hủy đơn, mất cọc 54.000đ' }).click();
  await expect(main(page)).toContainText('Đã hủy đơn. 54.000đ tiền cọc không được hoàn lại.');

  await open(page, fakeBooking());
  await trigger(page).click();
  await expect(dialog(page)).toContainText('Đơn này chưa trả cọc');
  await dialog(page).getByRole('button', { name: 'Hủy đơn', exact: true }).click();
  await expect(main(page).getByText('Đã hủy đơn.', { exact: true })).toBeVisible();
});

test('a booking that has started cannot be cancelled', async ({ page }) => {
  const server = await open(page, paid(0, 0));
  await trigger(page).click();
  server.refusal = 'BOOKING_STARTED';
  await dialog(page).getByRole('button', { name: 'Hủy đơn, mất cọc 54.000đ' }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('Đã đến giờ chơi');

  // The server now says it is not possible any more
  server.booking = { ...server.booking, cancellation: null };
  await dialog(page).getByRole('button', { name: 'Giữ đơn' }).click();
  await page.reload();
  await expect(main(page)).toContainText(server.booking.code);
  await expect(trigger(page)).toBeHidden();
});

test('nothing is said to be cancelled or unknown when nothing was sent', async ({ page }) => {
  const server = await open(page, paid(50, 27_000));
  await trigger(page).click();
  const confirm = dialog(page).getByRole('button', { name: 'Hủy đơn, nhận lại 27.000đ' });
  await expect(confirm).toBeVisible();
  await page.route(`**/api/v1/bookings/${server.booking.id}`, (route) =>
    route.abort('connectionreset'),
  );
  await confirm.click();
  await expect(dialog(page).getByRole('alert')).toContainText('nên chưa hủy gì cả');
  expect(server.cancels).toBe(0);
});

test('a cancellation whose answer got lost is shown as done', async ({ page }) => {
  const server = await open(page, paid(50, 27_000));
  await page.route(`**/api/v1/bookings/${server.booking.id}/cancel`, (route) => {
    server.booking = {
      ...server.booking,
      status: 'CANCELLED',
      cancelledAt: new Date().toISOString(),
      cancellation: null,
      payments: [fakePayment('REFUND_PENDING', { refundAmount: 27_000 })],
    };
    return route.abort('connectionreset');
  });
  await trigger(page).click();
  await dialog(page).getByRole('button', { name: 'Hủy đơn, nhận lại 27.000đ' }).click();
  await expect(main(page)).toContainText('Đã hủy đơn. Bạn được hoàn 27.000đ.');
  await expect(dialog(page)).toBeHidden();
});
