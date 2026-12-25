// The dashboard of an owner against the real API. Other tests book on the seeded courts while these
// run, so the page is compared with the very answer it was given, not with numbers written here.
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { ReportSummaryResponse } from '@courtbook/shared';
import { apiError, daysFromToday } from './booking-mocks';
import { fillLogin, newAccount, signUp } from './helpers';
import { WEB_URL } from './stack';

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const money = (amount: number) => `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
const rate = (value: number | null) =>
  value === null ? 'Không có giờ mở' : `${number.format(value * 100)}%`;

const answerOf = async (page: Page, action: () => Promise<unknown>) => {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/owner/reports/summary') && r.ok()),
    action(),
  ]);
  return { url: new URL(response.url()), report: (await response.json()) as ReportSummaryResponse };
};

const figure = (page: Page, name: string) =>
  page.getByRole('listitem', { name, exact: true }).locator('[data-figure]');
const chart = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const rows = (page: Page, name: string) => chart(page, name).locator('tbody tr');

async function expectShows(page: Page, report: ReportSummaryResponse) {
  await expect(figure(page, 'Doanh thu')).toHaveText(money(report.revenue));
  await expect(figure(page, 'Số đơn')).toHaveText(
    new Intl.NumberFormat('vi-VN').format(report.bookingCount),
  );
  await expect(figure(page, 'Tỷ lệ lấp đầy')).toHaveText(rate(report.occupancyRate));

  await chart(page, 'Doanh thu theo ngày').locator('summary').click();
  await expect(rows(page, 'Doanh thu theo ngày').locator('td')).toHaveText(
    report.revenueByDay.map((day) => money(day.revenue)),
  );
  await chart(page, 'Tỷ lệ lấp đầy theo khung giờ').locator('summary').click();
  await expect(rows(page, 'Tỷ lệ lấp đầy theo khung giờ').locator('td')).toHaveText(
    report.occupancyByHour.map((hour) =>
      hour.occupancyRate === null ? 'Không mở' : rate(hour.occupancyRate),
    ),
  );
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test('the numbers are those of the API, and follow the filter', async ({ page }) => {
  await page.goto('/login');
  await fillLogin(page, 'demo.chusan1@example.test', 'courtbook-demo');
  await expect(page).toHaveURL('/owner/venues');

  const first = await answerOf(page, () =>
    page.getByRole('navigation').getByRole('link', { name: 'Báo cáo' }).click(),
  );
  await expect(page).toHaveURL('/owner/reports');
  // The last 30 days of all venues
  expect(Object.fromEntries(first.url.searchParams)).toEqual({
    from: daysFromToday(-29),
    to: daysFromToday(0),
  });
  expect(first.report.revenue).toBeGreaterThan(0);
  await expectShows(page, first.report);
  await expect(chart(page, 'Doanh thu theo ngày').locator('[data-column]')).toHaveCount(
    first.report.revenueByDay.filter((day) => day.revenue > 0).length,
  );

  const venue = page.getByLabel('Cơ sở');
  await venue.selectOption({ label: 'Nhà thi đấu Bến Gió' });
  await page.getByLabel('Từ ngày').fill(daysFromToday(-10));
  await page.getByLabel('Đến ngày').fill(daysFromToday(-1));
  const second = await answerOf(page, () => page.getByLabel('Đến ngày').press('Enter'));
  const chosen = {
    venueId: await venue.inputValue(),
    from: daysFromToday(-10),
    to: daysFromToday(-1),
  };
  expect(Object.fromEntries(second.url.searchParams)).toEqual(chosen);
  expect(second.report.revenue).toBeLessThan(first.report.revenue);
  await expectShows(page, second.report);

  // The filter is in the address
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    venue: chosen.venueId,
    from: chosen.from,
    to: chosen.to,
  });
  const again = await answerOf(page, () => page.reload());
  await expect(venue).toHaveValue(chosen.venueId);
  await expect(page.getByLabel('Từ ngày')).toHaveValue(chosen.from);
  await expectShows(page, again.report);

  await page.goBack();
  await expect(venue).toHaveValue('');
  await expect(figure(page, 'Doanh thu')).toHaveText(money(first.report.revenue));
});

test('a year fits a phone, and a wrong range is refused at its field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/login');
  await fillLogin(page, 'demo.chusan1@example.test', 'courtbook-demo');
  await expect(page).toHaveURL('/owner/venues');
  await page.goto('/owner/reports');

  // 30 columns need no scrolling
  await expect(figure(page, 'Doanh thu')).toBeVisible();
  const scroller = page.getByRole('group', { name: /^Doanh thu theo ngày: cuộn ngang/ });
  await expect(scroller).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await pageWidth(page)).toBeLessThanOrEqual(360);

  // 366 days scroll inside the chart, not the page
  const from = page.getByLabel('Từ ngày');
  const to = page.getByLabel('Đến ngày');
  await from.fill(daysFromToday(-365));
  await page.getByRole('button', { name: 'Xem báo cáo' }).click();
  await expect(scroller).toBeVisible();
  // It opens at the latest days, not a year ago
  const position = await scroller.evaluate((box) => ({
    left: box.scrollLeft,
    hidden: box.scrollWidth - box.clientWidth,
  }));
  expect(position.hidden).toBeGreaterThan(0);
  expect(position.hidden - position.left).toBeLessThan(2);
  expect(await pageWidth(page)).toBeLessThanOrEqual(360);

  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/reports/summary')) asked.push(request.url());
  });
  await from.fill(daysFromToday(-366));
  await page.getByRole('button', { name: 'Xem báo cáo' }).click();
  await expect(to).toHaveAccessibleDescription('Chỉ xem được tối đa 366 ngày mỗi lần.');
  await expect(to).toBeFocused();
  await expect(figure(page, 'Doanh thu')).toHaveCount(0);

  await from.fill(daysFromToday(1));
  await page.getByRole('button', { name: 'Xem báo cáo' }).click();
  await expect(to).toHaveAccessibleDescription('Ngày kết thúc không được trước ngày bắt đầu.');
  await from.fill('');
  await page.getByRole('button', { name: 'Xem báo cáo' }).click();
  await expect(from).toHaveAccessibleDescription('Vui lòng chọn ngày.');
  await expect(to).not.toHaveAttribute('aria-invalid', 'true');
  expect(asked).toEqual([]);
});

async function newVenue(context: BrowserContext) {
  const response = await context.request.post('/api/v1/owner/venues', {
    headers: { Origin: WEB_URL },
    data: {
      name: `Sân báo cáo ${randomUUID().slice(0, 8)}`,
      address: '12 Đường Thử Nghiệm',
      district: 'Quận 12',
      city: 'TP. Hồ Chí Minh',
      phone: '0900000000',
      openMinute: 360,
      closeMinute: 1320,
    },
  });
  expect(response.status()).toBe(201);
}

test('a new owner is told what is missing instead of seeing made-up zeros', async ({ page }) => {
  await signUp(page.context(), newAccount(), 'OWNER');
  await page.goto('/owner/reports');
  await expect(page.getByText('Bạn chưa có cơ sở nào nên chưa có số liệu.')).toBeVisible();

  await newVenue(page.context());
  const { report } = await answerOf(page, () => page.reload());
  expect(report).toMatchObject({ revenue: 0, bookingCount: 0, occupancyRate: null });
  await expect(figure(page, 'Doanh thu')).toHaveText('0đ');
  await expect(figure(page, 'Số đơn')).toHaveText('0');
  // Nothing was open: not 0%
  await expect(figure(page, 'Tỷ lệ lấp đầy')).toHaveText('Không có giờ mở');
  await expect(page.getByRole('main')).toContainText('Bằng kỳ trước');
  await expect(page.getByRole('main')).toContainText('Kỳ trước không có giờ nào mở');
  await expect(page.getByRole('main')).not.toContainText(/NaN|Infinity/);
  await expect(chart(page, 'Doanh thu theo ngày')).toContainText('Không có doanh thu');
  await expect(chart(page, 'Tỷ lệ lấp đầy theo khung giờ')).toContainText('Không có giờ nào mở');

  await page.route('**/api/v1/owner/reports/summary*', (route) =>
    apiError(route, 503, 'INTERNAL_ERROR', 'Hệ thống đang bận.'),
  );
  await page.getByLabel('Từ ngày').fill(daysFromToday(-5));
  await page.getByRole('button', { name: 'Xem báo cáo' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Hệ thống đang bận.');
  await page.unroute('**/api/v1/owner/reports/summary*');
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(figure(page, 'Doanh thu')).toHaveText('0đ');
});
