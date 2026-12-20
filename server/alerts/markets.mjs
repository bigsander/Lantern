/**
 * Lantern market alerts from Helius Enhanced Transaction webhooks:
 *   - a new market proposed (propose_market)
 *   - a vault crossing 75% or 90% of its target, or filling up so trading opens (fund)
 *   - a vault deposit or a Yes/No trade of at least MIN_ALERT_USDC (default 10 USDC) (fund, buy, sell)
 *
 * The webhook payload says which program instructions ran; for the ones that matter this reads the
 * transaction's own Lantern events from its logs (MarketProposed, Funded) and the market account, so
 * every number matches the program. A deposit that crosses a milestone gets the milestone alert only.
 * Milestones are stateless: the Funded event carries the vault total
 * after the deposit and the deposit itself, so before = after − deposit, with no database.
 */
import { escapeHtml, fmtNumber, fmtPercent, progressBar, crossedThreshold, curvePrice, curvePriceAtRaised, shortAddress, site } from './format.mjs';

/** Instruction discriminators from idl/lantern.json (the first 8 bytes of an instruction's data). */
const IX = {
  propose_market: [39, 201, 255, 2, 194, 181, 58, 105],
  fund: [218, 188, 111, 221, 152, 113, 174, 7],
  buy: [102, 6, 61, 18, 1, 218, 235, 234],
  sell: [51, 230, 133, 164, 1, 127, 131, 173],
};

const micro = (bn) => Number(BigInt(bn.toString()));
const usdc = (bn) => micro(bn) / 1e6;
const utc = (sec) => new Date(sec * 1000).toUTCString().replace(/:\d\d GMT$/, ' UTC');
const variant = (v) => (v && typeof v === 'object' ? Object.keys(v)[0] : String(v ?? '')).toLowerCase();
const solscanTx = (sig) => ({ text: 'View on Solscan', url: `https://solscan.io/tx/${encodeURIComponent(sig)}` });
const alert = (lines, buttons) => ({ kind: 'markets', html: lines.join('\n'), buttons });

/** The smallest deposit or trade that gets its own alert, in USDC: MIN_ALERT_USDC, default 10. */
export function minAlertUsdc() {
  const raw = (process.env.MIN_ALERT_USDC ?? '').trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) && v >= 0 ? v : 10;
}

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

export function proposalMessage(m, proposer, signature) {
  const url = `${site()}/markets/${m.slug}`;
  const next = curvePrice(m.lpSupply, m.supplyAtTarget, m.target);
  return alert([
    '🆕 <b>New market proposed</b>',
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `Vault target: ${fmtNumber(m.target)} USDC`,
    `Vault shares start at 1.000 USDC${m.lpSupply > 0 ? ` (next share now ${next.toFixed(3)} USDC)` : ''}`,
    `Trading opens at Yes ${Math.round(m.yesPriceBps / 100)}¢ once the vault is full`,
    `Funding ends ${escapeHtml(utc(m.fundingDeadline))}`,
    `Proposed by <code>${escapeHtml(shortAddress(proposer))}</code>`,
  ], [{ text: 'Back this market', url }, ...(signature ? [solscanTx(signature)] : [])]);
}

export function milestoneMessage(m, threshold, raised, signature) {
  const url = `${site()}/markets/${m.slug}`;
  const tx = signature ? [solscanTx(signature)] : [];
  const ratio = raised / m.target;
  if (threshold >= 1)
    return alert([
      '✅ <b>Vault funded: trading is live</b>',
      `<b>${escapeHtml(m.question)}</b>`,
      '',
      `${fmtNumber(m.target)} USDC raised. Yes and No can be traded now.`,
    ], [{ text: 'Trade Yes or No', url }, ...tx]);
  const left = Math.max(0, m.target - raised);
  return alert([
    `⏳ <b>Almost funded: ${fmtPercent(ratio)}</b>`,
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `${progressBar(ratio)}  ${fmtNumber(raised)} / ${fmtNumber(m.target)} USDC`,
    `${fmtNumber(left, 2)} USDC left until trading opens`,
    `Next vault share: ${curvePriceAtRaised(raised, m.supplyAtTarget, m.target).toFixed(3)} USDC`,
  ], [{ text: 'Back the vault', url }, ...tx]);
}

