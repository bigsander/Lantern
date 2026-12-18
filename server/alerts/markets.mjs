/**
 * Lantern market alerts from Helius Enhanced Transaction webhooks:
 *   - a new market proposed (propose_market)
 *   - a vault crossing 75% or 90% of its target, or filling up so trading opens (fund)
 *
 * The webhook payload says which program instructions ran; for the ones that matter this reads the
 * transaction's own Lantern events from its logs (MarketProposed, Funded) and the market account, so
 * every number matches the program. Milestones are stateless: the Funded event carries the vault total
 * after the deposit and the deposit itself, so before = after − deposit, with no database.
 */
import { escapeHtml, fmtNumber, fmtPercent, progressBar, crossedThreshold, curvePrice, curvePriceAtRaised, shortAddress } from './format.mjs';

/** Instruction discriminators from idl/lantern.json (the first 8 bytes of an instruction's data). */
const IX = {
  propose_market: [39, 201, 255, 2, 194, 181, 58, 105],
  fund: [218, 188, 111, 221, 152, 113, 174, 7],
};

const site = () => (process.env.SITE_URL || process.env.VITE_SITE_URL || 'https://lanternmarkets.fun').replace(/\/$/, '');
const micro = (bn) => Number(BigInt(bn.toString()));
const usdc = (bn) => micro(bn) / 1e6;
const utc = (sec) => new Date(sec * 1000).toUTCString().replace(/:\d\d GMT$/, ' UTC');

/** The Lantern instructions in an enhanced transaction (top level and inner), by name. */
export function lanternInstructionKinds(tx, programId, decodeBase58) {
  const all = [];
  for (const ix of tx?.instructions ?? []) {
    all.push(ix);
    for (const inner of ix.innerInstructions ?? []) all.push(inner);
  }
  const kinds = new Set();
  for (const ix of all) {
    if (ix.programId !== programId || !ix.data) continue;
    let bytes;
    try {
      bytes = decodeBase58(ix.data);
    } catch {
      continue;
    }
    for (const [name, disc] of Object.entries(IX)) if (disc.every((b, i) => bytes[i] === b)) kinds.add(name);
  }
  return kinds;
}

export function proposalMessage(m, proposer) {
  const url = `${site()}/markets/${m.slug}`;
  const next = curvePrice(m.lpSupply, m.supplyAtTarget, m.target);
  return [
    '<b>New market proposed</b>',
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `Vault target: ${fmtNumber(m.target)} USDC`,
    `Vault shares start at 1.000 USDC${m.lpSupply > 0 ? ` (next share now ${next.toFixed(3)} USDC)` : ''}`,
    `Trading opens at Yes ${Math.round(m.yesPriceBps / 100)}¢ once the vault is full`,
    `Funding ends ${escapeHtml(utc(m.fundingDeadline))}`,
    `Proposed by ${escapeHtml(shortAddress(proposer))}`,
    '',
    `<a href="${escapeHtml(url)}">Back this market on Lantern</a>`,
  ].join('\n');
}

export function milestoneMessage(m, threshold, raised) {
  const url = `${site()}/markets/${m.slug}`;
  const ratio = raised / m.target;
  if (threshold >= 1)
    return [
      '<b>Vault funded: trading is live</b>',
      `<b>${escapeHtml(m.question)}</b>`,
      '',
      `${fmtNumber(m.target)} USDC raised. Yes and No can be traded now.`,
      '',
      `<a href="${escapeHtml(url)}">Trade Yes or No on Lantern</a>`,
    ].join('\n');
  const left = Math.max(0, m.target - raised);
  return [
    `<b>Almost funded: ${fmtPercent(ratio)}</b>`,
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `${progressBar(ratio)}  ${fmtNumber(raised)} / ${fmtNumber(m.target)} USDC`,
    `${fmtNumber(left, 2)} USDC left until trading opens`,
    `Next vault share: ${curvePriceAtRaised(raised, m.supplyAtTarget, m.target).toFixed(3)} USDC`,
    '',
    `<a href="${escapeHtml(url)}">Back the vault on Lantern</a>`,
  ].join('\n');
}

/**
 * Alerts for one enhanced transaction. `deps` supplies the chain reads (server/market.mjs in
 * production, stubs in tests): programId, decodeBase58, programEvents(signature), getMarketAt(address).
 */
export async function marketAlerts(tx, deps) {
  const kinds = lanternInstructionKinds(tx, deps.programId, deps.decodeBase58);
  if (!kinds.size) return [];
  const events = await deps.programEvents(tx.signature);
  if (!events) throw new Error(`transaction ${tx.signature} isn't available from the RPC yet`);
  const out = [];
  const markets = new Map();
  const market = async (address) => {
    if (!markets.has(address)) markets.set(address, await deps.getMarketAt(address));
    return markets.get(address);
  };
  for (const e of events) {
    if (e.name === 'MarketProposed') {
      const m = await market(e.data.market.toString());
      if (m) out.push(proposalMessage(m, e.data.proposer.toString()));
    }
    if (e.name === 'Funded') {
      const raised = micro(e.data.raised);
      const prev = Math.max(0, raised - micro(e.data.cost));
      const m = await market(e.data.market.toString());
      if (!m) continue;
      const target = Math.round(m.target * 1e6);
      const t = crossedThreshold(prev, raised, target);
      if (t != null) out.push(milestoneMessage(m, t, usdc(e.data.raised)));
    }
  }
  return out;
}
