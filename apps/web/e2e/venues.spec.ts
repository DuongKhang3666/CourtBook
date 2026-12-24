import { expect, test, type Page } from '@playwright/test';
import type { VenueListResponse } from '@courtbook/shared';

// Uses the demo venues that global-setup.ts seeds. No test changes them, so the tests can run side
// by side. The searches ask for tomorrow: late in the evening nothing is left today.

const cards = (page: Page) => page.getByRole('main').getByRole('article');
const dateField = (page: Page) => page.getByLabel('Ngày', { exact: true });

/** Picks "Mai 25/12" in the date field and returns its value, 2026-12-25. */
async function pickTomorrow(page: Page) {
  const option = dateField(page).getByRole('option', { name: /^Mai / });
  const date = (await option.getAttribute('value'))!;
  await dateField(page).selectOption(date);
  return date;
}

async function search(page: Page) {
  await page.getByRole('button', { name: 'Tìm sân' }).click();
  await page.waitForURL(/\/venues\?/);
}

test('from the home page to a free hour of a court', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Khu vực').selectOption('Quận 7');
  await page.getByLabel('Môn').selectOption({ label: 'Cầu lông' });
  const date = await pickTomorrow(page);
  await search(page);

  await expect(cards(page)).toHaveCount(1);
  const card = cards(page).filter({ hasText: 'Cầu lông Mây Tre' });
  // Weekends cost more. `new Date` reads a plain date as UTC midnight, so the time zone of this
  // machine has no effect
  const isWeekend = [0, 6].includes(new Date(date).getUTCDay());
  await expect(card).toContainText(`Từ ${isWeekend ? '110.000' : '80.000'}đ/giờ`);

  // The times on the card are those of the API
  const response = await page.request.get(`/api/v1/venues?q=may+tre&date=${date}`);
  const venue = ((await response.json()) as VenueListResponse).items[0]!;
  const clock = (minute: number) => new Date(minute * 60_000).toISOString().slice(11, 16); // HH:mm
  const times = venue.nextSlots.map(({ startMinute }) => clock(startMinute));
  expect(times).toHaveLength(3);
  const slots = card.getByRole('listitem').getByRole('link');
  await expect(slots).toHaveText(times);

  await slots.last().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cầu lông Mây Tre' })).toBeVisible();
  // The card only knows the start. Once the grid is there, the page picks the shortest booking from
  // that time and writes its end into the URL, so wait for the URL that stays.
  const { courtId, startMinute } = venue.nextSlots[2]!;
  const end = clock(startMinute + 60);
  await expect
    .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
    .toEqual({ date, court: courtId, start: times[2], end });
  expect(new URL(page.url()).pathname).toBe('/venues/cau-long-may-tre');
  await expect(page.getByRole('region', { name: 'Đặt sân' })).toContainText(`${times[2]}–${end}`);
});

test('the free times of a two-sport venue say which sport they are', async ({ page }) => {
  await page.goto('/venues');
  const date = await pickTomorrow(page);
  await page.goto(`/venues?q=ben+gio&date=${date}`);

  const response = await page.request.get(`/api/v1/venues?q=ben+gio&date=${date}`);
  const venue = ((await response.json()) as VenueListResponse).items[0]!;
  expect(venue.sports).toHaveLength(2);
  expect(venue.nextSlots.length).toBeGreaterThan(0);

  const slots = cards(page).first().getByRole('listitem').getByRole('link');
  await expect(slots).toHaveCount(venue.nextSlots.length);
  for (const [index, { sport }] of venue.nextSlots.entries()) {
    const label = sport === 'BADMINTON' ? 'Cầu lông' : 'Pickleball';
    await expect(slots.nth(index)).toContainText(label);
    await expect(slots.nth(index)).toHaveAccessibleName(new RegExp(`^\\d\\d:\\d\\d, ${label}, `));
  }
});

