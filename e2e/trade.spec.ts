import { expect, test, TRADING_MARKET } from './fixtures';

// Trades here run on the preview's simulated ledger: nothing is signed or sent anywhere.

test('the demo wallet buys Yes shares', async ({ page }) => {
  await page.goto(TRADING_MARKET);
  const panel = page.getByRole('region', { name: 'Trade' });
  await panel.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByRole('button', { name: /Try with a demo wallet/ }).click();
  await expect(page.getByText('Wallet connected')).toBeVisible();

  await panel.getByLabel('Amount').fill('10');
  await expect(panel.getByText('Shares', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Buy Yes' }).click();
  // The header's wallet button shows the transaction in flight, then goes back to normal.
  const walletButton = page.getByRole('banner').getByRole('button', { name: /^Wallet / });
  await expect(walletButton).toHaveAttribute('aria-busy', 'true');

  await expect(page.getByRole('region', { name: /Notifications/ }).getByText(/Bought [\d.,]+ Yes shares for 10\.00 USDC/)).toBeVisible();
  // The trade shows up in the market's activity, marked as yours.
  await expect(page.locator('.activity-row').first()).toContainText('You');
  await expect(walletButton).not.toHaveAttribute('aria-busy', 'true');
});

test('a declined signature is reported, not shown as a trade', async ({ page }) => {
  await page.goto(`${TRADING_MARKET}?state=connected,tx-rejected`);
  const panel = page.getByRole('region', { name: 'Trade' });
  await panel.getByLabel('Amount').fill('10');
  await panel.getByRole('button', { name: 'Buy Yes' }).click();
  await expect(page.getByText('Transaction declined')).toBeVisible();
  await expect(page.getByText(/Bought [\d.,]+ Yes shares/)).toHaveCount(0);
});

test('an amount above the balance is refused before signing', async ({ page }) => {
  await page.goto(`${TRADING_MARKET}?state=connected`);
  const panel = page.getByRole('region', { name: 'Trade' });
  await panel.getByLabel('Amount').fill('1000000');
  await expect(panel.getByRole('button', { name: 'Not enough USDC' })).toBeDisabled();
});
