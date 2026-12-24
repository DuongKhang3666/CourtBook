import { expect, test } from '@playwright/test';
import { lockAccount } from './database';
import {
  accountButton,
  expireAccessToken,
  fillLogin,
  loginLink,
  logOut,
  recordRefreshes,
  signUp,
  signUpAndForget,
} from './helpers';
import { WEB_URL } from './stack';

test('an expired access token is renewed without the user noticing', async ({ page, context }) => {
  const account = await signUp(context);
  await expireAccessToken(context);
  const refreshes = recordRefreshes(page);

  await page.goto('/');
  await expect(accountButton(page, account)).toBeVisible();
  expect(refreshes).toEqual([200]);
});

// Two refreshes with the same token count as theft and would end the session
test('two tabs that load with an expired access token both stay signed in', async ({
  page,
  context,
}) => {
  const account = await signUp(context);
  const other = await context.newPage();
  const refreshes = [recordRefreshes(page), recordRefreshes(other)];

  for (let round = 0; round < 5; round++) {
    await expireAccessToken(context);
    await Promise.all([page.goto('/'), other.goto('/login')]);
    await expect(accountButton(page, account)).toBeVisible();
    await expect(accountButton(other, account)).toBeVisible();
  }
  expect(refreshes.flat().every((status) => status === 200)).toBe(true);
});

test('logging out ends the session in every tab, also after Back', async ({ page, context }) => {
  const account = await signUp(context);
  await page.goto('/register'); // leaves an entry in the history: a signed-in user is sent on
  await expect(accountButton(page, account)).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(accountButton(other, account)).toBeVisible();

  await logOut(page, account);
  await expect(loginLink(page)).toBeVisible();
  await expect(loginLink(other)).toBeVisible();
  expect(await context.cookies()).toEqual([]);

  await other.goto('/login');
  await other.goBack();
  await expect(loginLink(other)).toBeVisible();
  await expect(other.getByText(account.fullName)).toHaveCount(0);
});

test('another tab follows a change of account', async ({ page, context }) => {
  const second = await signUpAndForget(context);
  const first = await signUp(context);
  const other = await context.newPage();
  await Promise.all([page.goto('/'), other.goto('/')]);
  await expect(accountButton(other, first)).toBeVisible();

  await logOut(page, first);
  await loginLink(page).click();
  await fillLogin(page, second.email);
  await expect(accountButton(page, second)).toBeVisible();
  await expect(accountButton(other, second)).toBeVisible();
});

test('a session that ended elsewhere makes the visitor a guest, without a loop', async ({
  page,
  context,
}) => {
  await signUp(context);
  const cookies = await context.cookies();
  await context.request.post('/api/v1/auth/logout', { headers: { Origin: WEB_URL } });
  // The browser still holds the refresh token that the server has just revoked
  await context.addCookies(cookies.filter(({ name }) => name === 'refresh_token'));

  const refreshes = recordRefreshes(page);
  await page.goto('/');
  await expect(loginLink(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(refreshes).toEqual([401]);
  expect(await context.cookies()).toEqual([]);
});

test('scripts, storage and server HTML never see the session', async ({ page, context }) => {
  const account = await signUp(context);
  const response = await page.goto('/');
  await expect(accountButton(page, account)).toBeVisible();

  expect(await response!.text()).not.toContain(account.email);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(storage).not.toMatch(/eyJ|@/); // no JWT, no email
  for (const cookie of await context.cookies()) {
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
  }
});

test('an account locked while signed in becomes a guest and is told why', async ({
  page,
  context,
}) => {
  const account = await signUp(context);
  await page.goto('/');
  await expect(accountButton(page, account)).toBeVisible();

  lockAccount(account.email);
  await page.reload();

  await expect(loginLink(page)).toBeVisible();
  await expect(page.getByText('Tài khoản của bạn đã bị khóa.')).toBeVisible();
  expect(await context.cookies()).toEqual([]);
});
