import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// A new network has zeros. They're shown as what they mean ("None open", "No trades") with what changes
// them, never as a bare "0" and never as a made-up number. ?state=empty is the preview build's empty
// network (every figure 0); the default preview ledger has activity, so its figures stay numbers.

const statValues = (page: Page, row: string) => page.locator(`dl[aria-label^="${row}"] .stat-value`);

test('home on an empty network: each zero in words, with what changes it, and links to act', async ({ page }) => {
  await page.goto('/?state=empty');
  const row = page.locator('dl[aria-label^="Lantern at a glance"]');
  await expect(row.locator('.stat-value.is-empty')).toHaveText(['None open', 'None open', 'Empty', 'No trades']);
  await expect(row).toContainText('Opens when a vault is fully funded');
  await expect(row).toContainText('Starts once a market opens for trading');
  await expect(row.getByRole('link', { name: 'Propose a market' })).toHaveAttribute('href', '/propose');
  expect(await statValues(page, 'Lantern at a glance').allTextContents()).not.toContain('0');
  await expect(row.locator('.stat-unit')).toHaveCount(0);
});

test('markets and vaults pages on an empty network: the same zero states', async ({ page }) => {
  await page.goto('/markets?state=empty');
  await expect(page.locator('dl[aria-label^="Lantern at a glance"] .stat-value.is-empty')).toHaveText(['None open', 'None open', 'Empty', 'No trades']);
  await page.goto('/vault?state=empty');
  const vaults = page.locator('dl[aria-label="Vault totals"]');
  await expect(vaults.locator('.stat-value.is-empty')).toHaveText(['Empty', 'None yet', 'None open', 'None open']);
  await expect(vaults).toContainText('Vaults earn 1.2% of every trade');
});

test('with activity, figures stay plain numbers (the zero wording is only for real zeros)', async ({ page }) => {
  await page.goto('/');
  const values = statValues(page, 'Lantern at a glance');
  await expect(values).toHaveCount(4);
  await expect(page.locator('dl[aria-label^="Lantern at a glance"] .stat-value.is-empty')).toHaveCount(0);
  for (const v of await values.allTextContents()) expect(v).toMatch(/^(<1|[\d.,]+[KMB]?)$/);
});

test('the home page\'s "In vaults" and the vaults page\'s "In open vaults" are the same USDC', async ({ page }) => {
  const valueOf = (label: string) => page.locator('.stat').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('.stat-value');
  await page.goto('/');
  const home = await valueOf('In vaults').textContent();
  expect(home).toMatch(/^(<1|[\d.,]+[KMB]?)$/);
  await page.goto('/vault');
  await expect(valueOf('In open vaults')).toHaveText(home!);
});

test('/vaults goes to the vaults page', async ({ page }) => {
  await page.goto('/vaults');
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Vaults' })).toBeVisible();
});