/** A vault deposit that didn't cross a milestone: the amount, where the vault stands, the backer. */
export function depositMessage(m, { backer, cost, raised }, signature) {
  const ratio = raised / m.target;
  return alert([
    '💧 <b>Vault backed</b>',
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `💵 <b>Deposit:</b> ${fmtNumber(cost, 2)} USDC`,
    `📊 ${progressBar(ratio)}  ${fmtNumber(raised)} / ${fmtNumber(m.target)} USDC (${fmtPercent(ratio)})`,
    `👛 <b>Backer:</b> <code>${escapeHtml(shortAddress(backer))}</code>`,
  ], [{ text: 'Back the vault', url: `${site()}/markets/${m.slug}` }, solscanTx(signature)]);
}

/**
 * A Yes/No trade, from the program's Traded event: on a buy `usdc` is what the trader paid (fee
 * included), on a sell what they received. The Yes price after it comes from the event's reserves.
 */
export function tradeMessage(m, e, signature) {
  const side = variant(e.side) === 'no' ? 'No' : 'Yes';
  const yes = micro(e.yes_reserve);
  const no = micro(e.no_reserve);
  const yesPrice = yes + no > 0 ? no / (yes + no) : null;
  return alert([
    `⚡ <b>${side} ${e.is_buy ? 'bought' : 'sold'}</b>`,
    `<b>${escapeHtml(m.question)}</b>`,
    '',
    `💵 <b>${e.is_buy ? 'Paid' : 'Received'}:</b> ${fmtNumber(usdc(e.usdc), 2)} USDC`,
    ...(yesPrice == null ? [] : [`📊 <b>Odds now:</b> Yes ${Math.round(yesPrice * 100)}¢ · No ${100 - Math.round(yesPrice * 100)}¢`]),
    `👛 <b>Trader:</b> <code>${escapeHtml(shortAddress(e.trader.toString()))}</code>`,
  ], [{ text: 'Trade on Lantern', url: `${site()}/markets/${m.slug}` }, solscanTx(signature)]);
}

/**
 * Alerts for one enhanced transaction. `deps` supplies the chain reads (server/market.mjs in
 * production, stubs in tests): programId, decodeBase58, programEvents(signature), getMarketAt(address),
 * and optionally minAlertUsdc (default: MIN_ALERT_USDC).
 */
export async function marketAlerts(tx, deps) {
  const kinds = lanternInstructionKinds(tx, deps.programId, deps.decodeBase58);
  if (!kinds.size) return [];
  const events = await deps.programEvents(tx.signature);
  if (!events) throw new Error(`transaction ${tx.signature} isn't available from the RPC yet`);
  const out = [];
  const min = deps.minAlertUsdc ?? minAlertUsdc();
  const markets = new Map();
  const market = async (address) => {
    if (!markets.has(address)) markets.set(address, await deps.getMarketAt(address));
    return markets.get(address);
  };
  for (const e of events) {
    if (e.name === 'MarketProposed') {
      const m = await market(e.data.market.toString());
      if (m) out.push(proposalMessage(m, e.data.proposer.toString(), tx.signature));
    }
    if (e.name === 'Funded') {
      const raised = micro(e.data.raised);
      const prev = Math.max(0, raised - micro(e.data.cost));
      const m = await market(e.data.market.toString());
      if (!m) continue;
      const target = Math.round(m.target * 1e6);
      const t = crossedThreshold(prev, raised, target);
      if (t != null) out.push(milestoneMessage(m, t, usdc(e.data.raised), tx.signature));
      else if (usdc(e.data.cost) >= min) out.push(depositMessage(m, { backer: e.data.backer.toString(), cost: usdc(e.data.cost), raised: usdc(e.data.raised) }, tx.signature));
    }
    if (e.name === 'Traded' && usdc(e.data.usdc) >= min) {
      const m = await market(e.data.market.toString());
      if (m) out.push(tradeMessage(m, e.data, tx.signature));
    }
  }
  return out;
}
