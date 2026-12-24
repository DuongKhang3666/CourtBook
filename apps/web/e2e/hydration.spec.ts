import { expect, test, type Page } from '@playwright/test';
import { accountButton, loginLink, signUp } from './helpers';

// The header is inside a Suspense boundary that React hydrates after the rest of the page. If the
// answer about the session is already there by then, the first render in the browser differs from
// the server HTML. A real server only sometimes answers that fast, so the answer is stubbed to
// arrive at once.
// '/me/bookings' is behind RequireAuth: a guest ends up on the login page from there
const PAGES = [
  '/',
  '/venues',
  '/venues/khong-co-co-so-nay',
  '/venues/cau-long-may-tre',
  '/me/bookings',
];

type Probe = Window & {
  atAnswer?: { headerHydrated: boolean; slotHydrated: boolean };
  sawLoginLink?: boolean;
};

async function answerSessionAtOnce(page: Page, status: number, body: unknown) {
  await page.addInitScript(
    ([status, body]) => {
      const probe = window as Probe;
      // React puts a property with this prefix on an element once it has hydrated it
      const isHydrated = (element: Element | null) =>
        !!element && Object.keys(element).some((key) => key.startsWith('__reactFiber'));

      // A guest needs a refresh call too, and the web lock around it would add a delay of its own
      Object.defineProperty(navigator, 'locks', { value: undefined });

      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (!/\/auth\/(me|refresh)$/.test(String(input))) return realFetch(input, init);
        // The last answer is the one that settles who the visitor is
        probe.atAnswer = {
          headerHydrated: isHydrated(document.querySelector('header')),
          slotHydrated: isHydrated(document.querySelector('header nav [data-slot=skeleton]')),
        };
        return Promise.resolve({
          ok: status === 200,
          status,
          json: () => Promise.resolve(body),
        } as Response);
      };

      // Remembers a "log in" link that was on screen even for a moment
      new MutationObserver(() => {
        probe.sawLoginLink ||= !!document.querySelector('header nav a[href^="/login"]');
      }).observe(document, { childList: true, subtree: true });
    },
    [status, body] as const,
  );
}

/** Every error of the page. In a production build React only reports "error #418". */
function recordErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (/hydrat|react error #4(18|23|25)/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

/** The answer really did arrive between the two hydrations, so the test tested something. */
async function expectEarlyAnswer(page: Page) {
  expect(await page.evaluate(() => (window as Probe).atAnswer)).toEqual({
    headerHydrated: true,
    slotHydrated: false,
  });
}

for (const path of PAGES) {
  test(`no hydration error on ${path} when a signed-in user is known early`, async ({
    page,
    context,
  }) => {
    const account = await signUp(context);
    const me = await (await context.request.get('/api/v1/auth/me')).json();
    await answerSessionAtOnce(page, 200, me);
    const errors = recordErrors(page);

    await page.goto(path);
    await expect(accountButton(page, account)).toBeVisible();

    await expectEarlyAnswer(page);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => (window as Probe).sawLoginLink)).toBeFalsy();
  });

  test(`no hydration error on ${path} when a guest is known early`, async ({ page }) => {
    await answerSessionAtOnce(page, 401, {
      code: 'UNAUTHORIZED',
      message: 'Bạn cần đăng nhập.',
      details: {},
      requestId: 'e2e',
    });
    const errors = recordErrors(page);

    await page.goto(path);
    await expect(loginLink(page)).toBeVisible();

    await expectEarlyAnswer(page);
    expect(errors).toEqual([]);
  });
}
