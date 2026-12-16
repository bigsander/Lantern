import { expect, test, TRADING_MARKET } from './fixtures';

// The phone's share sheet: offered on touch screens whose browser has one, never on desktop.
// navigator.share is replaced with a stand-in that records what it was given (no sheet opens).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: ShareData[] };
    w.__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: ShareData) => void w.__shared.push(d) });
  });
});

test('a market can be shared through the phone’s share sheet', async ({ page, isMobile }) => {
  await page.goto(TRADING_MARKET);
  await expect(page.getByRole('button', { name: 'Copy market link' })).toBeVisible();
  const share = page.getByRole('button', { name: 'Share…' });
  if (!isMobile) {
    await expect(share).toHaveCount(0);
    return;
  }
  await share.click();
  const shared = await page.evaluate(() => (window as unknown as { __shared: ShareData[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].url).toMatch(/\/m\/\d+$/);
  expect(shared[0].title).toContain('SOL close above $300');
});
