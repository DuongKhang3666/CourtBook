import { expect, test, type Page } from '@playwright/test';
import type { CreateBookingRequest } from '@courtbook/shared';
import {
  apiError,
  daysFromToday,
  instantOf,
  json,
  mockAvailability,
  mockQuote,
  venueDetail,
  type Block,
} from './booking-mocks';
import { fillLogin, loginLink, signUp, signUpAndForget } from './helpers';

// Venue and courts are the seeded ones. Availability, quote and hold are stood in for.
const SLUG = 'cau-long-may-tre';
const date = daysFromToday(1);
const PHONE = { width: 390, height: 780 };

const bar = (page: Page) => page.getByRole('region', { name: 'Đặt sân' });
const cell = (page: Page, court: string, time: string) =>
  page.getByRole('button', { name: new RegExp(`^${court}, ${time} đến`) });
const holdButton = (page: Page) => bar(page).getByRole('button', { name: 'Giữ chỗ' });
const query = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

async function open(
  page: Page,
  { blocks, search = '' }: { blocks?: () => Block[]; search?: string } = {},
) {
  const venue = await venueDetail(page, SLUG);
  await mockAvailability(page, venue, { blocks });
  await mockQuote(page);
  await page.goto(`/venues/${SLUG}?date=${date}${search}`);
  await expect(page.getByRole('grid')).toBeVisible();
  return venue;
}

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test('two taps pick 1.5 hours, the amounts follow and a reload keeps them', async ({ page }) => {
    const venue = await open(page, { blocks: () => [[0, '20:00', '21:00', 'BOOKED']] });

    await cell(page, 'Sân 1', '18:00').tap();
    await expect(bar(page)).toContainText('18:00–19:00');
    await cell(page, 'Sân 1', '19:00').tap();
    await expect(bar(page)).toContainText('18:00–19:30');
    await expect(bar(page)).toContainText('1,5 giờ');
    await expect(bar(page)).toContainText('180.000đ'); // total
    await expect(bar(page)).toContainText('54.000đ'); // deposit, from the quote
    await expect(bar(page)).toContainText('126.000đ');
    expect(query(page)).toMatchObject({ court: venue.courts[0]!.id, start: '18:00', end: '19:30' });

    // A taken cell says why and leaves the selection alone
    await cell(page, 'Sân 1', '20:00').tap({ force: true });
    await expect(bar(page)).toContainText('Giờ 20:00 đã có người đặt.');
    await expect(bar(page)).toContainText('18:00–19:30');

    await page.reload();
    await expect(bar(page)).toContainText('18:00–19:30');
    await expect(cell(page, 'Sân 1', '19:00')).toBeInViewport();

    await bar(page).getByRole('button', { name: 'Bỏ chọn' }).tap();
    await expect(bar(page)).toBeHidden();
    expect(query(page).start).toBeUndefined();
  });

  test('Tab goes from the court tabs straight into the grid', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Sân 1' }).focus();
    await page.keyboard.press('ArrowRight'); // the next court tab
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(cell(page, 'Sân 2', '05:00')).toBeFocused();
    // An hour per row here: down is one hour later, right half an hour
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(bar(page)).toContainText('06:30–07:30');
  });

  test('tabs switch the court and nothing scrolls sideways', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Sân 2' }).tap();
    await cell(page, 'Sân 2', '07:00').tap();
    await expect(bar(page)).toContainText('Sân 2');
    await page.getByRole('tab', { name: /Sân 1/ }).tap();
    // Looking at another court does not throw the selection away
    await expect(bar(page)).toContainText('07:00–08:00');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBe(0);
  });
});

test('keyboard only: one Tab stop, arrows move, Enter picks, then the hold button', async ({
  page,
  context,
}) => {
  await signUp(context);
  await open(page);
  let sent: unknown;
  await page.route('**/api/v1/bookings', (route) => {
    sent = route.request().postDataJSON();
    return apiError(route, 409, 'PENDING_LIMIT_REACHED');
  });

  // The last day chip, then the grid is the next stop
  await page.getByRole('navigation', { name: 'Chọn ngày' }).getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  await expect(cell(page, 'Sân 1', '05:00')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, 'Sân 2', '05:30')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText('05:30–06:30');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(bar(page)).toContainText('05:30–07:00');
  await expect(page.locator('[aria-live="polite"].sr-only')).toContainText('1,5 giờ');

  await page.keyboard.press('Tab'); // out of the grid at once
  await expect(bar(page).getByRole('button', { name: 'Bớt 30 phút' })).toBeFocused();
  await holdButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(bar(page).getByRole('alert')).toContainText('Bạn đang giữ 2 chỗ.');
  await expect(bar(page).getByRole('link', { name: 'Xem Đơn của tôi' })).toBeVisible();
  expect(sent).toMatchObject({ date, startMinute: 330, endMinute: 420 });

  // Escape in the grid clears the selection
  await cell(page, 'Sân 2', '06:00').focus();
  await page.keyboard.press('Escape');
  await expect(holdButton(page)).toBeHidden();
});

test('a guest logs in from the hold button and comes back to the same choice', async ({
  page,
  context,
}) => {
  const account = await signUpAndForget(context);
  await open(page);
  await cell(page, 'Sân 3', '18:00').click();
  await expect(bar(page)).toContainText('18:00–19:00');
  const chosen = query(page);

  await holdButton(page).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await fillLogin(page, account.email);

  await expect(bar(page)).toContainText('18:00–19:00');
  await expect(bar(page)).toContainText('Sân 3');
  expect(query(page)).toEqual(chosen);
  await expect(holdButton(page)).toBeEnabled();
  await expect(loginLink(page)).toBeHidden();
});

