// Owners and the admin against the real API. Every test makes its own owner and venue, so they can
// run side by side. The venues are in a district that no seeded venue uses.
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { apiError, daysFromToday, json } from './booking-mocks';
import { fillLogin, newAccount, PASSWORD, signUp } from './helpers';
import { WEB_URL } from './stack';

const newVenue = () => ({
  name: `Sân E2E ${randomUUID().slice(0, 8)}`,
  address: '12 Đường Thử Nghiệm',
  district: 'Quận 12',
  city: 'TP. Hồ Chí Minh',
  phone: '0900000000',
  openMinute: 6 * 60,
  closeMinute: 22 * 60,
});

async function adminPage(browser: Browser) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await fillLogin(page, 'demo.admin@example.test', 'courtbook-admin');
  await expect(page).toHaveURL('/admin/venues');
  return page;
}

/** An owner who is signed in and has one venue, made through the API. */
async function ownerWithVenue(browser: Browser) {
  const context = await browser.newContext();
  await signUp(context, newAccount(), 'OWNER');
  const venue = newVenue();
  const response = await context.request.post('/api/v1/owner/venues', {
    headers: { Origin: WEB_URL },
    data: venue,
  });
  expect(response.status()).toBe(201);
  const { id } = (await response.json()) as { id: string };
  return { page: await context.newPage(), id, name: venue.name };
}

/** No page may be wider than a small phone (spec 12.8). */
async function expectNoSideScroll(page: Page) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: size.height });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.setViewportSize(size);
}

const dialog = (page: Page) => page.getByRole('alertdialog');
const weekdays = (page: Page) => page.getByRole('group', { name: /^Ngày thường/ });
const weekend = (page: Page) => page.getByRole('group', { name: /^Cuối tuần/ });

