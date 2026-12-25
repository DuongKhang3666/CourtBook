// Follows the links of the app like a visitor who presses everything, once per role and on a small
// phone. Of pages that differ only in their id or values, one is enough.
import { expect, test, type Page } from '@playwright/test';
import { WEB_URL } from './stack';

test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });

// The seeded accounts: their pages have something to show
const ROLES = {
  guest: { start: ['/', '/login', '/register'], atLeast: 9 },
  customer: { start: ['/', '/me/bookings'], atLeast: 9, email: 'demo.khach1@example.test' },
  owner: { start: ['/owner/venues'], atLeast: 12, email: 'demo.chusan1@example.test' },
  admin: { start: ['/admin/venues'], atLeast: 10, email: 'demo.admin@example.test' },
};

/** "/me/bookings/:id?page", so that every kind of page is opened once. */
function kindOf({ pathname, searchParams }: URL) {
  const path = pathname
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')
    .replace(/^\/venues\/[^/]+$/, '/venues/:slug');
  return `${path}?${[...new Set(searchParams.keys())].sort().join('&')}`;
}

/** Everything the browser complains about, except that a guest is not signed in. */
function recordProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    if (/\/auth\/(me|refresh)$/.test(message.location().url)) return;
    problems.push(`${message.text()} (${message.location().url})`);
  });
  return problems;
}

for (const [role, { start, atLeast, ...account }] of Object.entries(ROLES)) {
  test(`every page a ${role} can reach has a title, a heading and no error`, async ({ page }) => {
    test.setTimeout(180_000);
    if ('email' in account) {
      const password = role === 'admin' ? 'courtbook-admin' : 'courtbook-demo';
      const login = await page.request.post('/api/v1/auth/login', {
        headers: { Origin: WEB_URL },
        data: { email: account.email, password },
      });
      expect(login.ok()).toBe(true);
    }
    const problems = recordProblems(page);
    const queue = start.map((path) => ({ url: new URL(path, WEB_URL), from: 'the start' }));
    const seen = new Set<string>();

    for (let next = queue.shift(); next; next = queue.shift()) {
      const { url, from } = next;
      const kind = kindOf(url);
      if (seen.has(kind)) continue;
      seen.add(kind);

      await test.step(`${url.pathname}${url.search}, linked from ${from}`, async () => {
        expect((await page.goto(url.href))?.status()).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await page.waitForLoadState('networkidle');
        // "CourtBook" alone is what a page without a title of its own gets
        expect(await page.title()).toMatch(/^.+ · CourtBook$|^CourtBook: .+/);
        // Not innerWidth: a phone zooms out on a page that is too wide, and that number grows
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(width, 'no sideways scrolling').toBe(page.viewportSize()!.width);
        // Words that only the code knows
        await expect(page.locator('body')).not.toContainText(
          /undefined|NaN|Invalid Date|\[object|PENDING_|REFUND_|CONFIRMED|NO_SHOW/,
        );
        expect(problems).toEqual([]);

        const links = await page
          .locator('a[href]')
          .evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href));
        for (const link of links.map((href) => new URL(href))) {
          if (link.origin === WEB_URL) queue.push({ url: link, from: url.pathname });
        }
      });
    }
    // The links were really followed
    expect(seen.size).toBeGreaterThanOrEqual(atLeast);
  });
}