test('Back returns to the search, and its link shows the same list to someone else', async ({
  page,
  browser,
}) => {
  await page.goto('/venues');
  await page.getByLabel('Tên cơ sở').fill('hem nang'); // finds "Hẻm Nắng"
  await search(page);
  await expect(cards(page)).toHaveText([/Cầu lông Hẻm Nắng/]);
  const link = page.url();

  await cards(page).getByRole('link', { name: 'Cầu lông Hẻm Nắng' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cầu lông Hẻm Nắng' })).toBeVisible();
  await page.goBack();
  await expect(cards(page)).toHaveText([/Cầu lông Hẻm Nắng/]);
  await expect(page.getByLabel('Tên cơ sở')).toHaveValue('hem nang');

  const visitor = await browser.newPage();
  await visitor.goto(link);
  await expect(cards(visitor)).toHaveText([/Cầu lông Hẻm Nắng/]);
  await visitor.close();
});

test('a search without results can be cleared', async ({ page }) => {
  await page.goto('/venues?q=%25%25'); // "%" must not work as a wildcard
  await expect(page.getByText('Không có cơ sở nào khớp bộ lọc.')).toBeVisible();
  await page.getByRole('link', { name: 'Xóa bộ lọc' }).click();

  // The 4 approved venues of the 6 seeded ones. Other tests may have added venues of their own
  for (const name of ['Mây Tre', 'Sao Khuê', 'Bến Gió', 'Hẻm Nắng']) {
    await expect(cards(page).filter({ hasText: name })).toHaveCount(1);
  }
  await expect(cards(page).filter({ hasText: /Đồi Cát|Suối Mơ/ })).toHaveCount(0);
  await expect(page.getByLabel('Tên cơ sở')).toHaveValue('');
});

for (const [status, slug, name] of [
  ['pending', 'pickleball-doi-cat', 'Đồi Cát'],
  ['rejected', 'cau-long-suoi-mo', 'Suối Mơ'],
] as const) {
  test(`a ${status} venue is not found and its name does not leak`, async ({ page }) => {
    const response = await page.goto(`/venues/${slug}`);
    await expect(page.getByRole('heading', { name: 'Không tìm thấy cơ sở' })).toBeVisible();
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect(await response!.text()).not.toContain(name);
  });
}

test('the list does not load venue pages before the visitor picks one', async ({ page }) => {
  const prefetched: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/venues/')) prefetched.push(request.url());
  });
  await page.goto('/venues');
  await page.getByLabel('Tên cơ sở').fill('may tre');
  await pickTomorrow(page);
  await search(page);
  await expect(cards(page)).toHaveCount(1);
  await cards(page).getByRole('link').first().hover();
  // There is no event for "nothing more will be asked", so give a prefetch time to start
  await page.waitForTimeout(1000);
  expect(prefetched).toEqual([]);
});

test('typing while a search is still loading is not undone by its answer', async ({ page }) => {
  await page.goto('/venues');
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(
    (url) => url.pathname === '/venues' && url.searchParams.get('q') === 'may',
    async (route) => {
      await held;
      await route.continue();
    },
  );
  const name = page.getByLabel('Tên cơ sở');
  await name.fill('may');
  await name.press('Enter');
  await expect(page.getByRole('button', { name: 'Đang tìm…' })).toBeVisible();
  await name.pressSequentially(' tre');
  answer();

  await page.waitForURL(/q=may/);
  await expect(page.getByRole('button', { name: 'Tìm sân' })).toBeVisible();
  await expect(name).toHaveValue('may tre');

  // Going back still puts the field in step with the URL
  await page.goBack();
  await expect(name).toHaveValue('');
});

test('a link with an old date drops its time and says so', async ({ page }) => {
  const venue = await (await page.request.get('/api/v1/venues/cau-long-may-tre')).json();
  const court = venue.courts[0].id;
  await page.goto(`/venues/cau-long-may-tre?date=2020-01-01&court=${court}&start=18:00&end=19:00`);

  await expect(page.getByText('Ngày trong đường dẫn không còn đặt được')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('18:00–19:00');
});
