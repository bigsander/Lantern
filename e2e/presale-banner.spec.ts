import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// The banner under the header and the header's Presale link follow the presale's dates in
// src/config/presale.ts (19 Dec 2026 19:00 UTC to 31 Dec 2026 17:00 UTC). Each test pins the clock,
// so they pass the same way before, during and after the real presale.
// The cases pin the state to "configured live" with the preview-only ?presale=live switch, so they keep
// testing the live banner whatever the config says; e2e/presale-live.spec.ts checks the real config.
const UPCOMING = new Date('2026-12-19T12:00:00Z');
const LIVE = new Date('2026-12-20T12:00:00Z');
const CLOSED = new Date('2027-01-02T12:00:00Z');
const AS_LIVE = '?presale=live';

const presaleBanner = (page: Page) => page.getByRole('region', { name: '$LANTERN presale' });
const presaleLink = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Presale/ });

async function fits(page: Page) {
  return page.evaluate(() => {
    const h = document.querySelector('.header-inner')!;
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, header: h.scrollWidth - h.clientWidth };
  });
}

test('live: the banner says so and leads to /presale; the header has Presale with the live dot', async ({ page, isMobile }) => {
  await page.clock.setFixedTime(LIVE);
  await page.goto(`/markets${AS_LIVE}`);
  const banner = presaleBanner(page);
  await expect(banner).toContainText('$LANTERN Presale is LIVE');
  await expect(banner).toContainText('Ends 31 Dec');
  // Phones get the short line; the rate and the launch date are on wider screens.
  if (!isMobile) await expect(banner).toContainText('100,000 $LANTERN per SOL');

  const link = presaleLink(page);
  await expect(link).toHaveAccessibleName('Presale (live now)');
  await expect(link.locator('.live-indicator')).toBeVisible();
  await expect(link).toBeInViewport();
  if (isMobile) {
    // The row scrolls sideways on phones; Presale comes first so it's always in sight.
    const markets = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Markets' });
    expect((await link.boundingBox())!.x).toBeLessThan((await markets.boundingBox())!.x);
  }
  expect(await fits(page)).toEqual({ page: 0, header: 0 });

  await banner.getByRole('link', { name: 'Join Presale' }).click();
  await expect(page).toHaveURL(/\/presale$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Presale');
  await expect(link).toHaveClass(/is-active/);
  // The page says it all: no banner pointing at the page you're on.
  await expect(presaleBanner(page)).toHaveCount(0);
});

test('live: hiding the banner keeps it hidden, and the header link stays', async ({ page }) => {
  await page.clock.setFixedTime(LIVE);
  await page.goto(`/markets${AS_LIVE}`);
  await presaleBanner(page).getByRole('button', { name: 'Hide the presale banner' }).click();
  await expect(presaleBanner(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Markets');
  await expect(presaleBanner(page)).toHaveCount(0);
  await expect(presaleLink(page)).toBeVisible();
});

test('live: the $LANTERN button still opens its panel, which points to the presale', async ({ page }) => {
  await page.clock.setFixedTime(LIVE);
  await page.goto(`/markets${AS_LIVE}`);
  await page.getByRole('banner').getByRole('button', { name: '$LANTERN utility' }).click();
  const panel = page.getByRole('dialog', { name: '$LANTERN utility' });
  await expect(panel).toContainText('The $LANTERN presale is live now.');
  await panel.getByRole('link', { name: 'Join the presale' }).click();
  await expect(page).toHaveURL(/\/presale$/);
  await expect(panel).toHaveCount(0);
});

test('upcoming: "opens soon" with a link to /presale, and Presale in the header without the dot', async ({ page }) => {
  await page.clock.setFixedTime(UPCOMING);
  await page.goto(`/markets${AS_LIVE}`);
  const banner = presaleBanner(page);
  await expect(banner).toContainText('$LANTERN Presale opens soon.');
  await expect(banner.getByRole('link', { name: 'Presale details' })).toHaveAttribute('href', '/presale');
  await expect(presaleLink(page)).toHaveAccessibleName('Presale');
  await expect(presaleLink(page).locator('.live-indicator')).toHaveCount(0);
});

test('at the start time the banner and the link go live without a reload', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-19T18:59:50Z') });
  await page.goto(`/markets${AS_LIVE}`);
  await expect(presaleBanner(page)).toContainText('opens soon');
  await page.clock.fastForward(15_000);
  await expect(presaleBanner(page)).toContainText('Presale is LIVE');
  await expect(presaleLink(page)).toHaveAccessibleName('Presale (live now)');
});

test('closed: back to the standard $LANTERN banner, and no Presale link', async ({ page }) => {
  await page.clock.setFixedTime(CLOSED);
  await page.goto('/markets');
  await expect(page.getByRole('region', { name: '$LANTERN token' })).toContainText('$LANTERN is coming.');
  await expect(presaleBanner(page)).toHaveCount(0);
  await expect(presaleLink(page)).toHaveCount(0);
});

test('live: the header keeps one row beside the wallet button at laptop widths, connected or not', async ({ page, isMobile }) => {
  test.skip(isMobile, 'laptop widths only');
  await page.clock.setFixedTime(LIVE);
  for (const width of [1024, 1100, 1200, 1280, 1440]) {
    for (const query of ['', '&state=connected']) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/markets${AS_LIVE}${query}`);
      const wallet = page.getByRole('banner').getByRole('button', { name: query ? /^Wallet / : 'Connect wallet' });
      await expect(wallet).toBeVisible();
      await expect(presaleLink(page)).toBeVisible();
      expect(await fits(page), `at ${width}px${query}`).toEqual({ page: 0, header: 0 });
      const mid = (box: { y: number; height: number } | null) => box!.y + box!.height / 2;
      const gap = Math.abs(mid(await presaleLink(page).boundingBox()) - mid(await wallet.boundingBox()));
      expect(gap, `Presale and the wallet button on one row at ${width}px${query}`).toBeLessThan(2);
    }
  }
});
