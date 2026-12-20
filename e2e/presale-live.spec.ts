import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// The presale as configured (src/config/presale.ts): LIVE from 19 Dec 2026 19:00 UTC to 31 Dec 2026
// 17:00 UTC. The next development update (22 December 2026) is a product date of its own: it must never
// read as a presale date. The clock is pinned inside the presale window, before the update.
const LIVE = new Date('2026-12-20T12:00:00Z');
const PAUSE_WORDS = /temporarily paused|presale paused|presale closed|opening on 22|reopen/i;

const presaleBanner = (page: Page) => page.getByRole('region', { name: '$LANTERN presale' });
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(LIVE);
});

test('the presale is live: the banner, Join Presale, and Presale in the header with the live dot', async ({ page }) => {
  await page.goto('/markets');
  const banner = presaleBanner(page);
  await expect(banner).toContainText('$LANTERN Presale is LIVE');
  const join = banner.getByRole('link', { name: 'Join Presale' });
  await expect(join).toBeEnabled();
  await expect(join).toHaveAttribute('href', '/presale');
  const order = await nav(page).getByRole('link').allTextContents();
  expect(order.map((t) => t.trim())).toEqual(['Markets', 'Vaults', 'Propose', 'Portfolio', 'Leaderboard', 'Roadmap', 'Presale (live now)']);
  await expect(nav(page).getByRole('link', { name: 'Presale (live now)' }).locator('.live-indicator')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(PAUSE_WORDS);
});

test('home: the product first, a live presale card, and the 22 December update on its own', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/The future of prediction markets is community.powered/);
  await expect(page.getByRole('main').getByRole('link', { name: 'Explore markets' }).first()).toBeVisible();
  const card = page.getByRole('region', { name: '$LANTERN presale is live' });
  await expect(card).toContainText('Presale is LIVE');
  await expect(card).toContainText('Become part of the Lantern ecosystem.');
  await expect(card.getByRole('link', { name: 'Join Presale' })).toHaveAttribute('href', '/presale');
  await expect(card).not.toContainText('22 December');
  // Further down, in the roadmap section: the update, as a date with no countdown, apart from the presale.
  const update = page.getByRole('complementary', { name: 'Next development update' });
  await expect(update).toContainText('22 December 2026');
  await expect(update).toContainText('we’ll share an update on our development progress');
  await expect(update).toContainText('it doesn’t change the presale, which is live now');
  await expect(update.locator('[role=timer]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(PAUSE_WORDS);
  await page.getByRole('main').getByRole('link', { name: 'Explore the roadmap' }).click();
  await expect(page).toHaveURL(/\/roadmap$/);
});

test('/presale is live: the contribution form, wallet connection and the 100 → 600 SOL stages', async ({ page }) => {
  await page.goto('/presale');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Presale');
  await expect(page.locator('.presale-badge')).toHaveText(/Live/);
  await expect(page.getByText('Ends in').first()).toBeVisible();
  // The contribution flow is all there: both ways to send, the amount and its estimate, the wallet.
  await expect(page.getByRole('button', { name: 'Send from wallet' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Send manually' })).toBeEnabled();
  const amount = page.getByLabel('Amount', { exact: true });
  await expect(amount).toBeEditable();
  await amount.fill('2.5');
  // 2.5 SOL × 100,000 = 250,000 $LANTERN, estimated in the contribution box.
  await expect(page.locator('.presale-buy .quote')).toContainText('250,000', { timeout: 5000 });
  const buy = page.locator('.presale-buy');
  await expect(buy.getByRole('button', { name: 'Connect wallet' })).toBeEnabled();
  // The stages: 100 SOL first, the bar from 0 to 100; the terms keep the 600 SOL hard cap.
  await expect(page.locator('.pms-kicker')).toContainText('Initial fundraising target');
  await expect(page.locator('.pms-target')).toContainText('100');
  await expect(page.locator('.pms-ends')).toContainText('0 SOL');
  await expect(page.locator('.pms-ends')).toContainText('100 SOL');
  await expect(page.getByText('600 SOL', { exact: false }).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(PAUSE_WORDS);
  await expect(page.locator('body')).not.toContainText('22 December');
});

test('/presale with a wallet connected: the send button is there, and only the preview build holds it back', async ({ page }) => {
  await page.goto('/presale?state=connected');
  // A blocked button shows its reason instead of "Send SOL to Presale". Here the only reason is the
  // preview build (no chain to send to): nothing about the presale's status. On mainnet it sends.
  const send = page.locator('.presale-buy').getByRole('button', { name: 'Sending is off in the preview build' });
  await expect(send).toBeVisible();
  await expect(page.locator('.presale-buy')).not.toContainText(/presale (isn’t open|hasn’t opened|has ended|is temporarily paused)/i);
  await page.locator('.presale-buy').getByRole('button', { name: 'Send manually' }).click();
  await expect(page.getByRole('button', { name: /Copy address/ })).toBeVisible();
  await expect(page.locator('.presale-qr')).toHaveCount(1);
});

test('roadmap: four phases with Future growth, every item with a status, and the update date', async ({ page }) => {
  await page.goto('/roadmap');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Building Lantern. One milestone at a time.');
  await expect(page.locator('.rm-phase')).toHaveCount(4);
  for (const title of ['Trust & transparency', 'Product development', 'Community & ecosystem', 'Future growth']) {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  for (const label of ['Completed', 'In progress', 'Planned']) await expect(page.locator('.rm-legend-item', { hasText: label })).toBeVisible();
  const items = page.locator('.rm-item');
  expect(await items.count()).toBeGreaterThan(15);
  expect(await page.locator('.rm-item .sr-only').count()).toBe(await items.count());
  await expect(page.getByRole('complementary', { name: 'Next development update' })).toContainText('22 December 2026');
  await expect(nav(page).getByRole('link', { name: 'Roadmap' })).toHaveClass(/is-active/);
  await expect(page.locator('body')).not.toContainText(PAUSE_WORDS);
});

test('the emergency pause switch (not in use) still turns off every way to contribute', async ({ page }) => {
  // Preview-only stand-in for PRESALE_STATUS = 'paused'; production builds ignore ?presale=.
  await page.goto('/presale?presale=paused');
  await expect(page.getByLabel('Amount', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Send SOL|Copy address/ })).toHaveCount(0);
  await expect(page.locator('.presale-qr')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Sale terms' })).toBeVisible();
});
