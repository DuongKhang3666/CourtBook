// A court of its own for every test that books for real. The tests can then run side by side and
// again and again in one database, and no other test sees its hours disappear.
import { randomUUID } from 'node:crypto';
import { test as base, expect, type Page } from '@playwright/test';
import type { OwnerCourt, PriceRule } from '@courtbook/shared';
import { WEB_URL } from './stack';

/** Seeded, open 06:00-24:00. Not used by the tests of the venue list. */
const SLUG = 'pickleball-sao-khue';
const OWNER = { email: 'demo.chusan2@example.test', password: 'courtbook-demo' };

/** 80.000đ per hour, 120.000đ from 17:00: the example in section 4 of the spec. */
export const PRICES = { quiet: 80_000, peak: 120_000 };

const priceRules = ({ quiet, peak }: typeof PRICES): PriceRule[] =>
  (['WEEKDAY', 'WEEKEND'] as const).flatMap((dayType) => [
    { dayType, startMinute: 6 * 60, endMinute: 17 * 60, pricePerHour: quiet },
    { dayType, startMinute: 17 * 60, endMinute: 24 * 60, pricePerHour: peak },
  ]);

export type LiveCourt = {
  id: string;
  name: string;
  /** The venue page, on this court and this date */
  path: (date: string, times?: string) => string;
  setPrices: (prices: typeof PRICES) => Promise<void>;
};

export const test = base.extend<{ court: LiveCourt }>({
  court: async ({ playwright }, provide) => {
    const owner = await playwright.request.newContext({
      baseURL: WEB_URL,
      extraHTTPHeaders: { Origin: WEB_URL },
    });
    const call = async (method: 'POST' | 'PUT' | 'PATCH', path: string, data: object) => {
      const response = await owner.fetch(`/api/v1/${path}`, { method, data });
      expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
      return response.json();
    };

    await call('POST', 'auth/login', OWNER);
    const venue = await (await owner.get(`/api/v1/venues/${SLUG}`)).json();
    const { id, name } = (await call('POST', `owner/venues/${venue.id}/courts`, {
      name: `Sân thử ${randomUUID().slice(0, 8)}`,
      sport: 'PICKLEBALL',
    })) as OwnerCourt;
    const setPrices = async (prices: typeof PRICES) => {
      await call('PUT', `owner/courts/${id}/price-rules`, { rules: priceRules(prices) });
    };
    await setPrices(PRICES);

    await provide({
      id,
      name,
      path: (date, times = '') => `/venues/${SLUG}?date=${date}&court=${id}${times}`,
      setPrices,
    });

    await call('PATCH', `owner/courts/${id}`, { isActive: false });
    await owner.dispose();
  },
});

export const bar = (page: Page) => page.getByRole('region', { name: 'Đặt sân' });
export const holdButton = (page: Page) => bar(page).getByRole('button', { name: 'Giữ chỗ' });
export const cell = (page: Page, court: LiveCourt, time: string) =>
  page.getByRole('button', { name: new RegExp(`^${court.name}, ${time} đến`) });

/** The chosen date, court and times, as the URL has them. */
export const choice = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** "9:41" on the checkout page, in seconds. */
export async function secondsLeft(page: Page) {
  const [minutes, seconds] = (await page.getByRole('timer').innerText()).split(':').map(Number);
  return minutes! * 60 + seconds!;
}
