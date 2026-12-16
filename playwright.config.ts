import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (e2e/): the app in preview mode, on its simulated ledger with the demo wallet, so
 * nothing touches Solana and no RPC is called (the tests also block every non-local request).
 *
 * Browser: your installed Google Chrome by default, so there's nothing extra to download. Set
 * PW_CHANNEL=msedge for Edge, or run `npx playwright install chromium` and set PW_CHANNEL=chromium
 * to use Playwright's own build (what a CI machine without Chrome would do).
 */
const PORT = 5180;
const channel = process.env.PW_CHANNEL || 'chrome';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: {
    command: `npm run dev:preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
