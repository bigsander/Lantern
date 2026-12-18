import { expect, test, TRADING_MARKET } from './fixtures';

// The winter edition (src/config/season.ts), forced on. Snow must stay decorative: behind the
// content, never clickable, hidden from screen readers, and absent from trading screens.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('lantern.season', 'on');
    // Snow is skipped on devices reporting 4 cores or fewer; pin it so the test runs the same everywhere.
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
  });
});

test('snow stays behind the content and out of trading screens', async ({ page, isMobile }) => {
  await page.goto('/markets');
  await expect(page.locator('html')).toHaveAttribute('data-season', 'winter');
  const snow = page.locator('.snowfall');
  await expect(snow).toHaveAttribute('aria-hidden', 'true');
  expect(await snow.evaluate((e) => ({ z: getComputedStyle(e).zIndex, events: getComputedStyle(e).pointerEvents })))
    .toEqual({ z: '-1', events: 'none' });
  await expect(snow.locator('span')).toHaveCount(isMobile ? 6 : 14);

  await page.goto('/');
  await expect(page.locator('.hero-stage .snowfall')).toHaveCount(1);

  await page.goto(TRADING_MARKET);
  await expect(page.getByRole('region', { name: 'Trade' })).toBeVisible();
  await expect(page.locator('.snowfall')).toHaveCount(0);
});

test('no snow with reduced motion, and the page still fits the screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/markets');
  await expect(page.locator('html')).toHaveAttribute('data-season', 'winter');
  await expect(page.locator('.market-card:not(.is-skeleton)').first()).toBeVisible();
  await expect(page.locator('.snowfall')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('with a wallet connected the header still fits at laptop width', async ({ page, isMobile }) => {
  test.skip(isMobile, 'laptop widths only');
  for (const width of [1200, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/markets?state=connected');
    await expect(page.locator('.balance-chip')).toBeVisible();
    const fit = await page.evaluate(() => {
      const h = document.querySelector('.header-inner')!;
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, header: h.scrollWidth - h.clientWidth };
    });
    expect(fit, `at ${width}px`).toEqual({ page: 0, header: 0 });
  }
});
