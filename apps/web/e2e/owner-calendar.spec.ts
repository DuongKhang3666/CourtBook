// The calendar of an owner against the real API: bookings at the counter, blocked hours, hours
// taken by somebody else meanwhile, and games nobody came to. Every test has a court of its own.
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import type { OwnerBooking, ReportSummaryResponse } from '@courtbook/shared';
import { daysFromToday } from './booking-mocks';
import { playAnHourAgo } from './database';
import { fillLogin, newAccount, signUp } from './helpers';
import { cell, test, type LiveCourt } from './live-booking';
import { WEB_URL } from './stack';

const OWNER = { email: 'demo.chusan2@example.test', password: 'courtbook-demo' };
const date = daysFromToday(5);

const main = (page: Page) => page.getByRole('main');
const dialog = (page: Page) => page.getByRole('alertdialog');
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

/** Signs the owner in and opens the calendar of the venue of the test courts. */
async function openCalendar(page: Page, day = date, extra = '') {
  await page.goto('/login');
  await fillLogin(page, OWNER.email, OWNER.password);
  await expect(page).toHaveURL('/owner/venues');
  const { id } = await (await page.request.get('/api/v1/venues/pickleball-sao-khue')).json();
  await page.goto(`/owner/calendar?venue=${id}&date=${day}${extra}`);
  return id as string;
}

