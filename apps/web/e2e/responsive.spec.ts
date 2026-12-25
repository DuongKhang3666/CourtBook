// What only a browser can tell: what a line of the grid cuts through, what is marked while a time
// is chosen, and what happens to a page that stays open past midnight.
import { expect, type Page } from '@playwright/test';
import { daysFromToday, mockAvailability, venueDetail } from './booking-mocks';
import { fillLogin } from './helpers';
import { cell, test } from './live-booking';

const PHONE = { width: 390, height: 844 };

async function asOwner(page: Page) {
  await page.goto('/login');
  await fillLogin(page, 'demo.chusan2@example.test', 'courtbook-demo');
  await expect(page).toHaveURL('/owner/venues');
  const { id } = await (await page.request.get('/api/v1/venues/pickleball-sao-khue')).json();
  return id as string;
}

/**
 * Words written over two cells are crossed by the line between them unless they bring their own
 * background.
 */
async function expectWordsOnTheirOwnGround(page: Page, words: string) {
  const texts = page.getByRole('grid').getByText(words, { exact: true });
  await expect(texts.first()).toBeVisible();
  const grounds = await texts.evaluateAll((elements) =>
    elements.map((element) => getComputedStyle(element).backgroundColor),
  );
  expect(grounds).not.toContain('rgba(0, 0, 0, 0)');
}

test('no grid line runs through the words of the hours that are over', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const venueId = await asOwner(page);
  await page.goto(`/owner/calendar?venue=${venueId}&date=${daysFromToday(-1)}`);
  await expectWordsOnTheirOwnGround(page, 'Đã qua');

  // The customer's grid draws the same words the same way. It takes "over" from the clock of the
  // server, so that one is stood in for: the same hours are over whenever this test runs
  await page.context().clearCookies();
  const day = daysFromToday(3);
  const venue = await venueDetail(page, 'pickleball-sao-khue');
  await mockAvailability(page, venue, { today: day, clock: '18:10' });
  await page.goto(`/venues/pickleball-sao-khue?date=${day}`);
  await page.getByRole('button', { name: /^Hiện giờ đã qua/ }).click();
  await expectWordsOnTheirOwnGround(page, 'Đã qua');
});

test('the whole chosen time is marked, and follows the end and the court', async ({
  page,
  court,
}) => {
  const venueId = await asOwner(page);
  await page.goto(`/owner/calendar?venue=${venueId}&date=${daysFromToday(6)}`);
  const marked = () =>
    page
      .locator('[role="gridcell"], td')
      .and(page.locator('[aria-selected="true"]'))
      .locator('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
  const times = (name: string, ...starts: string[]) =>
    starts.map((start) => expect.stringMatching(new RegExp(`^${name}, ${start} đến .*đang chọn$`)));

  await cell(page, court, '07:30').click();
  await expect.poll(marked).toEqual(times(court.name, '07:30', '08:00'));
  await page.getByLabel('Đến', { exact: true }).selectOption({ label: '09:00' });
  await expect.poll(marked).toEqual(times(court.name, '07:30', '08:00', '08:30'));

  const other = await page.getByLabel('Sân', { exact: true }).locator('option').first().innerText();
  await page.getByLabel('Sân', { exact: true }).selectOption({ label: other });
  await expect.poll(marked).toEqual(times(other, '07:30', '08:00'));

  // And the date is named once
  await expect(page.getByRole('main')).not.toContainText(/[Nn]gày ngày/);
  await page.getByRole('button', { name: 'Thôi', exact: true }).click();
  await expect.poll(marked).toEqual([]);
});

test('a page left open past midnight moves to the new day when the tab is shown again', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/venues');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const refreshes: string[] = [];
  page.on('request', (request) => {
    // A refresh also makes the router load its links ahead again: those are not counted
    const headers = request.headers();
    if (headers['rsc'] !== undefined && headers['next-router-prefetch'] === undefined) {
      refreshes.push(request.url());
    }
  });
  const comeBack = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  // Same day: nothing to do
  await comeBack();
  await page.waitForTimeout(500);
  expect(refreshes).toEqual([]);

  await page.clock.setSystemTime(new Date(Date.now() + 24 * 3_600_000));
  await comeBack();
  await expect.poll(() => refreshes.length).toBe(1);
});

test('the report ends on the new day once the tab is shown again', async ({ page }) => {
  await page.clock.install();
  await asOwner(page);
  await page.goto('/owner/reports');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByLabel('Đến ngày')).toHaveValue(daysFromToday(0));

  await page.clock.setSystemTime(new Date(Date.now() + 24 * 3_600_000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByLabel('Đến ngày')).toHaveValue(daysFromToday(1));
});

test('the keyboard focus is never under the booking bar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/venues/pickleball-sao-khue?date=${daysFromToday(1)}`);
  await page.locator('[data-slot-cell]:not([aria-disabled="true"])').first().click();
  const bar = page.getByRole('region', { name: 'Đặt sân' });
  await expect(bar.getByText(/Sân 1/)).toBeVisible();

  await page.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    window.scrollTo(0, 0);
  });
  // Through the header, the venue, every date of the strip and on to the grid
  const hidden: string[] = [];
  for (let step = 0; step < 45; step++) {
    await page.keyboard.press('Tab');
    const covered = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      const box = element.getBoundingClientRect();
      const bar = document.querySelector('[aria-label="Đặt sân"]')!;
      if (element === document.body || bar.contains(element)) return null;
      return box.bottom > bar.getBoundingClientRect().top + 1 ? element.innerText : null;
    });
    if (covered !== null) hidden.push(covered);
  }
  expect(hidden).toEqual([]);
});

test('the day buttons of the calendar stay 44px wide on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const venueId = await asOwner(page);
  await page.goto(`/owner/calendar?venue=${venueId}&date=${daysFromToday(1)}`);
  for (const name of ['Ngày trước', 'Ngày sau']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
});
