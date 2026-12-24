import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { WEB_URL } from './stack';

// Run with `pnpm test:e2e` from the repository root. Needs Docker, like the API tests.
export default defineConfig({
  testDir: __dirname,
  // Starts a throwaway database, the built API and the built web app, on ports of its own
  globalSetup: resolve(__dirname, 'global-setup.ts'),
  globalTimeout: 10 * 60_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A test that passes only the second time is a bug in the app or in the test
  retries: 0,
  // Many browsers share one machine with both servers, so an answer may need more than 5 seconds
  expect: { timeout: 10_000 },
  // "coverage" is already ignored by Git, ESLint and Prettier
  outputDir: resolve(__dirname, '../coverage/e2e'),
  reporter: 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
});