test('an owner sets up a venue, the admin approves it and a customer sees its price', async ({
  browser,
  page: guest,
}) => {
  const owner = await (await browser.newContext()).newPage();
  const account = await signUp(owner.context(), newAccount(), 'OWNER');
  await owner.context().clearCookies();
  const venue = newVenue();

  await owner.goto('/login');
  await fillLogin(owner, account.email, PASSWORD);
  await expect(owner).toHaveURL('/owner/venues');
  await expect(owner.getByText('Bạn chưa có cơ sở nào.')).toBeVisible();

  await owner.getByRole('link', { name: 'Thêm cơ sở' }).click();
  await owner.getByLabel('Tên cơ sở').fill(venue.name);
  await owner.getByLabel('Địa chỉ').fill(venue.address);
  await owner.getByLabel('Quận/huyện').fill(venue.district);
  await owner.getByLabel('Tỉnh/thành phố').fill(venue.city);
  await owner.getByLabel('Số điện thoại').fill(venue.phone);
  await expectNoSideScroll(owner);
  await owner.getByRole('button', { name: 'Tạo cơ sở' }).click();

  await expect(owner).toHaveURL(/\/owner\/venues\/[^/]+\/courts$/);
  await expect(owner.getByRole('heading', { level: 1, name: venue.name })).toBeVisible();
  await expect(owner.getByRole('main')).toContainText('Chờ duyệt');
  await owner.getByLabel('Tên sân').fill('Sân 1');
  await owner.getByLabel('Môn').selectOption({ label: 'Pickleball' });
  // By keyboard: Enter in the form
  await owner.getByLabel('Tên sân').press('Enter');
  const court = owner.getByRole('article', { name: 'Sân 1' });
  await expect(court).toContainText('Chưa có giá, khách không đặt được.');
  await expectNoSideScroll(owner);

  await court.getByRole('link', { name: 'Bảng giá Sân 1' }).click();
  await expect(weekdays(owner)).toContainText('06:00–22:00Chưa có giá');
  await weekdays(owner).getByRole('button', { name: 'Thêm khung giá' }).click();
  await weekdays(owner).getByLabel('Giá mỗi giờ (đ)').fill('80.000');
  await expect(weekdays(owner)).toContainText('06:00–22:0080.000đ/giờ');

  // A second row over the same hours is shown at once
  await weekdays(owner).getByRole('button', { name: 'Thêm khung giá' }).click();
  await expect(weekdays(owner)).toContainText('Chồng giờ với một khung giá khác.');
  await weekdays(owner).getByRole('button', { name: 'Xóa khung 2' }).click();
  await expect(weekdays(owner)).not.toContainText('Chồng giờ');

  // Zero is refused at its input, which gets the focus
  await weekend(owner).getByRole('button', { name: 'Chép giá ngày thường' }).click();
  const weekendPrice = weekend(owner).getByLabel('Giá mỗi giờ (đ)');
  await weekendPrice.fill('0');
  await owner.getByRole('button', { name: 'Lưu bảng giá' }).click();
  await expect(weekend(owner)).toContainText('Giá phải lớn hơn 0.');
  await expect(weekendPrice).toBeFocused();
  await weekendPrice.fill('90000');
  await expectNoSideScroll(owner);
  await owner.getByRole('button', { name: 'Lưu bảng giá' }).click();
  await expect(owner.getByRole('status').filter({ hasText: 'Đã lưu bảng giá.' })).toBeVisible();
  await owner.reload();
  await expect(weekend(owner).getByLabel('Giá mỗi giờ (đ)')).toHaveValue('90000');

  // Not to be found before the approval
  const date = daysFromToday(1);
  const search = `/venues?${new URLSearchParams({ q: venue.name, date })}`;
  await guest.goto(search);
  await expect(guest.getByText('Không còn giờ trống khớp bộ lọc.')).toBeVisible();

  const admin = await adminPage(browser);
  await expectNoSideScroll(admin);
  await admin.getByRole('link', { name: venue.name }).click();
  await expect(admin.getByRole('heading', { level: 1, name: venue.name })).toBeFocused();
  await expect(admin.getByRole('main')).toContainText(account.email);
  await expect(admin.getByRole('main')).toContainText('Sân 1, Pickleball');
  await expectNoSideScroll(admin);
  await admin.getByRole('button', { name: 'Duyệt cơ sở' }).click();
  await expect(dialog(admin)).toContainText('chưa có chức năng gỡ');
  await dialog(admin).getByRole('button', { name: 'Duyệt cơ sở' }).click();
  await expect(admin.getByRole('status')).toContainText(`Đã duyệt "${venue.name}".`);
  await expect(admin).toHaveURL('/admin/venues');
  await expect(admin.getByRole('link', { name: venue.name })).toHaveCount(0);

  // The customer sees the price that the owner typed
  const price = [0, 6].includes(new Date(date).getUTCDay()) ? '90.000đ' : '80.000đ';
  await guest.goto(search);
  const card = guest.getByRole('main').getByRole('article');
  await expect(card).toContainText(`Từ ${price}/giờ`);
  await card.getByRole('link', { name: venue.name, exact: true }).click();
  await guest.getByRole('button', { name: /^Sân 1, 18:00 đến/ }).click();
  const bar = guest.getByRole('region', { name: 'Đặt sân' });
  await expect(bar).toContainText('18:00–19:00');
  await expect(bar).toContainText(price);

  // Fewer opening hours and a court switched off are asked about first
  await owner.reload(); // a tab left open asks again only when the owner comes back to it
  await owner.getByRole('link', { name: 'Thông tin', exact: true }).click();
  await expect(owner.getByRole('link', { name: 'Xem trang khách thấy' })).toBeVisible();
  await owner.getByLabel('Giờ đóng cửa').selectOption({ label: '21:00' });
  await owner.getByRole('button', { name: 'Lưu thay đổi' }).click();
  await expect(dialog(owner)).toContainText('06:00–21:00');
  await expect(dialog(owner)).toContainText('Đơn đã đặt');
  await dialog(owner).getByRole('button', { name: 'Lưu giờ mới' }).click();
  await expect(owner.getByRole('status').filter({ hasText: 'Đã lưu thay đổi.' })).toBeVisible();
  // An approved venue stays approved
  await expect(owner.getByRole('main')).toContainText('Đang hoạt động');

  await owner.getByRole('link', { name: 'Sân', exact: true }).click();
  await court.getByRole('button', { name: 'Tắt sân Sân 1' }).click();
  await expect(dialog(owner)).toContainText('Đơn đã đặt vẫn được giữ');
  await dialog(owner).getByRole('button', { name: 'Tắt sân' }).click();
  await expect(court).toContainText('Đã tắt');
  await court.getByRole('button', { name: 'Bật lại Sân 1' }).click();
  await expect(court).toContainText('Đang mở');

  await court.getByRole('button', { name: 'Sửa Sân 1' }).click();
  await expect(court.getByLabel('Tên sân')).toBeFocused();
  await court.getByLabel('Tên sân').fill('Sân trung tâm');
  await court.getByRole('button', { name: 'Lưu sân' }).click();
  await expect(owner.getByRole('article', { name: 'Sân trung tâm' })).toBeVisible();

  await owner.context().close();
  await admin.context().close();
});

