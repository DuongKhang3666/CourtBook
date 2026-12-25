// What the browser is made to download. A second copy of Zod once came in through the shared
// package, with its error messages in every language, and nothing on screen told.
import { expect, test } from '@playwright/test';

test('the scripts carry one Zod, without the messages of other languages', async ({ page }) => {
  const scripts: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.text());
  });
  // A page with a form, so that the schemas are loaded
  await page.goto('/register', { waitUntil: 'networkidle' });

  const code = (await Promise.all(scripts)).join('\n');
  expect(code).toContain('Mật khẩu');
  // "invalid input" in Japanese, German and Russian, from Zod's language files
  for (const foreign of ['無効な', 'Ungültig', 'Неверн']) expect(code).not.toContain(foreign);
});

test('the site has an icon, so the browser does not ask for one that is missing', async ({
  page,
}) => {
  await page.goto('/login');
  const href = await page.locator('link[rel="icon"]').first().getAttribute('href');
  expect((await page.request.get(href!)).status()).toBe(200);
});
