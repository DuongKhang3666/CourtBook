import { expect, type Locator, type Page } from '@playwright/test';
import { apiError, daysFromToday } from './booking-mocks';
import { endHolds } from './database';
import { accountButton, fillLogin, signUp, signUpAndForget } from './helpers';
import { bar, cell, choice, holdButton, secondsLeft, test, type LiveCourt } from './live-booking';

// Nothing is stood in for: the real pages, the real API and a real database. Situations that are
// hard to make for real (a lost answer, a broken server) are in booking.spec.ts.

const date = daysFromToday(3);

const myBookings = (page: Page) =>
  page.getByRole('navigation', { name: 'Chính' }).getByRole('link', { name: 'Đơn của tôi' });

/** Picks one hour and waits until the page also knows the deposit. */
async function pickHour(page: Page, court: LiveCourt, from: string, times: string) {
  await cell(page, court, from).click();
  await expect(bar(page)).toContainText(times);
  await expect(bar(page)).toContainText('Tổng tiền');
}

test('a guest picks a time, logs in, holds it and finds it in "my bookings"', async ({
  page,
  context,
  court,
}) => {
  const account = await signUpAndForget(context);
  await page.goto(court.path(date));

  // 16:30-18:00 is the example of section 4: 40.000 + 60.000 + 60.000, and 30% of that
  await cell(page, court, '16:30').click();
  await cell(page, court, '17:30').click();
  await expect(bar(page)).toContainText('16:30–18:00');
  await expect(bar(page)).toContainText('Tổng tiền160.000đ');
  await expect(bar(page)).toContainText('Cọc trả online48.000đ');
  await expect(bar(page)).toContainText('Trả tại sân112.000đ');
  const chosen = choice(page);
  expect(chosen).toEqual({ date, court: court.id, start: '16:30', end: '18:00' });

  await holdButton(page).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await fillLogin(page, account.email);
  await expect(accountButton(page, account)).toBeVisible();
  await expect(bar(page)).toContainText('16:30–18:00');
  expect(choice(page)).toEqual(chosen);

  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  await expect(page).toHaveURL(/\/checkout\/[0-9a-f-]{36}$/);
  const main = page.getByRole('main');
  await expect(main).toContainText(court.name);
  await expect(main).toContainText('16:30–18:00');
  await expect(main).toContainText('Tổng tiền160.000đ');
  await expect(main).toContainText('Tiền cọc trả online48.000đ');
  await expect(main).toContainText('Trả tại sân112.000đ');

  // The clock runs down, and a reload does not start it again
  const first = await secondsLeft(page);
  expect(first).toBeGreaterThan(9 * 60);
  expect(first).toBeLessThanOrEqual(10 * 60);
  await expect.poll(() => secondsLeft(page)).toBeLessThan(first - 1);
  const beforeReload = await secondsLeft(page);
  await page.reload();
  await expect(page.getByRole('timer')).toBeVisible();
  expect(await secondsLeft(page)).toBeLessThanOrEqual(beforeReload);

  await myBookings(page).click();
  const card = page.getByRole('article');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('16:30–18:00');
  await expect(card).toContainText('Chờ thanh toán');
  await expect(card).toContainText(court.name);
  await expect(card).toContainText('160.000đ');

  // Everyone else sees that the time is held, and not by whom
  await context.clearCookies();
  await page.goto(court.path(date));
  await expect(cell(page, court, '16:30')).toHaveAccessibleName(/đang có người giữ/);
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/còn trống/);
  await expect(page.locator('body')).not.toContainText(account.fullName);
});

