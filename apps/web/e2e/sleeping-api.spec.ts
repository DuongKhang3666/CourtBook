// The free API server sleeps when nobody visits and takes about a minute to wake. Simulated: pages
// of the slow web server wait 10 seconds for it, and the proxy in front answers without JSON.
import { expect, test, type Page, type Route } from '@playwright/test';
import { signUp, fillLogin, signUpAndForget, accountButton } from './helpers';
import { daysFromToday } from './booking-mocks';
import { SLOW_WEB_URL } from './stack';

const notice = (page: Page) => page.getByText('Máy chủ miễn phí đang khởi động');

for (const [path, arrived] of [
  ['/', /Còn giờ trống (hôm nay|ngày mai)/],
  // Other tests add venues of their own, so the number of them is not fixed
  ['/venues', /^\d+ cơ sở/],
  ['/venues/cau-long-may-tre', /Cầu lông Mây Tre/],
] as const) {
  test(`${path} shows its frame at once and says why the API is slow`, async ({ page }) => {
    await page.goto(SLOW_WEB_URL + path, { waitUntil: 'commit' });
    await expect(page.getByRole('link', { name: 'CourtBook' })).toBeVisible();
    await expect(notice(page)).toBeHidden(); // not at once
    await expect(notice(page)).toBeVisible({ timeout: 7000 });
    await expect(page.getByRole('heading', { name: arrived }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(notice(page)).toBeHidden();
  });
}

test('a venue that does not exist is still not found after the wait', async ({ page }) => {
  await page.goto(`${SLOW_WEB_URL}/venues/khong-co-co-so-nay`);
  await expect(page.getByRole('heading', { name: 'Không tìm thấy cơ sở' })).toBeVisible();
  await expect(page.locator('head meta[name="robots"]').first()).toHaveAttribute(
    'content',
    /noindex/,
  );
});

test('a fast API never shows the notice', async ({ page }) => {
  await page.goto('/venues/cau-long-may-tre');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cầu lông Mây Tre');
  await page.waitForTimeout(4500); // past the delay of the notice
  await expect(notice(page)).toBeHidden();
});

// What the rewrite answers when the API cannot: an error page of the proxy, not JSON
const proxyError = (route: Route, status: number) =>
  route.fulfill({ status, contentType: 'text/html', body: '<html>Bad gateway</html>' });
const UNDERSTANDABLE = 'Máy chủ đang khởi động hoặc gặp sự cố. Đợi vài giây rồi thử lại.';
const alert = (page: Page) => page.getByRole('main').getByRole('alert').filter({ hasText: /\S/ });

test('login says what happened on a 504 and works on the next try', async ({ page, context }) => {
  const account = await signUpAndForget(context);
  await page.route('**/api/v1/auth/login', (route) => proxyError(route, 504), { times: 1 });
  await page.goto('/login');
  await fillLogin(page, account.email);
  await expect(alert(page)).toContainText(UNDERSTANDABLE);
  // The form keeps what was typed, and its button is the retry
  await page.getByRole('main').getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(accountButton(page, account)).toBeVisible();
});

test('the grid says what happened on a 502 and loads on retry', async ({ page }) => {
  let asleep = true;
  await page.route('**/api/v1/venues/*/availability*', (route) =>
    asleep ? proxyError(route, 502) : route.fallback(),
  );
  await page.goto(`/venues/cau-long-may-tre?date=${daysFromToday(1)}`);
  await expect(alert(page)).toContainText(UNDERSTANDABLE);
  asleep = false;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
});

test('"my bookings" says what happened on a 500 and loads on retry', async ({ page, context }) => {
  await signUp(context);
  let asleep = true;
  // What `next` itself answers when it cannot reach the API
  await page.route('**/api/v1/me/bookings?*', (route) =>
    asleep
      ? route.fulfill({ status: 500, contentType: 'text/plain', body: 'Internal Server Error' })
      : route.fallback(),
  );
  await page.goto('/me/bookings');
  await expect(alert(page)).toContainText(UNDERSTANDABLE);
  asleep = false;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByText('Bạn chưa đặt sân nào cho thời gian tới.')).toBeVisible();
});