test('a rejected venue shows the reason and goes back to the admin when it is saved', async ({
  browser,
}) => {
  const owner = await ownerWithVenue(browser);
  const admin = await adminPage(browser);

  await admin.getByRole('link', { name: owner.name }).click();
  await admin.getByRole('button', { name: 'Từ chối', exact: true }).click();
  const reason = dialog(admin).getByLabel('Lý do từ chối');
  await expect(reason).toBeFocused();
  await dialog(admin).getByRole('button', { name: 'Từ chối cơ sở' }).click();
  await expect(dialog(admin)).toContainText('Vui lòng nhập lý do từ chối.');
  await reason.fill('Địa chỉ chưa đúng.');
  await dialog(admin).getByRole('button', { name: 'Từ chối cơ sở' }).click();
  await expect(admin.getByRole('status')).toContainText(`Đã từ chối "${owner.name}".`);

  await owner.page.goto('/owner/venues');
  const card = owner.page.getByRole('article').filter({ hasText: owner.name });
  await expect(card).toContainText('Bị từ chối');
  await expect(card).toContainText('Lý do từ chối: Địa chỉ chưa đúng.');
  await card.getByRole('link', { name: owner.name }).click();
  await expect(owner.page.getByRole('main')).toContainText('Lý do: Địa chỉ chưa đúng.');
  await expect(owner.page.getByRole('main')).toContainText('sẽ gửi cơ sở về trạng thái Chờ duyệt');
  await owner.page.getByLabel('Địa chỉ').fill('34 Đường Đã Sửa');
  await owner.page.getByRole('button', { name: 'Lưu và gửi duyệt lại' }).click();
  await expect(
    owner.page.getByRole('status').filter({ hasText: 'Đã gửi duyệt lại.' }),
  ).toBeVisible();
  await expect(owner.page.getByRole('main')).toContainText('Chờ duyệt');
  await expect(owner.page.getByRole('main')).not.toContainText('Địa chỉ chưa đúng.');

  await admin.reload();
  await expect(admin.getByRole('link', { name: owner.name })).toBeVisible();
  await owner.page.context().close();
  await admin.context().close();
});

