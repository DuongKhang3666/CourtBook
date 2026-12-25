// The header stays one row for every role, from a phone of 360px up (the owner has the most entries)
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { fillLogin, newAccount, signUp } from './helpers';

const WIDTHS = [360, 390, 452, 640, 768, 1024, 1280];

const longName = () => ({
  ...newAccount(),
  fullName: `Nguyễn Thị Hoàng Phương Thảo ${randomUUID().slice(0, 6)}`,
});

async function expectOneRow(page: Page) {
  const account = page.getByRole('button', { name: /^Tài khoản/ });
  await expect(account.or(page.getByRole('link', { name: 'Đăng ký' }))).toBeVisible();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 780 });
    const size = await page.evaluate(() => ({
      nav: document.querySelector('header nav')!.getBoundingClientRect().height,
      page: document.documentElement.scrollWidth,
    }));
    // One row is as tall as one button. Two rows would be twice that
    expect(size.nav, `header height at ${width}px`).toBeLessThan(60);
    expect(size.page, `page width at ${width}px`).toBeLessThanOrEqual(width);
  }
}

test('for a guest', async ({ page }) => {
  await page.goto('/venues');
  await expectOneRow(page);
});

test('for a customer with a long name', async ({ page }) => {
  await signUp(page.context(), longName());
  await page.goto('/venues');
  await expectOneRow(page);
});

test('for an owner with a long name', async ({ page }) => {
  await signUp(page.context(), longName(), 'OWNER');
  await page.goto('/owner/venues');
  await expectOneRow(page);
});

test('for the admin', async ({ page }) => {
  await page.goto('/login');
  await fillLogin(page, 'demo.admin@example.test', 'courtbook-admin');
  await expect(page).toHaveURL('/admin/venues');
  await expectOneRow(page);
});
