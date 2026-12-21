import { expect, test } from './fixtures';

// The card at the top of /markets: four figures in equal columns, then $LANTERN milestones on their own
// full-width row. A figure's note ("Opens when a vault is fully funded"…) must wrap inside its own
// column, never run into the next one, and at laptop widths every milestone chip must be in view.
test('the figures and the milestones never overlap or clip at laptop widths, with and without activity', async ({ page, isMobile }) => {
  test.skip(isMobile, 'laptop widths only');
  for (const width of [1280, 1440]) {
    for (const query of ['', '?state=empty']) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/markets${query}`);
      const card = page.locator('.markets-overview');
      await expect(card.locator('.stat')).toHaveCount(4);
      await expect(card.locator('.stat .skeleton')).toHaveCount(0);
      if (query) await expect(card).toContainText('Opens when a vault is fully funded');

      const layout = await card.evaluate((el) => {
        const stats = [...el.querySelectorAll<HTMLElement>('.stat')].map((s) => {
          const box = s.getBoundingClientRect();
          const spill = [...s.querySelectorAll('dt, dd > *')].some((c) => {
            const r = c.getBoundingClientRect();
            return r.left < box.left - 0.5 || r.right > box.right + 0.5;
          });
          return { width: Math.round(box.width), top: Math.round(box.top), spill };
        });
        const list = el.querySelector<HTMLElement>('.milestone-list')!;
        const milestones = el.querySelector('.milestones')!.getBoundingClientRect();
        return {
          stats,
          milestonesBelow: milestones.top >= Math.max(...[...el.querySelectorAll('.stat')].map((s) => s.getBoundingClientRect().bottom)) - 0.5,
          milestonesFullWidth: Math.abs(milestones.width - el.clientWidth) < 1,
          chipsInView: list.scrollWidth <= list.clientWidth,
        };
      });
      const where = `at ${width}px${query}`;
      expect(layout.stats.map((s) => s.spill), `notes stay in their columns ${where}`).toEqual([false, false, false, false]);
      expect(new Set(layout.stats.map((s) => s.width)).size, `equal columns ${where}`).toBe(1);
      expect(new Set(layout.stats.map((s) => s.top)).size, `one row of four ${where}`).toBe(1);
      expect(layout.milestonesBelow && layout.milestonesFullWidth, `milestones on their own full-width row ${where}`).toBe(true);
      expect(layout.chipsInView, `every milestone in view ${where}`).toBe(true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, where).toBeLessThanOrEqual(0);
    }
  }
});