/** Makes an hour at the counter through the API, as the signed in owner. */
async function walkIn(page: Page, court: LiveCourt, startMinute: number) {
  const response = await page.request.post(`/api/v1/owner/courts/${court.id}/walk-ins`, {
    headers: { Origin: WEB_URL },
    data: { date, startMinute, endMinute: startMinute + 60, customerName: 'Khách Quầy' },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as OwnerBooking;
}

test('a booking made at the counter is taken for customers too', async ({
  page,
  court,
  browser,
}) => {
  await openCalendar(page);
  const free = cell(page, court, '08:00');
  await expect(free).toHaveAccessibleName(/còn trống$/);
  await free.click();

  const form = page.getByRole('form', { name: 'Tạo đơn tại quầy' });
  // The price is there before anything is saved, and no deposit is asked for
  await expect(form).toContainText('Thu tại sân 80.000đ (1 giờ)');
  await expect(form).toContainText('không có cọc');
  await form.getByRole('button', { name: 'Tạo đơn tại quầy' }).click();
  await expect(form.getByLabel('Tên khách')).toBeFocused();
  await expect(main(page)).toContainText('Vui lòng nhập tên khách.');

  await form.getByLabel('Đến').selectOption({ label: '09:30' });
  await expect(form).toContainText('Thu tại sân 120.000đ (1,5 giờ)');
  await form.getByLabel('Tên khách').fill('Khách Quầy');
  await form.getByLabel('Số điện thoại (không bắt buộc)').fill('0901234567');
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/walk-ins')) sent.push(request.url());
  });
  await form.getByRole('button', { name: 'Tạo đơn tại quầy' }).dblclick();

  await expect(page.getByText(/Đã tạo đơn CB\w{6} cho Khách Quầy/)).toBeVisible();
  await expect(form).toHaveCount(0);
  expect(sent).toHaveLength(1);
  const taken = cell(page, court, '08:00');
  await expect(taken).toHaveAccessibleName(/đơn tại quầy, Khách Quầy, từ 08:00–09:30/);
  await expect(taken).toContainText('Tại quầy');
  await expect(taken).toBeFocused();

  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Chi tiết đơn' });
  await expect(panel.getByRole('heading', { name: 'Chi tiết đơn' })).toBeFocused();
  await expect(panel.getByRole('link', { name: 'Gọi 0901234567' })).toHaveAttribute(
    'href',
    'tel:0901234567',
  );
  await expect(panel).toContainText('Thu tại sân 120.000đ. Không có cọc.');
  await expect(panel.getByRole('button', { name: 'Đánh dấu không đến' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Đóng' }).click();
  await expect(taken).toBeFocused();

  const customer = await (await browser.newContext({ baseURL: WEB_URL })).newPage();
  await customer.goto(court.path(date));
  await expect(cell(customer, court, '08:00')).toHaveAccessibleName(/đã đặt$/);
  await expect(cell(customer, court, '09:00')).toHaveAccessibleName(/đã đặt$/);
  await customer.context().close();
});

test('hours are blocked and opened again', async ({ page, court, browser }) => {
  await openCalendar(page);
  await cell(page, court, '13:00').click();
  await page.getByRole('radio', { name: 'Khóa giờ' }).check();
  const form = page.getByRole('form', { name: 'Khóa giờ' });
  await form.getByLabel('Đến').selectOption({ label: '19:00' });
  await form.getByLabel('Ghi chú (không bắt buộc)').fill('Sửa mái');
  await form.getByRole('button', { name: 'Khóa giờ' }).click();
  await expect(page.getByText(/Đã khóa 13:00–19:00/)).toBeVisible();
  const blocked = cell(page, court, '13:00');
  await expect(blocked).toHaveAccessibleName(/đã khóa, Sửa mái, từ 13:00–19:00/);
  await expect(blocked).toContainText('Khóa giờ');

  const customer = await (await browser.newContext({ baseURL: WEB_URL })).newPage();
  await customer.goto(court.path(date));
  await expect(cell(customer, court, '18:30')).toHaveAccessibleName(/không mở/);

  await blocked.click();
  await page.getByRole('button', { name: 'Mở lại giờ này' }).click();
  await expect(dialog(page)).toContainText('sẽ nhận đặt lại từ 13:00–19:00');
  await dialog(page).getByRole('button', { name: 'Mở lại' }).click();
  await expect(page.getByText(/Đã mở lại giờ 13:00–19:00/)).toBeVisible();
  await expect(cell(page, court, '13:00')).toHaveAccessibleName(/còn trống$/);

  await customer.reload();
  await expect(cell(customer, court, '18:30')).toHaveAccessibleName(/còn trống/);
  await customer.context().close();
});

test('an hour a customer takes meanwhile is refused, and nothing typed is lost', async ({
  page,
  court,
  browser,
}) => {
  await openCalendar(page);
  await cell(page, court, '10:00').click();
  const form = page.getByRole('form', { name: 'Tạo đơn tại quầy' });
  await form.getByLabel('Tên khách').fill('Anh Đến Sau');
  await expect(form).toContainText('Thu tại sân 80.000đ');

  const other = await browser.newContext({ baseURL: WEB_URL });
  await signUp(other);
  const held = await other.request.post('/api/v1/bookings', {
    headers: { Origin: WEB_URL },
    data: { courtId: court.id, date, startMinute: 600, endMinute: 660 },
  });
  expect(held.status(), await held.text()).toBe(201);
  await other.close();

  await form.getByRole('button', { name: 'Tạo đơn tại quầy' }).click();
  await expect(form.getByRole('alert')).toContainText('vừa có người đặt');
  await expect(form.getByLabel('Tên khách')).toHaveValue('Anh Đến Sau');
  const taken = cell(page, court, '10:00');
  await expect(taken).toHaveAccessibleName(/đơn online, .*đang trả tiền/);

  // Somebody who is paying cannot be cancelled, so no button offers it
  await taken.click();
  const panel = page.getByRole('region', { name: 'Chi tiết đơn' });
  await expect(panel).toContainText('Khách đang trả tiền nên chưa hủy được.');
  await expect(panel.getByRole('button', { name: 'Hủy đơn' })).toHaveCount(0);

  // What was typed comes back with the next free hour
  await cell(page, court, '11:00').click();
  await expect(page.getByLabel('Tên khách')).toHaveValue('Anh Đến Sau');
});

test('a game nobody came to leaves the venue with the deposit only', async ({ page, court }) => {
  const venueId = await openCalendar(page);
  const booking = await walkIn(page, court, 900);
  playAnHourAgo(booking.code);
  const startAt = new Date(Math.floor(Date.now() / 3_600_000 - 2) * 3_600_000);
  const played = startAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const revenue = async () => {
    const response = await page.request.get(
      `/api/v1/owner/reports/summary?venueId=${venueId}&from=${played}&to=${played}`,
    );
    return ((await response.json()) as ReportSummaryResponse).revenue;
  };
  const before = await revenue();

  await page.goto(`/owner/calendar?venue=${venueId}&date=${played}&booking=${booking.id}`);
  const panel = page.getByRole('region', { name: 'Chi tiết đơn' });
  // It has started: too late to cancel
  await expect(panel.getByRole('button', { name: 'Hủy đơn' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Đánh dấu không đến' }).click();
  await expect(dialog(page)).toContainText('doanh thu của đơn này thành 0đ, thay vì 80.000đ');
  await expect(dialog(page)).toContainText('Không hoàn tác được.');
  await dialog(page).getByRole('button', { name: 'Đánh dấu không đến' }).click();

  await expect(page.getByText('Đã đánh dấu Khách Quầy không đến.')).toBeVisible();
  await expect(panel).toContainText('Khách không đến: doanh thu 0đ.');
  await expect(panel.getByRole('button', { name: 'Đánh dấu không đến' })).toHaveCount(0);
  expect(await revenue()).toBe(before - 80_000);
});

test('on a small phone the calendar shows one court and one day, and the form is a page', async ({
  page,
  court,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openCalendar(page, date, `&view=week&court=${court.id}`);
  const grid = page.getByRole('grid', { name: `Lịch trong ngày của ${court.name}` });
  await expect(grid).toBeVisible();
  await expect(page.getByRole('group', { name: 'Kiểu xem' })).toHaveCount(0);
  expect(await pageWidth(page)).toBeLessThanOrEqual(360);

  // The keyboard walks the grid and opens a free half hour
  await cell(page, court, '07:00').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Giờ trống' })).toBeFocused();
  await expect(page.getByRole('grid')).toHaveCount(0);
  await expect(page.getByLabel('Từ')).toHaveValue('450');
  await expect(page.getByRole('button', { name: 'Tạo đơn tại quầy' })).toBeVisible();
  expect(await pageWidth(page)).toBeLessThanOrEqual(360);

  // "Back" closes it, and the focus returns to the cell
  await page.goBack();
  await expect(grid).toBeVisible();
  await expect(cell(page, court, '07:30')).toBeFocused();

  await page.setViewportSize({ width: 800, height: 740 });
  await expect(page.getByRole('grid', { name: `Lịch trong tuần của ${court.name}` })).toBeVisible();
  expect(await pageWidth(page)).toBeLessThanOrEqual(800);
  await page.setViewportSize({ width: 1280, height: 740 });
  await page.getByRole('button', { name: 'Theo ngày' }).click();
  await expect(page.getByRole('grid', { name: 'Lịch trong ngày của các sân' })).toBeVisible();
  expect(await pageWidth(page)).toBeLessThanOrEqual(1280);
  await expect(page).not.toHaveURL(/view=week/);
});

test('the calendar catches up, keeps the courts that are off, and takes a typed date', async ({
  page,
  court,
}) => {
  const venueId = await openCalendar(page);
  await expect(cell(page, court, '16:00')).toHaveAccessibleName(/còn trống$/);

  // Coming back to the tab reads the calendar again
  await walkIn(page, court, 960);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(cell(page, court, '16:00')).toHaveAccessibleName(/đơn tại quầy, Khách Quầy/);

  const off = await page.request.patch(`/api/v1/owner/courts/${court.id}`, {
    headers: { Origin: WEB_URL },
    data: { isActive: false },
  });
  expect(off.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('row', { name: new RegExp(court.name) })).toContainText('(đã tắt)');
  await expect(cell(page, court, '16:00')).toHaveAccessibleName(/Khách Quầy/);
  // Marked as unavailable, yet still pressable: pressing says why
  await cell(page, court, '15:00').click({ force: true });
  await expect(page.getByText('Sân đã tắt hoặc cơ sở không hoạt động')).toBeVisible();

  // Month, day, year, as this browser orders them
  const [year, month, day] = daysFromToday(-1).split('-');
  await page.getByLabel('Ngày', { exact: true }).focus();
  await page.keyboard.type(`${month}${day}${year}`);
  await expect(page).toHaveURL(`/owner/calendar?venue=${venueId}&date=${daysFromToday(-1)}`);
  await page.locator('[data-slot-cell][aria-label$=", đã qua"]').first().click({ force: true });
  await expect(page.getByText('Giờ này đã qua.')).toBeVisible();
});

/**
 * A court of a venue that never closes, so that a game can be running whatever time the test runs
 * at. The owner of it is signed in on `page`.
 */
async function courtOpenAllDay(page: Page, browser: Browser) {
  await signUp(page.context(), newAccount(), 'OWNER');
  const send = async (request: APIRequestContext, method: string, path: string, data: object) => {
    const response = await request.fetch(`${WEB_URL}/api/v1/${path}`, {
      method,
      data,
      headers: { Origin: WEB_URL },
    });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  const venue = (await send(page.request, 'POST', 'owner/venues', {
    name: `Sân đêm ${randomUUID().slice(0, 8)}`,
    address: '12 Đường Thử Nghiệm',
    district: 'Quận 12',
    city: 'TP. Hồ Chí Minh',
    phone: '0900000000',
    openMinute: 0,
    closeMinute: 1440,
  })) as { id: string };

  const admin = await browser.newContext();
  await send(admin.request, 'POST', 'auth/login', {
    email: 'demo.admin@example.test',
    password: 'courtbook-admin',
  });
  await send(admin.request, 'POST', `admin/venues/${venue.id}/approve`, {});
  await admin.close();

  const court = (await send(page.request, 'POST', `owner/venues/${venue.id}/courts`, {
    name: 'Sân 1',
    sport: 'BADMINTON',
  })) as { id: string };
  await send(page.request, 'PUT', `owner/courts/${court.id}/price-rules`, {
    rules: ['WEEKDAY', 'WEEKEND'].map((dayType) => ({
      dayType,
      startMinute: 0,
      endMinute: 1440,
      pricePerHour: 100_000,
    })),
  });
  return {
    venueId: venue.id,
    // A venue without a court is not shown to the tests that search
    close: () => send(page.request, 'PATCH', `owner/courts/${court.id}`, { isActive: false }),
  };
}

test('a game that is running can still be written down at the counter', async ({
  page,
  browser,
}) => {
  const { venueId, close } = await courtOpenAllDay(page, browser);
  const [hours, minutes] = new Date()
    .toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' })
    .split(':')
    .map(Number);
  // The half hour of now. After 23:00 the last full hour of the day is the one that is running
  const minute = Math.min(hours! * 60 + (minutes! < 30 ? 0 : 30), 1380);
  const time = [Math.floor(minute / 60), minute % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');

  await page.goto(`/owner/calendar?venue=${venueId}&date=${daysFromToday(0)}`);
  const now = page.getByRole('button', { name: new RegExp(`^Sân 1, ${time} đến`) });
  await expect(now).toHaveAccessibleName(/đã bắt đầu, còn ghi được đơn tại quầy$/);
  await now.click();

  const form = page.getByRole('form', { name: 'Tạo đơn tại quầy' });
  await expect(form).toContainText('Thu tại sân 100.000đ (1 giờ)');
  await expect(form).toContainText('Giờ chơi đã bắt đầu: vẫn tính đủ cả khung');
  await form.getByLabel('Tên khách').fill('Khách Đang Chơi');
  await form.getByRole('button', { name: 'Tạo đơn tại quầy' }).click();

  await expect(page.getByText(/Đã tạo đơn CB\w{6} cho Khách Đang Chơi/)).toBeVisible();
  await expect(now).toHaveAccessibleName(/đơn tại quầy, Khách Đang Chơi/);
  await now.click();
  const panel = page.getByRole('region', { name: 'Chi tiết đơn' });
  await expect(panel.getByRole('button', { name: 'Đánh dấu không đến' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Hủy đơn' })).toHaveCount(0);
  await close();
});

test('two months ahead hours can be blocked but not booked', async ({ page, court }) => {
  const venueId = await openCalendar(page, daysFromToday(60));
  const free = cell(page, court, '09:00');
  await expect(free).toHaveAccessibleName(/còn trống, chỉ khóa giờ được$/);
  await free.click();
  await expect(page.getByRole('radio', { name: 'Đơn tại quầy' })).toBeDisabled();
  await expect(page.getByText('Đơn tại quầy chỉ tạo được cho 14 ngày tới')).toBeVisible();
  const form = page.getByRole('form', { name: 'Khóa giờ' });
  await form.getByRole('button', { name: 'Khóa giờ' }).click();
  await expect(page.getByText(/Đã khóa 09:00–09:30/)).toBeVisible();
  await expect(free).toHaveAccessibleName(/đã khóa/);

  await page.goto(`/owner/calendar?venue=${venueId}&date=${daysFromToday(91)}`);
  await cell(page, court, '09:00').click({ force: true });
  await expect(page.getByText('Chỉ khóa giờ được trong 90 ngày tới.')).toBeVisible();
});
