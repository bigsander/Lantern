import { expect, test, TRADING_MARKET } from './fixtures';

test('market filters live in the address and survive a reload', async ({ page }) => {
  await page.goto('/markets');
  await expect(page.locator('.market-card:not(.is-skeleton)').first()).toBeVisible();
  // "/" jumps to the search box.
  await page.locator('body').press('/');
  await expect(page.getByRole('searchbox', { name: 'Search markets' })).toBeFocused();
  await page.keyboard.type('Champions');
  await expect(page).toHaveURL(/q=Champions/);
  await page.getByRole('group', { name: 'Market stage' }).getByRole('button', { name: /^Trading/ }).click();
  await expect(page).toHaveURL(/stage=trading/);

  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search markets' })).toHaveValue('Champions');
  await expect(page.getByRole('group', { name: 'Market stage' }).getByRole('button', { name: /^Trading/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.market-card:not(.is-skeleton)').filter({ hasText: /Champions League final/ }).first()).toBeVisible();
});

test('a wallet on the leaderboard opens its public profile', async ({ page }) => {
  await page.goto('/leaderboard?by=profit');
  const first = page.locator('table.leaderboard tbody tr').first().locator('a.address-link');
  await first.click();
  await expect(page).toHaveURL(/\/wallet\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Wallet');
  await expect(page.getByRole('link', { name: /#1 by profit/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Portfolio section' })).toBeVisible();
});

test('an invalid wallet address says so', async ({ page }) => {
  await page.goto('/wallet/not-a-wallet');
  await expect(page.getByRole('heading', { name: 'That isn’t a wallet address' })).toBeVisible();
});

test('the market page explains how it resolves before the activity', async ({ page }) => {
  await page.goto(TRADING_MARKET);
  const rules = page.getByRole('region', { name: 'How this resolves' });
  await expect(rules).toContainText('Yes, No or Invalid');
  await expect(rules).toContainText('Key dates');
  const order = await page.evaluate(() => {
    const r = document.querySelector('.rules')!.getBoundingClientRect().top;
    const a = document.querySelector('.activity')!.getBoundingClientRect().top;
    return r < a;
  });
  expect(order).toBe(true);
});

test('proposing shows clarity checks as you type', async ({ page }) => {
  await page.goto('/propose');
  await page.getByLabel('Question').fill('Will BTC trade above $200,000 by 31 December 2027?');
  const checks = page.getByLabel('Clarity checks');
  await expect(checks).toBeVisible();
  await expect(checks.locator('li.is-ok')).toHaveCount(2);
});
