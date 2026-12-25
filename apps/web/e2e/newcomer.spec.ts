// Where a first-time visitor on a phone got stuck: each step must say what is left to do, without
// scrolling for it.
import { expect, type Page } from '@playwright/test';
import { daysFromToday } from './booking-mocks';
import { signUp } from './helpers';
import { bar, cell, holdButton, test, type LiveCourt } from './live-booking';
import { SLOW_WEB_URL } from './stack';

// What Safari leaves of the screen of a common iPhone
test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });

const date = daysFromToday(3);
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const toPay = /Trả cọc [\d.]+đ trước \d\d:\d\d để giữ sân/;

async function holdSix(page: Page, court: LiveCourt) {
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await holdButton(page).click();
  await expect(heading(page)).toHaveText('Đã giữ chỗ');
  return page.url();
}

test('a date chosen while the sleeping API wakes up is kept', async ({ page }) => {
  await page.goto(SLOW_WEB_URL);
  // Exact: late at night the list below is named "... ngày mai", which also has the word
  const day = main(page).getByLabel('Ngày', { exact: true });
  await day.selectOption(date);
  await main(page).getByLabel('Môn').selectOption('PICKLEBALL');
  await expect(main(page).getByRole('heading', { name: /^Còn giờ trống/ })).toBeVisible({
    timeout: 45_000,
  });
  // Only now is the day of the list known to the form: it must not take the choice back
  await page.waitForTimeout(1500);
  await expect(day).toHaveValue(date);
  await expect(main(page).getByLabel('Môn')).toHaveValue('PICKLEBALL');
});

test('a held court says what is left to do and can be given up on the spot', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  const checkout = await holdSix(page, court);
  const pay = page.getByRole('button', { name: /^Thanh toán cọc/ });
  await expect(main(page)).toContainText(toPay);
  await expect(main(page).getByText(toPay)).toBeInViewport();
  await expect(pay).toBeInViewport();

  // The way back keeps the day and the court of the booking
  await expect(main(page).getByRole('link', { name: 'Về trang cơ sở' })).toHaveAttribute(
    'href',
    court.path(date),
  );

  // The page of the booking says the same
  await page.goto(checkout.replace('/checkout/', '/me/bookings/'));
  await expect(main(page).getByText(toPay)).toBeInViewport();
  await expect(main(page).getByRole('link', { name: /^Thanh toán cọc/ })).toBeInViewport();

  await page.goto(checkout);
  await main(page).getByRole('button', { name: 'Hủy đơn' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Hủy đơn' }).click();
  await expect(main(page)).toContainText('Bạn đã hủy lúc');
  await expect(pay).toHaveCount(0);
});

test('the hour held by the visitor is told apart from those of others', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  const checkout = new URL(await holdSix(page, court)).pathname;

  await page.goto(court.path(date));
  const mine = cell(page, court, '18:00');
  await expect(mine).toHaveAccessibleName(/bạn đang giữ/);
  await mine.click({ force: true });
  await expect(bar(page)).toContainText('Bạn đang giữ giờ này');
  await expect(bar(page).getByRole('link', { name: 'Thanh toán tiếp' })).toHaveAttribute(
    'href',
    checkout,
  );

  // Back from the checkout page with the time still in the address
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await expect(bar(page).getByText(/Bạn đang giữ giờ này/)).toBeInViewport();
  await expect(bar(page)).not.toContainText('không còn trống');
});

test('the courts stay at hand while the hours are read, and keep the place', async ({
  page,
  court,
}) => {
  await page.goto(court.path(date));
  const tabs = page.getByRole('tablist', { name: 'Chọn sân' });
  const eight = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}, 20:00`) });
  await eight(court.name).evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(tabs).toBeInViewport();
  // What a cell costs is read where the courts are
  await expect(page.getByText('Giá trong ô là giá mỗi 30 phút.')).toBeInViewport();

  const before = (await eight(court.name).boundingBox())!.y;
  await tabs.getByRole('tab', { name: 'Sân 1' }).click();
  await expect(eight('Sân 1')).toBeVisible();
  await expect
    .poll(async () => Math.round((await eight('Sân 1').boundingBox())!.y - before))
    .toBe(0);

  // Going up with the arrows never puts the focus under the tabs
  await page.locator('[data-slot-cell][tabindex="0"]').focus();
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('ArrowUp');
    const room = await page.evaluate(() => {
      const list = document.querySelector('[role="tablist"]')!.getBoundingClientRect();
      return document.activeElement!.getBoundingClientRect().top - list.bottom;
    });
    expect(room, `after ${step + 1} steps up`).toBeGreaterThanOrEqual(-1);
  }
});

test('moving the focus into the tabs or the bar leaves the page where it is', async ({
  page,
  court,
}) => {
  await page.goto(court.path(date, '&start=09:00&end=10:00'));
  await expect(holdButton(page)).toBeVisible();
  const height = () => page.evaluate(() => window.scrollY);
  for (const control of [holdButton(page), page.locator('[role="tab"][aria-selected="true"]')]) {
    await page.evaluate(() => window.scrollTo(0, 600));
    const before = await height();
    await control.focus();
    // A browser scrolls in the next frames, when it does
    await page.waitForTimeout(300);
    expect(await height()).toBe(before);
  }
});

test('the first screen of a venue already shows hours with their price', async ({
  page,
  court,
}) => {
  await page.goto(court.path(date));
  await expect(cell(page, court, '06:00')).toBeInViewport();
});

test('logging in on the way, the chosen time is named and not yet held', async ({
  page,
  court,
}) => {
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await holdButton(page).click();
  const reminder = main(page).getByText(/18:00–19:00, .*Chỗ chưa được giữ/);
  await expect(heading(page)).toHaveText('Đăng nhập');
  await expect(reminder).toBeInViewport();
  await main(page).getByRole('link', { name: 'Đăng ký' }).click();
  await expect(heading(page)).toHaveText('Đăng ký');
  await expect(reminder).toBeInViewport();
});
