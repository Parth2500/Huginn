import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests against the real API and a database of their own (see e2e/start-api.mjs). They use
 * the usual ports, 3000 and 4200, so stop the development servers first.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['list']] : 'list',
  use: { baseURL: 'http://localhost:4200', trace: 'on-first-retry' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'phone',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'dark' },
    },
  ],
  webServer: [
    { command: 'node e2e/start-api.mjs', url: 'http://localhost:3000/api/auth/session', timeout: 60_000 },
    { command: 'pnpm start', url: 'http://localhost:4200', timeout: 120_000 },
  ],
});
