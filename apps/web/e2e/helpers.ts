import { randomUUID } from 'node:crypto';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { WEB_URL } from './stack';

export const PASSWORD = 'mật khẩu 123';

export type Account = { email: string; fullName: string };

/** Different every time, so tests can run side by side in one database. */
export const newAccount = (): Account => {
  const id = randomUUID().slice(0, 8);
  return { email: `e2e-${id}@example.test`, fullName: `Khách ${id}` };
};

/** Creates an account through the API. The browser is then signed in, like after the form. */
export async function signUp(
  context: BrowserContext,
  account = newAccount(),
  role: 'CUSTOMER' | 'OWNER' = 'CUSTOMER',
) {
  const response = await context.request.post('/api/v1/auth/register', {
    headers: { Origin: WEB_URL },
    data: { ...account, password: PASSWORD, phone: '0900000000', role },
  });
  expect(response.status()).toBe(201);
  return account;
}

/** An account that exists while the browser is signed out. */
export async function signUpAndForget(context: BrowserContext) {
  const account = await signUp(context);
  await context.clearCookies();
  return account;
}

export async function fillLogin(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(password);
  await page.getByRole('main').getByRole('button', { name: 'Đăng nhập' }).click();
}

export const accountButton = (page: Page, { fullName }: Account) =>
  page.getByRole('button', { name: `Tài khoản: ${fullName}` });

export const loginLink = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: 'Đăng nhập' });

export async function logOut(page: Page, account: Account) {
  await accountButton(page, account).click();
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
}

/** What the browser does by itself 15 minutes after the last refresh. */
export const expireAccessToken = (context: BrowserContext) =>
  context.clearCookies({ name: 'access_token' });

/** Statuses of the refresh calls a page makes from now on. */
export function recordRefreshes(page: Page) {
  const statuses: number[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('/auth/refresh')) statuses.push(response.status());
  });
  return statuses;
}
