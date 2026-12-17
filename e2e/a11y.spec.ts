import { expect, test, TRADING_MARKET } from './fixtures';

// Basic accessibility checks on every main page, from the browser's own accessibility tree (no extra
// package): every control has a name screen readers can announce, one h1 per page, headings that don't
// skip a level, unique ids, and a page language.

const PAGES = [
  '/', '/markets', TRADING_MARKET, `${TRADING_MARKET}?state=connected`, '/vault', '/propose',
  '/portfolio', '/portfolio?state=connected', '/leaderboard', '/how-it-works', '/no-such-page',
  '/wallet/E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV', '/wallet/not-a-wallet',
];

// A control with no name shows in the snapshot as its role alone, e.g. `- button [pressed]:`.
const UNNAMED = /^\s*- (button|link|textbox|searchbox|combobox|checkbox|radio|switch|tab|slider|spinbutton|menuitem|img)( \[[^\]]*\])*:?\s*$/;

for (const path of PAGES) {
  test(`${path} passes basic accessibility checks`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

    const unnamed = (await page.locator('body').ariaSnapshot()).split('\n').filter((l) => UNNAMED.test(l));
    expect(unnamed, 'controls without an accessible name').toEqual([]);

    const dom = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
        .filter((h) => (h as HTMLElement).offsetParent !== null || h.classList.contains('sr-only'))
        .map((h) => Number(h.tagName[1]));
      const skips = levels.flatMap((l, i) => (i > 0 && l > levels[i - 1] + 1 ? [`h${levels[i - 1]} → h${l}`] : []));
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
      return {
        h1: levels.filter((l) => l === 1).length,
        skips,
        duplicateIds: [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))],
        lang: document.documentElement.lang,
      };
    });
    expect(dom.h1, 'one h1 per page').toBe(1);
    expect(dom.skips, 'heading levels skipped').toEqual([]);
    expect(dom.duplicateIds, 'duplicate ids').toEqual([]);
    expect(dom.lang).toBe('en');
  });
}