test('the admin sees the description and prices of every court before deciding', async ({
  browser,
}) => {
  const owner = await ownerWithVenue(browser);
  const call = async (method: 'POST' | 'PATCH' | 'PUT', path: string, data: object) => {
    const response = await owner.page.context().request.fetch(`/api/v1/owner/${path}`, {
      method,
      data,
      headers: { Origin: WEB_URL },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await call('PATCH', `venues/${owner.id}`, { description: 'Ba sân trong nhà.\nCó chỗ để xe.' });
  const court = (name: string) =>
    call('POST', `venues/${owner.id}/courts`, { name, sport: 'BADMINTON' });
  const priced = await court('Sân có giá');
  await call('PUT', `courts/${priced.id}/price-rules`, {
    rules: [{ dayType: 'WEEKDAY', startMinute: 360, endMinute: 1020, pricePerHour: 70000 }],
  });
  await court('Sân chưa giá');
  const off = await court('Sân đã nghỉ');
  await call('PATCH', `courts/${off.id}`, { isActive: false });

  // Straight to the venue, not through a list
  const admin = await adminPage(browser);
  // The list of the page after logging in has arrived, so it is not counted below
  await expect(admin.getByRole('link', { name: owner.name })).toBeVisible();
  const lists: string[] = [];
  admin.on('request', (request) => {
    if (request.url().includes('/api/v1/admin/venues?')) lists.push(request.url());
  });
  await admin.goto(`/admin/venues?venue=${owner.id}`);
  await expect(admin.getByRole('heading', { level: 1, name: owner.name })).toBeVisible();
  await expect(admin.getByRole('main')).toContainText('Có chỗ để xe.');
  const card = (name: string) => admin.getByRole('article', { name, exact: true });
  await expect(card('Sân có giá')).toContainText('06:00–17:0070.000đ/giờ');
  await expect(card('Sân có giá')).toContainText('17:00–22:00Chưa có giá');
  await expect(card('Sân chưa giá')).toContainText('Chưa có giá, khách không đặt được sân này.');
  await expect(card('Sân đã nghỉ')).toContainText('(đã tắt)');
  await expect(card('Sân đã nghỉ')).not.toContainText('Chưa có giá');
  expect(lists).toEqual([]);
  await expectNoSideScroll(admin);

  // Still allowed, but said once more
  await admin.getByRole('button', { name: 'Duyệt cơ sở' }).click();
  await expect(dialog(admin)).toContainText('Chưa có giá: Sân chưa giá.');
  await dialog(admin).getByRole('button', { name: 'Duyệt cơ sở' }).click();
  // Besides this notice, the list that loads for the first time is a status too
  await expect(admin.getByText(`Đã duyệt "${owner.name}".`)).toBeVisible();

  await admin.goto(`/admin/venues?venue=${randomUUID()}`);
  await expect(admin.getByText('Không tìm thấy cơ sở này.')).toBeVisible();
  await owner.page.context().close();
  await admin.context().close();
});

test('a venue that somebody else decided on first says so', async ({ browser }) => {
  const owner = await ownerWithVenue(browser);
  const admin = await adminPage(browser);
  await admin.getByRole('link', { name: owner.name }).click();
  await admin.getByRole('button', { name: 'Duyệt cơ sở' }).click();

  // The same admin in another tab is quicker
  const path = `/api/v1/admin/venues/${new URL(admin.url()).searchParams.get('venue')}/approve`;
  const first = await admin.context().request.post(path, { headers: { Origin: WEB_URL } });
  expect(first.status()).toBe(200);

  await dialog(admin).getByRole('button', { name: 'Duyệt cơ sở' }).click();
  await expect(admin).toHaveURL('/admin/venues');
  await expect(admin.getByRole('status')).not.toContainText('Đã duyệt');
  await expect(admin.getByRole('status')).not.toBeEmpty();
  await owner.page.context().close();
  await admin.context().close();
});

test('what is half typed is not lost without a word, and two clicks create one venue', async ({
  page,
}) => {
  await signUp(page.context(), newAccount(), 'OWNER');
  await page.goto('/owner/venues');
  await page.getByRole('link', { name: 'Thêm cơ sở' }).click();
  const venue = newVenue();
  const name = page.getByLabel('Tên cơ sở');
  await name.fill(venue.name);

  // A link inside the app asks first
  await page.getByRole('main').getByRole('link', { name: 'Cơ sở của tôi' }).click();
  await expect(dialog(page)).toContainText('chưa được lưu');
  await dialog(page).getByRole('button', { name: 'Ở lại' }).click();
  await expect(page).toHaveURL('/owner/venues/new');
  await expect(name).toHaveValue(venue.name);

  // "Back" cannot be asked about: the text is there again on return
  await page.goBack();
  await expect(page).toHaveURL('/owner/venues');
  await page.getByRole('link', { name: 'Thêm cơ sở' }).click();
  await expect(name).toHaveValue(venue.name);

  await page.getByLabel('Địa chỉ').fill(venue.address);
  await page.getByLabel('Quận/huyện').fill(venue.district);
  await page.getByLabel('Tỉnh/thành phố').fill(venue.city);
  await page.getByLabel('Số điện thoại').fill(venue.phone);
  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/owner/venues')) {
      posts.push(request.url());
    }
  });
  await page.getByRole('button', { name: 'Tạo cơ sở' }).dblclick();
  await expect(page).toHaveURL(/\/courts$/);
  expect(posts).toHaveLength(1);

  // What was created is not offered again
  await page.getByRole('link', { name: 'Cơ sở của tôi' }).first().click();
  await page.getByRole('link', { name: 'Thêm cơ sở' }).click();
  await expect(name).toHaveValue('');
});

