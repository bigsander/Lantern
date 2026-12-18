/**
 * Which alerts the webhook posts. Each source takes one Helius enhanced transaction and returns the
 * Telegram messages (HTML) it produces. The presale-buy alert joins this list with the presale itself
 * (branch presale-wip), so it can't go live before the presale page does.
 */
import { marketAlerts } from './markets.mjs';

export async function alertSources() {
  const chain = await import('../market.mjs');
  const anchor = await import('@coral-xyz/anchor');
  const deps = {
    programId: chain.programIdString(),
    decodeBase58: (s) => anchor.utils.bytes.bs58.decode(s),
    programEvents: chain.programEvents,
    getMarketAt: chain.getMarketAt,
  };
  return [(tx) => marketAlerts(tx, deps)];
}
