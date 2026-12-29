import { existsSync } from 'node:fs';
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';
import { APP } from './support/settings.mjs';

/** Chromium is the default. E2E_BROWSER=firefox or webkit (the engine of Safari) runs the same tests elsewhere. */
const browser = (process.env['E2E_BROWSER'] ?? 'chromium') as 'chromium' | 'firefox' | 'webkit';
const computers = { chromium: devices['Desktop Chrome'], firefox: devices['Desktop Firefox'], webkit: devices['Desktop Safari'] };
// Firefox cannot pretend to be a phone, so only the size of the window changes there.
const phones = { chromium: devices['Pixel 7'], firefox: { ...devices['Desktop Firefox'], viewport: { width: 412, height: 839 } }, webkit: devices['iPhone 15'] };
// A Chromium that is already installed on the machine can be used instead of the one Playwright brings.
const installed = '/opt/pw-browsers/chromium';
const launch: PlaywrightTestConfig['use'] = browser === 'chromium' && existsSync(installed) ? { launchOptions: { executablePath: installed } } : {};

export default defineConfig({
  testDir: '.',
  outputDir: `../test-results/${process.env['E2E_PORT'] ?? 4850}`,
  fullyParallel: true,
  workers: process.env['CI'] ? 2 : 4,
  timeout: browser === 'chromium' ? 45_000 : 90_000,
  expect: { timeout: 7_000 },
  reporter: [['list']],
  globalSetup: './support/before.ts',
  globalTeardown: './support/after.ts',
  use: {
    baseURL: APP,
    locale: 'en-GB',
    timezoneId: 'Europe/Brussels',
    actionTimeout: 10_000,
    screenshot: 'only-on-failure',
    ...launch,
  },
  projects: [
    { name: 'computer', use: { ...computers[browser], viewport: { width: 1366, height: 768 } }, testIgnore: /phone/ },
    { name: 'phone', use: { ...phones[browser] }, testMatch: /phone/ },
  ],
  webServer: { command: 'node support/server.mjs', url: `${APP}/healthz`, reuseExistingServer: false, stdout: 'pipe', timeout: 20_000 },
});
