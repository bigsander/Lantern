import { expect, test } from './fixtures';

test('the demo wallet’s portfolio shows what to collect, results and history', async ({ page }) => {
  await page.goto('/portfolio?state=connected');
  await expect(page.getByRole('heading', { name: 'Ready to collect' })).toBeVisible();
  await expect(page.getByText('Realized P/L').first()).toBeVisible();

  const tabs = page.getByRole('group', { name: 'Portfolio section' });
  await tabs.getByRole('button', { name: /Results/ }).click();
  await expect(page.getByRole('columnheader', { name: 'Unrealized P/L' })).toBeVisible();

  await tabs.getByRole('button', { name: /History/ }).click();
  await expect(page.getByText(/Bought|Sold|Funded/).first()).toBeVisible();
});

test('without a wallet the portfolio asks to connect', async ({ page }) => {
  await page.goto('/portfolio');
  await expect(page.getByRole('main').getByRole('button', { name: /Connect/ }).first()).toBeVisible();
});

test('leaderboard choices are kept in the address', async ({ page }) => {
  await page.goto('/leaderboard');
  await page.getByRole('group', { name: 'Rank by' }).getByRole('button', { name: 'Profit' }).click();
  await expect(page).toHaveURL(/by=profit/);
  await page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '7 days' }).click();
  await expect(page).toHaveURL(/period=7d/);

  await page.reload();
  await expect(page.getByRole('group', { name: 'Rank by' }).getByRole('button', { name: 'Profit' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Period' }).getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('table.leaderboard tbody tr').first()).toBeVisible();
});