test('two browsers want the same hour: the second is told, sees the grid change and books on', async ({
  browser,
  court,
}) => {
  const [first, second] = await Promise.all([browser.newPage(), browser.newPage()]);
  await signUp(first.context());
  await signUp(second.context());
  for (const page of [first, second]) {
    await page.goto(court.path(date));
    await pickHour(page, court, '18:00', '18:00–19:00');
  }

  await holdButton(first).click();
  await expect(first.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');

  // The second browser still shows the old grid
  await expect(cell(second, court, '18:00')).toHaveAccessibleName(/đang chọn/);
  await holdButton(second).click();
  await expect(bar(second).getByRole('alert')).toHaveText(
    'Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác.',
  );
  // Without a reload: the hour is gone from the grid and from the selection
  await expect(cell(second, court, '18:00')).toHaveAccessibleName(/đang có người giữ/);
  await expect(cell(second, court, '18:30')).toHaveAccessibleName(/đang có người giữ/);
  await expect(holdButton(second)).toBeHidden();
  expect(choice(second)).toEqual({ date, court: court.id });

  await pickHour(second, court, '19:00', '19:00–20:00');
  await expect(bar(second).getByRole('alert')).toBeHidden();
  await holdButton(second).click();
  await expect(second.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');

  await Promise.all([first.context().close(), second.context().close()]);
});

test('two browsers press the button at the same moment: exactly one gets the hour', async ({
  browser,
  court,
}) => {
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  for (const page of pages) {
    await signUp(page.context());
    await page.goto(court.path(date));
    // Each wants a different part of the evening, and both want 18:30-19:00
    const isFirst = page === pages[0];
    await pickHour(
      page,
      court,
      isFirst ? '18:00' : '18:30',
      isFirst ? '18:00–19:00' : '18:30–19:30',
    );
  }

  await Promise.all(pages.map((page) => holdButton(page).click()));

  const outcomes = await Promise.all(
    pages.map(async (page) => {
      const held = page.getByRole('heading', { level: 1, name: 'Đã giữ chỗ' });
      const taken = page.getByRole('alert').getByText('Khung giờ này vừa có người đặt.');
      await expect(held.or(taken)).toBeVisible();
      return (await held.isVisible()) ? 'held' : 'told that it is taken';
    }),
  );
  expect(outcomes.sort()).toEqual(['held', 'told that it is taken']);

  await Promise.all(pages.map((page) => page.context().close()));
});

test('a double click holds once, and the third hold is refused with a way out', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await page.goto(court.path(date, '&start=07:00&end=08:00'));
  await expect(bar(page)).toContainText('Tổng tiền80.000đ');
  await holdButton(page).dblclick();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  await myBookings(page).click();
  await expect(page.getByRole('article')).toHaveCount(1);

  await page.goto(court.path(date, '&start=09:00&end=10:00'));
  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');

  await page.goto(court.path(date, '&start=11:00&end=12:00'));
  await holdButton(page).click();
  await expect(bar(page).getByRole('alert')).toContainText(
    'Bạn đang giữ 2 chỗ. Thanh toán hoặc hủy một chỗ để đặt tiếp.',
  );
  // Nobody took the hour, so it stays selected
  await expect(bar(page)).toContainText('11:00–12:00');
  await bar(page).getByRole('link', { name: 'Xem Đơn của tôi' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
});

test('a hold that runs out frees the hour, although no job has run', async ({
  page,
  context,
  court,
}) => {
  const account = await signUp(context);
  await page.goto(court.path(date, '&start=20:00&end=21:00'));
  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');

  endHolds(account.email);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã hết thời gian giữ chỗ');
  await expect(page.getByRole('timer')).toBeHidden();

  await myBookings(page).click();
  await expect(page.getByText('Bạn chưa đặt sân nào cho thời gian tới.')).toBeVisible();
  await page.getByRole('link', { name: 'Đã hủy' }).click();
  const card = page.getByRole('article');
  await expect(card).toContainText('Hết hạn giữ chỗ');
  await card.click();
  await page.getByRole('link', { name: 'Chọn giờ khác' }).click();

  // The same customer can take the hour again
  await expect(cell(page, court, '20:00')).toHaveAccessibleName(/còn trống/);
  await pickHour(page, court, '20:00', '20:00–21:00');
  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
});

test('the link to a booking shows nothing to another customer', async ({
  page,
  browser,
  court,
}) => {
  await signUp(page.context());
  await page.goto(court.path(date, '&start=23:00&end=24:00'));
  await holdButton(page).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  // The last hour of the day ends at 24:00, not at 00:00
  await expect(page.getByRole('main')).toContainText('23:00–24:00');

  const stranger = await browser.newPage();
  await signUp(stranger.context());
  const id = page.url().split('/').at(-1)!;
  for (const path of [`/checkout/${id}`, `/me/bookings/${id}`]) {
    await stranger.goto(path);
    await expect(
      stranger.getByRole('heading', { name: 'Không tìm thấy đơn đặt sân' }),
    ).toBeVisible();
    await expect(stranger.getByRole('main')).not.toContainText(court.name);
  }
  await stranger.context().close();
});

test('the amounts follow when the owner changes the prices while the page is open', async ({
  page,
  court,
}) => {
  await page.clock.install();
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await expect(bar(page)).toContainText('Tổng tiền120.000đ');
  await expect(bar(page)).not.toContainText('Giá vừa thay đổi');
  await court.setPrices({ quiet: 80_000, peak: 300_000 });
  await page.clock.fastForward(61_000);
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/150\.000 đồng/);
  await expect(bar(page)).toContainText('Tổng tiền300.000đ');
  await expect(bar(page)).toContainText('Cọc trả online150.000đ');
  await expect(bar(page)).toContainText('Giá vừa thay đổi: từ 120.000đ thành 300.000đ.');
});

test('a price changed just before the hold is said on the checkout page', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await expect(bar(page)).toContainText('Tổng tiền120.000đ');
  await court.setPrices({ quiet: 80_000, peak: 300_000 });
  await holdButton(page).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  const changed = page.getByText('Giá đã đổi trước khi giữ chỗ: tổng tiền từ 120.000đ thành');
  await expect(changed).toContainText('thành 300.000đ.');
  expect(page.url()).not.toContain('120000');
  await page.reload();
  await expect(changed).toBeVisible();
});

test('a hold refused because the hour is gone leaves the focus in the grid', async ({
  browser,
  court,
}) => {
  const [first, second] = await Promise.all([browser.newPage(), browser.newPage()]);
  for (const page of [first, second]) {
    await signUp(page.context());
    await page.goto(court.path(date));
    await pickHour(page, court, '18:00', '18:00–19:00');
  }
  await holdButton(first).click();
  await expect(first.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');

  await holdButton(second).press('Enter');
  await expect(bar(second).getByRole('alert')).toBeVisible();
  await expect(cell(second, court, '18:00')).toHaveAccessibleName(/đang có người giữ/);
  await expect(second.locator('[data-slot-cell]:focus')).toHaveCount(1);

  await Promise.all([first.context().close(), second.context().close()]);
});

test('after "system busy" on a hold that did go through, pressing again gets that hold', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  // The booking is saved, but the answer is what a lost database connection gives
  await page.route(
    '**/api/v1/bookings',
    async (route) => {
      expect((await route.fetch()).status()).toBe(201);
      await apiError(route, 503, 'DATABASE_UNAVAILABLE', 'Hệ thống đang tạm gián đoạn.');
    },
    { times: 1 },
  );

  await holdButton(page).click();
  const alert = bar(page).getByRole('alert');
  await expect(alert).toContainText('Đợi vài giây rồi bấm Giữ chỗ lại');
  await expect(alert).not.toContainText('Không nhận được phản hồi');
  await holdButton(page).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
  await myBookings(page).click();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('presses that come faster than the page redraws all count', async ({ page, court }) => {
  await page.goto(court.path(date, '&start=18:00&end=19:00'));
  await expect(bar(page)).toContainText('Tổng tiền');

  // Two presses in the same task: nothing is drawn between them
  await bar(page)
    .getByRole('button', { name: 'Thêm 30 phút' })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
  await expect(bar(page)).toContainText('18:00–20:00');
  await bar(page)
    .getByRole('button', { name: 'Bớt 30 phút' })
    .evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
  await expect(bar(page)).toContainText('18:00–19:00');

  await bar(page).getByRole('button', { name: 'Bỏ chọn' }).click();
  const [first, second] = await Promise.all(
    ['08:00', '09:00'].map((time) => cell(page, court, time).elementHandle()),
  );
  await page.evaluate(
    ([one, two]) => {
      (one as HTMLElement).click();
      (two as HTMLElement).click();
    },
    [first!, second!],
  );
  await expect(bar(page)).toContainText('08:00–09:30');
});

test.describe('with the keyboard only, on a screen 360px wide', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('a customer picks, shortens, lengthens and holds a time', async ({
    page,
    context,
    court,
  }) => {
    const account = await signUp(context);
    await page.goto(court.path(date));
    await expect(cell(page, court, '06:00')).toBeVisible();
    await expect(accountButton(page, account)).toBeAttached();

    const press = async (...keys: string[]) => {
      for (const key of keys) await page.keyboard.press(key);
    };
    /** Presses Tab until this element has the focus, like someone without a mouse. */
    const tabTo = async (target: Locator) => {
      for (let presses = 0; presses < 40; presses++) {
        if (await target.evaluate((element) => element === document.activeElement)) return;
        await press('Tab');
      }
      throw new Error(`Tab never reaches ${target}`);
    };
    /** The focused cell must be on the screen and not behind the bar at the bottom. */
    const expectFocusInSight = async (target: Locator) => {
      await expect(target).toBeFocused();
      const [focused, booking] = await Promise.all([
        target.boundingBox(),
        bar(page).boundingBox({ timeout: 1000 }),
      ]);
      expect(focused!.y).toBeGreaterThanOrEqual(0);
      expect(focused!.y + focused!.height).toBeLessThanOrEqual(booking!.y);
    };
    const expectNoSidewaysScroll = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBe(0);
    await expectNoSidewaysScroll();

    // One Tab stop for the whole grid. An hour per row: down is an hour later, right 30 minutes.
    await tabTo(cell(page, court, '06:00'));
    await press('ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter');
    await expect(bar(page)).toContainText('08:30–09:30');
    await expectFocusInSight(cell(page, court, '08:30'));
    await expectNoSidewaysScroll();

    // Longer in the grid, then shorter by taking the first half hour off
    await press('ArrowDown', 'ArrowDown', 'Space');
    await expect(bar(page)).toContainText('08:30–11:00');
    await expectFocusInSight(cell(page, court, '10:30'));
    await press('ArrowUp', 'ArrowUp', 'Enter');
    await expect(bar(page)).toContainText('09:00–11:00');

    // The buttons of the bar do the same
    await tabTo(bar(page).getByRole('button', { name: 'Bớt 30 phút' }));
    await press('Enter');
    await expect(bar(page)).toContainText('09:00–10:30');
    await press('Enter');
    await expect(bar(page)).toContainText('09:00–10:00');
    // One hour is the minimum. The focus must not get lost on the button that no longer works.
    await press('Enter');
    await expect(bar(page)).toContainText('09:00–10:00');
    await expect(bar(page).getByRole('button', { name: 'Bớt 30 phút' })).toBeFocused();
    await tabTo(bar(page).getByRole('button', { name: 'Thêm 30 phút' }));
    await press('Space');
    await expect(bar(page)).toContainText('09:00–10:30');
    await expect(page.locator('[aria-live="polite"].sr-only')).toContainText(
      `Đã chọn ${court.name}, 09:00 đến 10:30, 1,5 giờ`,
    );
    await expect(bar(page)).toContainText('Tổng tiền120.000đ');

    await tabTo(holdButton(page));
    await press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Đã giữ chỗ');
    await expect(page.getByRole('main')).toContainText('09:00–10:30');
    await expectNoSidewaysScroll();

    await tabTo(page.getByRole('main').getByRole('link', { name: 'Đơn của tôi' }));
    await press('Enter');
    await expect(page.getByRole('article')).toContainText('09:00–10:30');
    await expectNoSidewaysScroll();
  });
});