test('the button locks while sending, and a taken slot is told and cleared', async ({
  page,
  context,
}) => {
  await signUp(context);
  let blocks: Block[] = [];
  const venue = await open(page, { blocks: () => blocks });
  let calls = 0;
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route('**/api/v1/bookings', async (route) => {
    calls++;
    await held;
    blocks = [[0, '18:00', '19:00', 'BOOKED']];
    await apiError(route, 409, 'SLOT_TAKEN');
  });

  await cell(page, 'Sân 1', '18:00').click();
  // Twice before the page has drawn the locked button
  await holdButton(page).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  const sending = bar(page).getByRole('button', { name: 'Đang giữ chỗ…' });
  await expect(sending).toBeDisabled();
  await sending.click({ force: true });
  answer();

  await expect(bar(page).getByRole('alert')).toContainText('Khung giờ này vừa có người đặt.');
  await expect(cell(page, 'Sân 1', '18:00')).toHaveAccessibleName(/đã đặt/);
  expect(calls).toBe(1);
  // Same day and court, only the time is gone
  expect(query(page)).toEqual({ date, court: venue.courts[0]!.id });
});

test('a lost connection after sending does not claim that nothing was booked', async ({
  page,
  context,
}) => {
  await signUp(context);
  await open(page);
  await page.route('**/api/v1/bookings', (route) => route.abort('connectionreset'));
  await cell(page, 'Sân 1', '18:00').click();
  await holdButton(page).click();
  await expect(bar(page).getByRole('alert')).toContainText('chưa rõ chỗ đã được giữ hay chưa');
  await expect(bar(page)).toContainText('18:00–19:00');
});

test('a selected time that someone else takes is dropped when the tab is shown again', async ({
  page,
}) => {
  let blocks: Block[] = [];
  await open(page, { blocks: () => blocks });
  await cell(page, 'Sân 1', '18:00').click();
  await expect(bar(page)).toContainText('18:00–19:00');

  blocks = [[0, '18:30', '19:30', 'HELD']];
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));

  await expect(bar(page)).toContainText('Giờ 18:00–19:00 ở Sân 1 không còn trống nên đã bỏ chọn.');
  await expect(cell(page, 'Sân 1', '18:30')).toHaveAccessibleName(/đang có người giữ/);
  expect(query(page).start).toBeUndefined();
});

test('"over" follows the clock of the server, not the one of the device', async ({ page }) => {
  // A device set years ahead must not turn the whole day into the past
  await page.clock.setFixedTime(new Date('2031-01-01T12:00:00Z'));
  const venue = await venueDetail(page, SLUG);
  await mockAvailability(page, venue, { clock: '18:10' });
  await page.goto(`/venues/${SLUG}`);

  await expect(cell(page, 'Sân 1', '18:00')).toHaveAccessibleName(/đã qua/);
  await expect(cell(page, 'Sân 1', '18:30')).toHaveAccessibleName(/còn trống/);
});

test('an owner is told that the account cannot book', async ({ page }) => {
  await page.goto('/login');
  await fillLogin(page, 'demo.chusan1@example.test', 'courtbook-demo');
  await expect(page).toHaveURL('/owner/venues');
  await open(page);
  await cell(page, 'Sân 1', '18:00').click();
  await expect(bar(page)).toContainText('Tài khoản chủ sân không đặt được sân.');
  await expect(holdButton(page)).toBeHidden();
});

test('a quote that keeps disagreeing with the grid is not asked for again and again', async ({
  page,
}) => {
  await page.clock.install();
  const venue = await venueDetail(page, SLUG);
  await mockAvailability(page, venue);
  await mockQuote(page);
  let asked = 0;
  // The later route wins: the same quote for 1 hour that the grid prices differently
  await page.route('**/api/v1/bookings/quote', (route) => {
    asked += 1;
    const body = route.request().postDataJSON() as CreateBookingRequest;
    return json(route, 200, {
      courtId: body.courtId,
      startAt: instantOf(body.date, '18:00'),
      endAt: instantOf(body.date, '19:00'),
      totalAmount: 999_000,
      depositAmount: 54_000,
      payAtVenueAmount: 945_000,
      slots: [],
    });
  });
  await page.goto(`/venues/${SLUG}?date=${date}&court=${venue.courts[0]!.id}&start=18:00`);

  await expect(bar(page)).toContainText(/Giá vừa thay đổi: từ [\d.]+đ thành 999\.000đ\./);
  await page.waitForTimeout(1500);
  expect(asked).toBe(1);
  // While they disagree it is asked again at the pace of the grid, no faster
  await page.clock.fastForward(61_000);
  await expect.poll(() => asked).toBe(2);
  await page.waitForTimeout(1000);
  expect(asked).toBe(2);
});

test('the grid can fail and be asked again, keeping the chosen time on screen', async ({
  page,
}) => {
  const venue = await venueDetail(page, SLUG);
  let broken = true;
  await mockAvailability(page, venue);
  await page.route('**/api/v1/venues/*/availability*', (route) =>
    broken ? apiError(route, 500, 'INTERNAL_ERROR', 'Máy chủ đang gặp sự cố.') : route.fallback(),
  );
  await page.goto(`/venues/${SLUG}?date=${date}&court=${venue.courts[0]!.id}&start=18:00`);

  await expect(page.getByRole('main')).toContainText('Chưa tải được giờ trống');
  await expect(bar(page)).toContainText('từ 18:00');
  // Not pinned over the page while there is no grid
  await expect(bar(page)).toHaveCSS('position', 'static');
  broken = false;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(bar(page)).toContainText('18:00–19:00');
  expect(query(page).end).toBe('19:00');
});
