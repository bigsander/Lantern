import { expect, test } from './fixtures';

const cards = (page: import('@playwright/test').Page) => page.locator('.market-card:not(.is-skeleton)');

test('categories are tabs with counts, and Back undoes a choice', async ({ page }) => {
  await page.goto('/markets');
  await expect(cards(page).first()).toBeVisible();
  const tabs = page.getByRole('group', { name: 'Category' });
  await expect(tabs.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
  await tabs.getByRole('button', { name: /^Sports/ }).click();
  await expect(page).toHaveURL(/cat=Sports/);
  await expect(cards(page).filter({ hasText: /Champions League final/ }).first()).toBeVisible();
  await expect(cards(page).filter({ hasText: /SOL close above/ })).toHaveCount(0);
  await page.getByRole('group', { name: 'Market stage' }).getByRole('button', { name: /^Trading/ }).click();
  await expect(page).toHaveURL(/stage=trading/);

  // Each click is a step in history: Back removes the stage, then the category.
  await page.goBack();
  await expect(page).not.toHaveURL(/stage=/);
  await expect(page).toHaveURL(/cat=Sports/);
  await page.goBack();
  await expect(page).not.toHaveURL(/cat=/);
  await page.goForward();
  await expect(page).toHaveURL(/cat=Sports/);
  await expect(tabs.getByRole('button', { name: /^Sports/ })).toHaveAttribute('aria-pressed', 'true');
});

test('search matches the start of words across the question, rules and source', async ({ page }) => {
  await page.goto('/markets?q=sol');
  await expect(cards(page).filter({ hasText: /SOL close above/ }).first()).toBeVisible();
  // "sol" is inside "resolves" in every market's rules, but that must not count as a match.
  await expect(cards(page).filter({ hasText: /BTC trade above/ })).toHaveCount(0);
  // The resolution source is searchable too.
  await page.goto('/markets?q=coingecko');
  await expect(cards(page).filter({ hasText: /SOL close above/ }).first()).toBeVisible();
});

test('active filters show as removable chips with a result count', async ({ page }) => {
  await page.goto('/markets?cat=Crypto&q=sol&keep=1');
  const active = page.getByRole('status').filter({ hasText: /of \d+ markets?/ });
  await expect(active).toContainText('Crypto');
  await page.getByRole('button', { name: 'Remove category Crypto' }).click();
  await expect(page).not.toHaveURL(/cat=/);
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page).not.toHaveURL(/q=/);
  // Parameters that aren't Lantern's filters are left alone.
  await expect(page).toHaveURL(/keep=1/);
});

test('saved markets: a helpful empty state before anything is watched', async ({ page }) => {
  await page.goto('/markets?watching=1');
  await expect(page.getByRole('heading', { name: 'No saved markets yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Show all markets' }).click();
  await expect(cards(page).first()).toBeVisible();
});

test('"Ending soon" orders by each market’s next deadline', async ({ page }) => {
  await page.goto('/markets?sort=closing&stage=funding');
  await expect(cards(page).first()).toBeVisible();
  const ends = await cards(page).evaluateAll((els) => els.map((e) => e.querySelector('time')?.getAttribute('datetime')).filter(Boolean) as string[]);
  expect(ends.length).toBeGreaterThan(1);
  const sorted = [...ends].sort((a, b) => Date.parse(a) - Date.parse(b));
  expect(ends).toEqual(sorted);
});
