import { expect, test, TRADING_MARKET } from './fixtures';

const PAGES = [
  ['/', /The future of prediction markets is community.powered/],
  ['/markets', 'Markets'],
  [TRADING_MARKET, /SOL close above \$300/],
  ['/vault', /Vault/],
  ['/propose', /market/i],
  ['/portfolio', 'Portfolio'],
  ['/leaderboard', 'Leaderboard'],
  ['/how-it-works', /How/],
  ['/roadmap', /One milestone at a time/],
  ['/presale', /Presale/],
] as const;

for (const [path, heading] of PAGES) {
  test(`${path} loads and fits the screen`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText(heading);
    // Nothing wider than the viewport (a sideways scroll on phones).
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('an unknown address shows the not-found page', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page doesn’t exist');
});

test('the home page leads to the markets list', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: 'Explore markets' }).first().click();
  await expect(page).toHaveURL(/\/markets$/);
  await expect(page.locator('.market-card:not(.is-skeleton)').first()).toBeVisible();
});
