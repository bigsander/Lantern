import { expect, test } from './fixtures';

const CURVE = '/markets/btc-150k-q1/funding';

test('the funding curve page shows progress, a plain summary and the math on demand', async ({ page }) => {
  await page.goto(CURVE);
  await expect(page.locator('.funding-meta')).toContainText('USDC to go');
  await expect(page.locator('.funding-meta')).toContainText('Ends');
  const formula = page.getByRole('region', { name: 'How the share price works' });
  await expect(formula).toContainText('Early backers get shares at a lower price');
  // The formulas stay available, one click away.
  await expect(formula.getByText('Shares at the target')).toBeHidden();
  await formula.getByText('Show the math, with this market’s numbers').click();
  await expect(formula.getByText('Shares at the target')).toBeVisible();
  await expect(formula.getByLabel('What the letters mean')).toContainText('the vault target');
});

test('deposits list totals, wallets and links from the market’s own history', async ({ page }) => {
  await page.goto(CURVE);
  const deposits = page.getByRole('region', { name: 'Deposits' });
  await expect(deposits).toContainText(/\d+ deposits? from \d+ wallets?/);
  const first = deposits.locator('tbody tr').first();
  await expect(first.locator('a.address-link')).toHaveAttribute('href', /^\/wallet\//);
});

test('funding: quick amounts fill the box and the estimate shows what you get', async ({ page }) => {
  await page.goto(`${CURVE}?state=connected`);
  const panel = page.getByRole('region', { name: 'Fund the vault' });
  await panel.getByRole('button', { name: '50 USDC' }).click();
  await expect(panel.getByLabel('Amount')).toHaveValue('50');
  await expect(panel.getByText(/vault shares$/)).toBeVisible();
  await expect(panel.locator('.fund-facts')).toContainText('withdraws exactly what they paid');
});

test('Early LP explains what it is today', async ({ page }) => {
  await page.goto(CURVE);
  await page.getByRole('button', { name: 'About Early LP' }).click();
  await expect(page.getByRole('dialog')).toContainText('badge only');
  await expect(page.getByRole('dialog')).toContainText('planned, not built yet');
});
