import { expect, test, type Page } from '@playwright/test';
import { bookingSchema, myBookingsResponseSchema, type Booking } from '@courtbook/shared';
import {
  apiError,
  daysFromToday,
  fakeBooking,
  instantOf,
  json,
  mockAvailability,
  mockQuote,
  venueDetail,
  type Block,
} from './booking-mocks';
import { fillLogin, signUp } from './helpers';

// The booking endpoints are stood in for, see booking-mocks.ts

const answerBooking = (page: Page, booking: () => Booking) =>
  page.route(`**/api/v1/bookings/${booking().id}`, (route) =>
    json(route, 200, bookingSchema.parse({ ...booking(), serverTime: new Date().toISOString() })),
  );

const listOf = (items: Booking[], total = items.length, page = 1) =>
  myBookingsResponseSchema.parse({ items, page, limit: 10, total });

test.beforeEach(async ({ context }) => {
  await signUp(context);
});

test('holding a slot leads to the checkout page with what was held', async ({ page }) => {
  const venue = await venueDetail(page, 'cau-long-may-tre');
  let blocks: Block[] = [];
  await mockAvailability(page, venue, { blocks: () => blocks });
  await mockQuote(page);
  const booking = fakeBooking();
  let sent: unknown;
  await page.route('**/api/v1/bookings', (route) => {
    sent = route.request().postDataJSON();
    return json(route, 201, booking);
  });
  await answerBooking(page, () => booking);
  // What the customer holds, as their own list tells it
  let mine: Booking[] = [];
  await page.route('**/api/v1/me/bookings?*', (route) => json(route, 200, listOf(mine)));

  const date = daysFromToday(3);
  await page.goto(`/venues/${venue.slug}?date=${date}&court=${venue.courts[0]!.id}&start=18:00`);
  await page.getByRole('button', { name: 'Giữ chỗ' }).click();

  await expect(page).toHaveURL(`/checkout/${booking.id}`);
  expect(sent).toEqual({ courtId: venue.courts[0]!.id, date, startMinute: 1080, endMinute: 1140 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  const main = page.getByRole('main');
  await expect(main).toContainText('18:00–19:30');
  await expect(main).toContainText('54.000đ');
  await expect(main).toContainText('126.000đ');
  await expect(main).toContainText('được hoàn 100% tiền cọc');
  await expect(main).toContainText('không trừ tiền thật');
  // Nothing is paid yet, so no refund sum is promised
  await expect(main).not.toContainText('Nếu hủy lúc này');
  await expect(main.getByRole('button', { name: 'Thanh toán cọc 54.000đ' })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText(/^(9:5\d|10:00)$/);

  // Back on the grid the time is held, by this customer, and the page points to the booking
  blocks = [[0, '18:00', '19:00', 'HELD']];
  mine = [
    {
      ...booking,
      court: { id: venue.courts[0]!.id, name: 'Sân 1', sport: venue.courts[0]!.sport },
      startAt: `${date}T11:00:00.000Z`,
      endAt: `${date}T12:00:00.000Z`,
    },
  ];
  await page.goBack();
  const bar = page.getByRole('region', { name: 'Đặt sân' });
  await expect(bar).toContainText('Bạn đang giữ giờ này');
  await expect(bar.getByRole('link', { name: 'Thanh toán tiếp' })).toHaveAttribute(
    'href',
    `/checkout/${booking.id}`,
  );
});

test('the hold counts down by the server clock and ends on its own', async ({ page }) => {
  await page.clock.install();
  const booking = fakeBooking({ holdExpiresAt: new Date(Date.now() + 125_000).toISOString() });
  let current = booking;
  await answerBooking(page, () => current);
  await page.goto(`/checkout/${booking.id}`);

  await expect(page.getByRole('timer')).toHaveText(/^2:0\d$/);
  await expect(page.getByText('Sắp hết giờ giữ chỗ.')).toBeHidden();
  await page.clock.runFor(10_000);
  await expect(page.getByText('Sắp hết giờ giữ chỗ.')).toBeVisible();

  current = { ...booking, status: 'EXPIRED', cancellation: null };
  await page.clock.runFor(130_000);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã hết thời gian giữ chỗ');
  await expect(page.getByRole('timer')).toBeHidden();
  await expect(page.getByRole('link', { name: 'Chọn giờ khác' })).toHaveAttribute(
    'href',
    new RegExp(`^/venues/cau-long-may-tre\\?date=${daysFromToday(3)}&court=`),
  );
});

test('a booking of someone else is simply not found', async ({ page }) => {
  await page.route('**/api/v1/bookings/*', (route) => apiError(route, 404, 'NOT_FOUND'));
  await page.goto('/me/bookings/11111111-1111-4111-8111-111111111111');
  await expect(page.getByRole('heading', { name: 'Không tìm thấy đơn đặt sân' })).toBeVisible();
});

test('the list has three tabs, empty and error states, and opens a booking', async ({ page }) => {
  const date = daysFromToday(2);
  const upcoming = fakeBooking({
    status: 'CONFIRMED',
    holdExpiresAt: null,
    startAt: instantOf(date, '07:00'),
    endAt: instantOf(date, '08:00'),
    cancellation: { refundPercent: 100, refundAmount: 54_000 },
  });
  let broken = false;
  await page.route('**/api/v1/me/bookings?*', (route) => {
    const tab = new URL(route.request().url()).searchParams.get('tab');
    if (broken) return apiError(route, 500, 'INTERNAL_ERROR', 'Máy chủ đang gặp sự cố.');
    return json(route, 200, listOf(tab === 'UPCOMING' ? [upcoming] : []));
  });
  await answerBooking(page, () => upcoming);

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Chính' })
    .getByRole('link', { name: 'Đơn của tôi' })
    .click();
  const tabs = page.getByRole('navigation', { name: 'Loại đơn' });
  await expect(tabs.getByRole('link', { name: 'Sắp tới' })).toHaveAttribute('aria-current', 'page');
  const card = page.getByRole('article');
  await expect(card).toContainText('07:00–08:00');
  await expect(card).toContainText('Đã đặt');

  await card.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Đơn ${upcoming.code}`);
  await expect(page.getByRole('main')).toContainText('bạn được hoàn 54.000đ');
  await page.goBack();

  await tabs.getByRole('link', { name: 'Đã chơi' }).click();
  await expect(page.getByText('Bạn chưa chơi lượt nào đặt qua CourtBook.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Tìm sân' })).toBeVisible();

  broken = true;
  await tabs.getByRole('link', { name: 'Đã hủy' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Máy chủ đang gặp sự cố.');
  broken = false;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByText('Không có đơn nào đã hủy hoặc hết hạn.')).toBeVisible();
});

test('the header fits a 360px phone and owners get no "my bookings"', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.route('**/api/v1/me/bookings?*', (route) => json(route, 200, listOf([])));
  await page.goto('/me/bookings');
  await expect(page.getByText('Bạn chưa đặt sân nào cho thời gian tới.')).toBeVisible();
  const header = await page.locator('header').boundingBox();
  expect(header!.height).toBeLessThan(80); // one row

  await context.clearCookies();
  await page.goto('/login');
  await fillLogin(page, 'demo.chusan1@example.test', 'courtbook-demo');
  await expect(page).toHaveURL('/owner/venues');
  await expect(page.getByRole('link', { name: 'Đơn của tôi' })).toHaveCount(0);
  await page.goto('/me/bookings');
  await expect(
    page.getByRole('heading', { name: 'Bạn không có quyền xem trang này' }),
  ).toBeVisible();
});
