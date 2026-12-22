import { test as base, expect } from '@playwright/test';

/**
 * Every test runs with two guards:
 *  - only the local dev server is reachable: any other request (an RPC, a font CDN, analytics) is
 *    blocked and fails the test, so these tests can never reach Solana or anything else;
 *  - any console error or uncaught exception on the page fails the test.
 */
export const test = base.extend<{ guards: void }>({
  guards: [async ({ page }, use) => {
    // The seasonal theme (snow…) is off unless a test switches it on (e2e/season.spec.ts).
    await page.addInitScript(() => {
      try {
        localStorage.setItem('lantern.season', 'off');
      } catch {
        // No storage: the dates decide.
      }
    });
    const outside: string[] = [];
    const errors: string[] = [];
    await page.route((url) => !['localhost', '127.0.0.1'].includes(url.hostname), (route) => {
      outside.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    // The dev server has no Vercel Functions, so the two reads every page makes are answered here:
    // no display offsets, no overrides, no ghost markets, no deposits.
    await page.route('**/api/admin-config', (route) => route.fulfill({
      json: {
        presaleBaseSol: 0, inVaultsOffsetUsdc: 0, volume24hOffsetUsdc: 0, treasuryWallet: '', onChainOverrides: {}, ghostMarkets: [],
      },
    }));
    await page.route(/\/api\/ghost-deposit(\?|$)/, (route) => route.fulfill({ json: { totalsByMarket: {}, userDeposits: [] } }));
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('ERR_BLOCKED_BY_CLIENT')) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await use();
    expect(outside, 'requests outside the local server').toEqual([]);
    expect(errors, 'console errors').toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Markets from the preview ledger's seed (src/protocol/seed.ts). */
export const TRADING_MARKET = '/markets/sol-300-mar27';
export const WATCH_MARKET = '/markets/ucl-final-et';
