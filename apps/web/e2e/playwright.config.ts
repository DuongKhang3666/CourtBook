import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { claimFolder } from './run-lock';
import { WEB_URL } from './stack';

// Here and not in the global setup: Playwright empties the output folder before that runs
claimFolder();

// Run with `pnpm test:e2e` from the repository root. Needs Docker, like the API tests.
export default defineConfig({
  testDir: __dirname,
  // Starts a throwaway database, the built API and the built web app, on ports of this run
  globalSetup: resolve(__dirname, 'global-setup.ts'),
  globalTimeout: 10 * 60_000,
  fullyParallel: true,
  // Half of the cores is Playwright's default. Capped, so that a second run on the same machine
  // still fits: every browser needs memory, and there are two servers and a database per run
  workers: Math.min(4, Math.ceil(availableParallelism() / 2)),
  // Tests with two browsers and two new accounts need more than 30 seconds on a loaded machine
  timeout: 60_000,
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
