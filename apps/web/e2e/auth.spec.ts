import { expect, test } from '@playwright/test';
import { lockAccount } from './database';
import {
  accountButton,
  fillLogin,
  loginLink,
  newAccount,
  PASSWORD,
  signUp,
  signUpAndForget,
} from './helpers';

// A chosen court and time, as the slot grid will put them in the URL (spec 12.4)
const CHOICE = '/?court=5&start=18:00&note=a%20b';
// Compares the values: "%20" and "+" are the same space in a query
const isChoice = (url: URL) =>
  url.pathname === '/' &&
  JSON.stringify([...url.searchParams]) === JSON.stringify([...new URL(CHOICE, url).searchParams]);

test.describe('sign-up', () => {
  for (const role of ['Khách đặt sân', 'Chủ sân']) {
    test(`creates an account for "${role}" and goes back to the page before`, async ({ page }) => {
      const account = newAccount();
      await page.goto(CHOICE);
      await page.getByRole('navigation').getByRole('link', { name: 'Đăng ký' }).click();

      await page.getByRole('radio', { name: role }).check();
      await page.getByLabel('Họ và tên').fill(account.fullName);
      await page.getByLabel('Số điện thoại').fill('0912345678');
      await page.getByLabel('Email').fill(account.email.toUpperCase());
      await page.getByLabel('Mật khẩu').fill(PASSWORD);
      await page.getByRole('button', { name: 'Tạo tài khoản' }).click();

      await expect(page).toHaveURL(isChoice);
      await accountButton(page, account).click();
      const details = page.getByRole('dialog');
      await expect(details).toContainText(account.email);
      await expect(details).toContainText(role);
    });
  }

  test('shows a taken email next to the input and keeps what was typed', async ({
    page,
    context,
  }) => {
    const { email } = await signUpAndForget(context);
    await page.goto('/register');
    await page.getByLabel('Họ và tên').fill('Người Khác');
    await page.getByLabel('Số điện thoại').fill('0912345678');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Mật khẩu').fill(PASSWORD);
    await page.getByRole('button', { name: 'Tạo tài khoản' }).click();

    const input = page.getByLabel('Email');
    await expect(input).toHaveAccessibleDescription(
      'Email này đã có tài khoản. Vui lòng đăng nhập.',
    );
    await expect(input).toBeFocused();
    await expect(page.getByLabel('Họ và tên')).toHaveValue('Người Khác');
  });

  test('can be filled in with the keyboard, starting at the first wrong input', async ({
    page,
  }) => {
    const account = newAccount();
    await page.goto('/register');
    await page.getByRole('button', { name: 'Tạo tài khoản' }).press('Enter');
    const name = page.getByLabel('Họ và tên');
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');

    await page.keyboard.type(account.fullName);
    for (const value of ['0912345678', account.email, PASSWORD]) {
      await page.keyboard.press('Tab');
      await page.keyboard.type(value);
    }
    await page.keyboard.press('Enter');
    await expect(accountButton(page, account)).toBeVisible();
  });
});

test.describe('login', () => {
  test('goes back to the page before, and the session survives a reload', async ({
    page,
    context,
  }) => {
    const account = await signUpAndForget(context);
    await page.goto(CHOICE);
    await loginLink(page).click();
    await fillLogin(page, account.email);

    await expect(page).toHaveURL(isChoice);
    await expect(accountButton(page, account)).toBeVisible();
    await page.reload();
    await expect(accountButton(page, account)).toBeVisible();
  });

  test('says the same for a wrong password and an unknown email', async ({ page, context }) => {
    const { email } = await signUpAndForget(context);
    for (const candidate of [email, newAccount().email]) {
      await page.goto('/login');
      await fillLogin(page, candidate, 'sai mật khẩu');
      await expect(page.getByRole('main').getByRole('alert')).toHaveText(
        'Email hoặc mật khẩu chưa đúng.',
      );
      await expect(page.getByLabel('Email')).toBeFocused();
      await expect(page.getByLabel('Email')).toHaveValue(candidate);
    }
  });

  test('tells the owner of a locked account that it is locked', async ({ page, context }) => {
    const { email } = await signUpAndForget(context);
    lockAccount(email);
    await page.goto('/login');
    await fillLogin(page, email);
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(
      'Tài khoản của bạn đã bị khóa.',
    );
    expect(await context.cookies()).toEqual([]);
  });

  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '/login']) {
    test(`does not follow ?next=${next}`, async ({ page, context }) => {
      const account = await signUp(context);
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await expect(page).toHaveURL('/');
      await expect(accountButton(page, account)).toBeVisible();
    });
  }
});

test('the pages need no sideways scrolling on a 360px phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ['/', '/login', '/register']) {
    await page.goto(path);
    await expect(loginLink(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(360);
  }
});
