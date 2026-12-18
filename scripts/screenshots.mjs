// Full-page screenshots of every route at phone, tablet and desktop width, for before/after design reviews.
//
//   npm run dev:preview -- --port 5174     (in another terminal; or any running Lantern dev/preview server)
//   node scripts/screenshots.mjs <out-dir> [base-url]      e.g. node scripts/screenshots.mjs ../screens/before
//
// Uses the installed Google Chrome through Playwright (PW_CHANNEL=msedge for Edge). Every request outside
// the local server is blocked, so nothing reaches Solana. Files: <out-dir>/<width>-<route>.png
// WIDTHS=360,375,390,768,1024,1440,1920 picks other widths (default 375,768,1440).
/* global document -- used only inside page.evaluate(), which runs in the browser */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = process.argv[2];
const base = process.argv[3] ?? 'http://localhost:5174';
if (!out) {
  console.error('Usage: node scripts/screenshots.mjs <out-dir> [base-url]');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const ROUTES = [
  ['home', '/'],
  ['markets', '/markets'],
  ['market-trading', '/markets/sol-300-mar27'],
  ['market-funding', '/markets/btc-150k-q1'],
  ['market-resolving', '/markets/lantern-100-backers'],
  ['funding-curve', '/markets/btc-150k-q1/funding'],
  ['vaults', '/vault'],
  ['propose', '/propose'],
  ['portfolio', '/portfolio?state=connected'],
  ['leaderboard', '/leaderboard'],
  ['wallet-profile', '/wallet/E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV'],
  ['how-it-works', '/how-it-works'],
  ['not-found', '/no-such-page'],
];
const SIZES = (process.env.WIDTHS ?? '375,768,1440').split(',').map(Number).map((w) => [w, w < 768 ? 812 : w < 1440 ? 1024 : 900]);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' });
for (const [w, h] of SIZES) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 768 });
  const page = await context.newPage();
  await page.route((url) => !['localhost', '127.0.0.1'].includes(url.hostname), (r) => r.abort());
  for (const [name, route] of ROUTES) {
    await page.goto(base + route, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const file = path.join(out, `${w}-${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log(`${w}px ${route.padEnd(32)} → ${path.basename(file)}${overflow > 0 ? `  ⚠ ${overflow}px sideways overflow` : ''}`);
  }
  await context.close();
}
await browser.close();
