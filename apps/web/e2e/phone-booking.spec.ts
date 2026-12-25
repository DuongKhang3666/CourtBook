// The whole way of a customer on a phone, by touch, against the real API and database. The rules
// of each step have their own tests. These are about one step leading to the next, also when
// something comes in between.
import { expect, type Locator, type Page } from '@playwright/test';
import { daysFromToday } from './booking-mocks';
import { endHolds } from './database';
import { newAccount, PASSWORD, signUp } from './helpers';
import { bar, cell, choice, holdButton, test, type LiveCourt } from './live-booking';
import { WEB_URL } from './stack';
import { callIpn, leaveForVnpay, paidAnswer } from './vnpay';

// What Safari leaves of the screen of a common iPhone. Laid out like on a phone (isMobile)
test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true });

const date = daysFromToday(3);
const main = (page: Page) => page.getByRole('main');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const payButton = (page: Page) => page.getByRole('button', { name: /^Thanh toán cọc/ });
const myBookings = (page: Page) =>
  page.getByRole('navigation', { name: 'Chính' }).getByRole('link', { name: 'Đơn của tôi' });

/** Taps a control that is large enough for a finger (section 12.8 of the spec). */
async function tap(control: Locator) {
  const { width, height } = (await control.boundingBox())!;
  expect(Math.min(width, height), `${control}: ${width} x ${height}`).toBeGreaterThanOrEqual(44);
  await control.tap();
}

async function expectNoSidewaysScroll(page: Page) {
  // Not innerWidth: a phone zooms out on a page that is too wide, and that number grows with it
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, `width of ${page.url()}`).toBe(page.viewportSize()!.width);
}

async function pickHour(page: Page, court: LiveCourt, time: string, times: string) {
  await tap(cell(page, court, time));
  await expect(bar(page)).toContainText(times);
  await expect(bar(page)).toContainText('Tổng tiền');
}

async function hold(page: Page) {
  await tap(holdButton(page));
  await expect(heading(page)).toHaveText('Đã giữ chỗ');
}

/** From the login page to a new account, as somebody who has none. */
async function signUpByHand(page: Page) {
  const { email, fullName } = newAccount();
  await tap(main(page).getByRole('link', { name: 'Đăng ký' }));
  await expect(heading(page)).toHaveText('Đăng ký');
  await page.getByLabel('Họ và tên').fill(fullName);
  await page.getByLabel('Số điện thoại').fill('0900 000 000');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(PASSWORD);
  await tap(main(page).getByRole('button', { name: 'Đăng ký' }));
  return email;
}