test('an error of the API shows at its input, an outage above the button', async ({ browser }) => {
  const owner = await ownerWithVenue(browser);
  await owner.page.goto(`/owner/venues/${owner.id}`);
  const phone = owner.page.getByLabel('Số điện thoại');
  const save = owner.page.getByRole('button', { name: 'Lưu thay đổi' });
  let outage = false;
  await owner.page.route(`**/api/v1/owner/venues/${owner.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    if (outage) return apiError(route, 503, 'INTERNAL_ERROR', 'Hệ thống đang bận.');
    return json(route, 400, {
      code: 'VALIDATION_ERROR',
      message: 'Dữ liệu không hợp lệ.',
      details: { fields: [{ path: 'phone', message: 'Số này đã bị chặn.' }] },
      requestId: 'e2e',
    });
  });

  await phone.fill('0911111111');
  await save.click();
  await expect(phone).toHaveAccessibleDescription(/Số này đã bị chặn\./);
  await expect(phone).toBeFocused();
  outage = true;
  await save.click();
  await expect(owner.page.getByRole('main').getByRole('alert')).toContainText('Hệ thống đang bận.');
  await expect(phone).toHaveValue('0911111111');
  await owner.page.context().close();
});

test('customers and guests cannot open the pages of owners and the admin', async ({
  page,
  browser,
}) => {
  const owner = await ownerWithVenue(browser);
  await page.goto(`/owner/venues/${owner.id}`);
  await expect(page).toHaveURL(`/login?next=${encodeURIComponent(`/owner/venues/${owner.id}`)}`);

  await signUp(page.context());
  const paths = ['/owner/venues', `/owner/venues/${owner.id}`, '/owner/reports', '/admin/venues'];
  for (const path of paths) {
    await page.goto(path);
    await expect(
      page.getByRole('heading', { name: 'Bạn không có quyền xem trang này' }),
    ).toBeVisible();
  }
  await expect(page.getByRole('link', { name: /Cơ sở của tôi|Duyệt cơ sở/ })).toHaveCount(0);
  // The pages are only courtesy: the API refuses by itself
  expect((await page.request.get('/api/v1/owner/venues')).status()).toBe(403);
  expect((await page.request.get('/api/v1/admin/venues')).status()).toBe(403);

  // Another owner does not learn that the venue exists
  const other = await (await browser.newContext()).newPage();
  await signUp(other.context(), newAccount(), 'OWNER');
  await other.goto(`/owner/venues/${owner.id}`);
  await expect(other.getByRole('heading', { name: 'Không tìm thấy cơ sở' })).toBeVisible();
  await other.context().close();
  await owner.page.context().close();
});
