import { expect, test, TRADING_MARKET } from './fixtures';

test('the resolution section says where the market stands', async ({ page }) => {
  await page.goto(TRADING_MARKET);
  const rules = page.getByRole('region', { name: 'How this resolves' });
  await expect(rules).toContainText('Open for trading until');
  await expect(rules).toContainText('After it settles');
  // A settled sample market reports its final outcome.
  await page.goto('/markets/lantern-1000-proposals');
  await expect(page.getByRole('region', { name: 'How this resolves' })).toContainText(/Settled (Yes|No|Invalid)/);
});

test('quick amounts fill the trade box and the quote shows the profit if it wins', async ({ page }) => {
  await page.goto(`${TRADING_MARKET}?state=connected`);
  const panel = page.getByRole('region', { name: 'Trade' });
  await panel.getByRole('button', { name: '25 USDC' }).click();
  await expect(panel.getByLabel('Amount')).toHaveValue('25');
  await expect(panel.getByText(/Profit if Yes wins/)).toBeVisible();
  await expect(panel.locator('.fee-note')).toContainText('goes to the protocol');
});

test('stat explanations open from their info buttons', async ({ page }) => {
  await page.goto(TRADING_MARKET);
  await page.getByRole('button', { name: 'About Vault' }).click();
  await expect(page.getByRole('dialog')).toContainText('liquidity');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('related markets link to other open markets in the same category', async ({ page }) => {
  await page.goto(TRADING_MARKET);
  const related = page.getByRole('region', { name: /More in Crypto/ });
  await expect(related).toBeVisible();
  const link = related.getByRole('link').filter({ hasText: /BTC trade above/ });
  await link.click();
  await expect(page).toHaveURL(/\/markets\/btc-150k-q1$/);
});
