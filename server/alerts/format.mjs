/**
 * Pure helpers for the Telegram alerts: HTML escaping, number formats, the progress bar and the
 * stateless funding-milestone check. No I/O here, so it's all unit-tested (tests/alerts).
 */

/** Text for Telegram's HTML parse mode: &, < and > escaped (and " for use inside attributes). */
export function escapeHtml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The site's address for links: SITE_URL (or VITE_SITE_URL), else lanternmarkets.fun. */
export const site = () => (process.env.SITE_URL || process.env.VITE_SITE_URL || 'https://lanternmarkets.fun').replace(/\/+$/, '');

/** "AbCd…WxYz" for a base58 address. */
export const shortAddress = (a) => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : String(a ?? ''));

/** 1234.5 → "1,234.50" (decimals 2) or "1,235" (decimals 0). */
export const fmtNumber = (n, decimals = 0) =>
  Number(n).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** A funding ratio as a percent: one decimal under 10% (and above 99%), whole percent otherwise, rounded down so it never shows 100% early. */
export function fmtPercent(ratio) {
  const pct = ratio * 100;
  if (pct >= 100) return '100%';
  if (pct > 99) return `${Math.floor(pct * 10) / 10}%`;
  return pct > 0 && pct < 10 ? `${pct.toFixed(1)}%` : `${Math.floor(pct)}%`;
}

/** A text progress bar: ▰▰▰▰▰▰▱▱▱▱ for 0.6 (10 cells by default; anything above 0 shows one cell). */
export function progressBar(ratio, cells = 10) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = clamped > 0 ? Math.max(1, Math.floor(clamped * cells)) : 0;
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled);
}

/** Funding milestones that get an alert, as fractions of the vault target. */
export const FUNDING_THRESHOLDS = [0.75, 0.9, 1];

/**
 * Stateless milestone detection: which threshold one deposit crossed, given the vault's total before
 * and after it (prev = after − deposit, never below 0). Returns the highest threshold crossed, or null.
 * Amounts in any unit, compared exactly with integers when they're integers (micro-USDC from events).
 */
export function crossedThreshold(prevRaised, raised, target, thresholds = FUNDING_THRESHOLDS) {
  if (!(target > 0) || !(raised > prevRaised)) return null;
  const prev = Math.max(0, prevRaised);
  let hit = null;
  for (const t of thresholds) {
    const line = t * target;
    if (prev < line && raised >= line) hit = hit == null || t > hit ? t : hit;
  }
  return hit;
}

/**
 * Price of the next vault share on Lantern's funding curve, in USDC: p(s) = 1 + 2·D·s / S² with
 * D = T − S (the formula shown on the app's funding curve page). s: shares sold, S: shares at the
 * target, T: target in USDC.
 */
export function curvePrice(sold, supplyAtTarget, target) {
  if (!(supplyAtTarget > 0)) return 1;
  return 1 + (2 * (target - supplyAtTarget) * sold) / (supplyAtTarget * supplyAtTarget);
}

/**
 * The same price from the USDC raised instead of the shares sold: with C = s + D·s²/S² (USDC raised at
 * supply s), p² = 1 + 4·D·C/S². Lets an alert use the vault total in the Funded event itself, so the
 * price is the one right after that deposit even if more land before the webhook runs.
 */
export function curvePriceAtRaised(raised, supplyAtTarget, target) {
  if (!(supplyAtTarget > 0)) return 1;
  return Math.sqrt(1 + (4 * (target - supplyAtTarget) * Math.max(0, raised)) / (supplyAtTarget * supplyAtTarget));
}
