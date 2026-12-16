import { expect, test, WATCH_MARKET } from './fixtures';

test('search narrows the market list', async ({ page }) => {
  await page.goto('/markets');
  const cards = page.locator('.market-card:not(.is-skeleton)');
  await expect(cards.first()).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search markets' }).fill('Champions League');
  await expect(cards.filter({ hasText: /Champions League final/ }).first()).toBeVisible();
  await expect(cards.filter({ hasText: /SOL close above/ })).toHaveCount(0);
});

test('a watched market is remembered and can be filtered to', async ({ page }) => {
  await page.goto(WATCH_MARKET);
  const watch = page.getByRole('button', { name: 'Watch', exact: true });
  await watch.click();
  await expect(page.getByRole('button', { name: 'Watching' })).toHaveAttribute('aria-pressed', 'true');

  // Kept in this browser across a reload.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Watching' })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/markets');
  await page.getByRole('button', { name: /Watching\s*1/ }).click();
  const cards = page.locator('.market-card:not(.is-skeleton)');
  await expect(cards.filter({ hasText: /Champions League final/ }).first()).toBeVisible();
  await expect(cards.filter({ hasText: /SOL close above/ })).toHaveCount(0);
});