test('a newcomer finds a court, signs up on the way, pays, looks it up and cancels', async ({
  page,
  court,
}) => {
  await page.goto('/');
  await main(page).getByLabel('Môn').selectOption('Pickleball');
  await main(page).getByLabel('Ngày', { exact: true }).selectOption(date);
  await tap(main(page).getByRole('button', { name: 'Tìm sân' }));
  await expect(heading(page)).toHaveText('Sân pickleball');
  await expectNoSidewaysScroll(page);
  await main(page).getByRole('link', { name: 'Pickleball Sao Khuê', exact: true }).tap();

  // The day of the search is still chosen
  await expect(heading(page)).toHaveText('Pickleball Sao Khuê');
  expect(choice(page).date).toBe(date);
  await tap(page.getByRole('tab', { name: court.name }));
  await pickHour(page, court, '18:00', '18:00–19:00');
  await pickHour(page, court, '19:00', '18:00–19:30');
  await expect(bar(page)).toContainText('Tổng tiền180.000đ');
  await expect(bar(page)).toContainText('Cọc trả online54.000đ');
  await expect(bar(page)).toContainText('Trả tại sân126.000đ');
  await expectNoSidewaysScroll(page);
  const chosen = choice(page);
  expect(chosen).toEqual({ date, court: court.id, start: '18:00', end: '19:30' });

  await tap(holdButton(page));
  await expect(heading(page)).toHaveText('Đăng nhập');
  await signUpByHand(page);
  // Back with the same time, and in sight: nothing has to be looked for again
  await expect(bar(page)).toContainText('18:00–19:30');
  await expect(holdButton(page)).toBeInViewport();
  await expect(cell(page, court, '18:00')).toBeInViewport();
  expect(choice(page)).toEqual(chosen);

  await hold(page);
  await expect(page.getByRole('timer')).toBeInViewport();
  await expect(main(page)).toContainText('không trừ tiền thật');
  await expectNoSidewaysScroll(page);
  const paid = paidAnswer(
    await leaveForVnpay(page, () => tap(payButton(page).and(page.getByText('54.000đ')))),
  );
  await callIpn(paid);
  await page.goto(`${WEB_URL}/payment/result?${paid}`);
  await expect(heading(page)).toHaveText('Đã đặt sân');
  await expect(main(page)).toContainText('Còn trả tại sân 126.000đ.');
  await expectNoSidewaysScroll(page);
  const [code] = (await main(page).innerText()).match(/CB[2-9A-HJ-NP-Z]{6}/)!;

  // Later: found again from the header, not by the link of the result page
  await page.goto('/');
  await tap(myBookings(page));
  const card = page.getByRole('article');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Đã trả cọc 54.000đ.');
  await expect(card).toContainText('Còn trả tại sân 126.000đ.');
  await expectNoSidewaysScroll(page);
  await card.tap();
  await expect(heading(page)).toHaveText(`Đơn ${code}`);
  await expect(main(page)).toContainText('Nếu hủy lúc này, bạn được hoàn 54.000đ');
  await expectNoSidewaysScroll(page);

  await tap(main(page).getByRole('button', { name: 'Hủy đơn' }));
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: /^Hủy đơn/ });
  await expect(confirm).toHaveText('Hủy đơn, nhận lại 54.000đ');
  await expect(confirm).toBeInViewport();
  await tap(confirm);
  const done = page.getByText('Đã hủy đơn. Bạn được hoàn 54.000đ.');
  await expect(done.last()).toBeInViewport();
  await expect(main(page)).toContainText('Chờ hoàn 54.000đ.');

  // The hour is for sale again
  await page.goto(court.path(date));
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/còn trống/);
});

test('after changing the mind a hold is given up and another hour is booked', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await page.goto(court.path(date));
  await pickHour(page, court, '18:00', '18:00–19:00');
  await hold(page);

  await tap(main(page).getByRole('link', { name: 'Đơn của tôi' }));
  await page.getByRole('article').tap();
  await tap(main(page).getByRole('button', { name: 'Hủy đơn' }));
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Đơn này chưa trả cọc nên không có tiền nào cần hoàn.');
  // First thoughts were better after all, and then they were not
  await tap(dialog.getByRole('button', { name: 'Giữ đơn' }));
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('timer')).toBeVisible();
  await tap(main(page).getByRole('button', { name: 'Hủy đơn' }));
  await tap(dialog.getByRole('button', { name: 'Hủy đơn' }));
  await expect(main(page)).toContainText('Bạn đã hủy lúc');
  await expect(page.getByRole('timer')).toBeHidden();

  // The hour is free at once
  await page.goto(court.path(date));
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/còn trống/);
  await pickHour(page, court, '20:00', '20:00–21:00');
  await hold(page);
  await tap(myBookings(page));
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('20:00–21:00');
  await tap(main(page).getByRole('link', { name: 'Đã hủy' }));
  await expect(page.getByRole('article')).toContainText('18:00–19:00');
});

