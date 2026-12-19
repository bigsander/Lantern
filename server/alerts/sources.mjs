/**
 * Which alerts the webhook posts. Each source takes one Helius enhanced transaction and returns the
 * Telegram messages (HTML) it produces: new markets and vault milestones always, presale buys while
 * the presale is on and its wallet address is set (src/config/presale.ts).
 */
import { marketAlerts } from './markets.mjs';
import { presaleAlerts } from './presale.mjs';
import { fmtNumber } from './format.mjs';

/**
 * The presale-buy source, or null while there's no presale to announce. It uses the page's own
 * settings and maths (src/lib/presale.ts, loaded as TypeScript by Node's type stripping).
 */
export async function presaleSource({ decodeBase58, getBalance }) {
  const lib = await import('../../src/lib/presale.ts');
  const cfg = await import('../../src/config/presale.ts');
  if (!lib.PRESALE_ENABLED || !lib.isPresaleAddressSet()) return null;
  // Same rule as the page: settings that don't pass the checks never count as live, so nothing is announced.
  const sound = lib.configProblems().length === 0;
  if (!sound) console.warn('[alerts] presale alerts are paused: src/config/presale.ts has problems:', lib.configProblems().join('; '));
  const deps = {
    wallet: lib.PRESALE_WALLET_ADDRESS,
    minLamports: lib.MIN_LAMPORTS,
    maxLamports: lib.MAX_LAMPORTS,
    hardCapLamports: lib.HARD_CAP_LAMPORTS,
    softCapLamports: lib.SOFT_CAP_LAMPORTS,
    model: lib.PRESALE_MODEL,
    tokensPerSol: cfg.TOKENS_PER_SOL,
    isLive: (ms) => sound && lib.presaleStatus(ms) === 'live',
    allocationTokens: (lamports, total) => lib.allocationTokens(lamports, total),
    formatSol: (lamports, decimals) => lib.formatSol(lamports, decimals),
    formatTokens: (n) => fmtNumber(Math.floor(n)),
    decodeBase58,
    getBalance,
  };
  return (tx) => presaleAlerts(tx, deps);
}

export async function alertSources() {
  const chain = await import('../market.mjs');
  const anchor = await import('@coral-xyz/anchor');
  const decodeBase58 = (s) => anchor.utils.bytes.bs58.decode(s);
  const deps = {
    programId: chain.programIdString(),
    decodeBase58,
    programEvents: chain.programEvents,
    getMarketAt: chain.getMarketAt,
  };
  const sources = [(tx) => marketAlerts(tx, deps)];
  // Kept apart so a problem loading the presale settings can't stop the market alerts.
  try {
    const presale = await presaleSource({ decodeBase58, getBalance: chain.getLamports });
    if (presale) sources.push(presale);
  } catch (e) {
    console.error('[alerts] presale alerts are off: the presale settings did not load:', e?.message ?? e);
  }
  return sources;
}