test('an hour that somebody takes during the sign-up is dropped, and another one can be held', async ({
  page,
  court,
  browser,
}) => {
  await page.goto(court.path(date));
  await pickHour(page, court, '18:00', '18:00–19:00');
  await tap(holdButton(page));
  await expect(heading(page)).toHaveText('Đăng nhập');

  const other = await browser.newPage();
  await signUp(other.context());
  await other.goto(`${WEB_URL}${court.path(date, '&start=18:30&end=19:30')}`);
  await holdButton(other).click();
  await expect(heading(other)).toHaveText('Đã giữ chỗ');
  await other.context().close();

  await signUpByHand(page);
  await expect(bar(page)).toContainText(
    `Giờ 18:00–19:00 ở ${court.name} không còn trống nên đã bỏ chọn.`,
  );
  // Said where it is seen, not only somewhere on the page
  await expect(bar(page).getByText(/không còn trống nên đã bỏ chọn/)).toBeInViewport();
  await expect(holdButton(page)).toBeHidden();
  expect(choice(page)).toEqual({ date, court: court.id });
  await expect(cell(page, court, '18:30')).toHaveAccessibleName(/đang có người giữ/);

  await pickHour(page, court, '20:00', '20:00–21:00');
  await hold(page);
  await expect(main(page)).toContainText('20:00–21:00');
});

test('a phone taken out of the pocket after 10 minutes says that the hold is over', async ({
  page,
  context,
  court,
}) => {
  await page.clock.install();
  const { email } = await signUp(context);
  await page.goto(court.path(date));
  await pickHour(page, court, '18:00', '18:00–19:00');
  await hold(page);
  await expect(payButton(page)).toBeEnabled();

  // Nothing ran while the phone was locked. Then the page wakes up, without a reload
  endHolds(email);
  await page.clock.fastForward('10:01');
  await expect(heading(page)).toHaveText('Đã hết thời gian giữ chỗ');
  await expect(payButton(page)).toBeHidden();

  // The way back leads to the same day and court, where the hour is free again
  const again = main(page).getByRole('link', { name: 'Chọn giờ khác' });
  await expect(again).toBeInViewport();
  await tap(again);
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/còn trống/);
  expect(choice(page)).toEqual({ date, court: court.id });
});

test('paying takes longer than the hold: the booking still stands when nobody took the hour', async ({
  page,
  context,
  court,
}) => {
  const { email } = await signUp(context);
  await page.goto(court.path(date));
  await pickHour(page, court, '18:00', '18:00–19:00');
  await hold(page);
  const paid = paidAnswer(await leaveForVnpay(page, () => tap(payButton(page))));

  endHolds(email);
  await page.goto(`${WEB_URL}/payment/result?${paid}`);
  // Not "the hold is over, choose another time": the money is on its way
  await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  await callIpn(paid);
  await expect(heading(page)).toHaveText('Đã đặt sân');
  await expect(main(page)).toContainText('Còn trả tại sân 84.000đ.');

  await context.clearCookies();
  await page.goto(court.path(date));
  await expect(cell(page, court, '18:00')).toHaveAccessibleName(/đã đặt/);
});

test('the network goes and comes back at every step, and there is one booking, paid once', async ({
  page,
  context,
  court,
}) => {
  await signUp(context);
  await page.goto(court.path(date));
  await pickHour(page, court, '18:00', '18:00–19:00');

  await context.setOffline(true);
  await tap(holdButton(page));
  await expect(bar(page).getByRole('alert')).toBeInViewport();
  await expect(bar(page)).toContainText('18:00–19:00');
  await context.setOffline(false);
  await hold(page);

  await context.setOffline(true);
  await tap(payButton(page));
  const offline = 'Không kết nối được. Kiểm tra mạng rồi thử lại.';
  await expect(main(page).getByRole('alert')).toHaveText(offline);
  await context.setOffline(false);
  const paid = paidAnswer(await leaveForVnpay(page, () => tap(payButton(page))));

  await page.goto(`${WEB_URL}/payment/result?${paid}`);
  await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  await context.setOffline(true);
  await expect(main(page)).toContainText(offline);
  await callIpn(paid); // from VNPay to the API: the phone has no part in it
  await expect(heading(page)).toHaveText('Đang xác nhận thanh toán');
  await context.setOffline(false);
  // Without a tap or a reload
  await expect(heading(page)).toHaveText('Đã đặt sân');

  await tap(myBookings(page));
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('Đã trả cọc 36.000đ.');
});
