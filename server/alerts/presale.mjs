/**
 * The presale-buy alert: SOL sent into the presale wallet. It counts exactly what the /presale page
 * counts as a contribution (System Program transfers into the wallet, top level or inner, per sending
 * wallet; a transfer from the wallet itself is not one), and ignores anything under the minimum.
 * Pure: the presale settings, the allocation maths and the balance read come in as `deps`.
 */
import { escapeHtml, progressBar, shortAddress, site } from './format.mjs';

const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const SYSTEM_TRANSFER = 2; // SystemInstruction::Transfer { lamports: u64 }

/** One System transfer's lamports from its instruction data, or null if it's another instruction. */
function transferLamports(data, decodeBase58) {
  let bytes;
  try { bytes = decodeBase58(data ?? ''); } catch { return null; }
  if (bytes.length !== 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== SYSTEM_TRANSFER) return null;
  return view.getBigUint64(4, true);
}

/** SOL (lamports) sent into `wallet` in one Helius enhanced transaction, per sending wallet. */
export function incomingTransfers(tx, wallet, decodeBase58) {
  const out = new Map();
  const all = (tx?.instructions ?? []).flatMap((ix) => [ix, ...(ix.innerInstructions ?? [])]);
  for (const ix of all) {
    if (ix.programId !== SYSTEM_PROGRAM) continue;
    const [from, to] = ix.accounts ?? [];
    if (to !== wallet || !from || from === wallet) continue;
    const lamports = transferLamports(ix.data, decodeBase58);
    if (lamports) out.set(from, (out.get(from) ?? 0n) + lamports);
  }
  return out;
}

/** A stage's progress as the /presale page shows it: one decimal under 10%, whole percent otherwise. */
export const stagePercent = (pct) => `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.floor(pct)}%`;

/**
 * The progress lines, in the /presale page's two stages (src/lib/presale.ts presaleMilestone): toward
 * the soft cap (the initial target), then from it toward the hard cap (the extended target). `raised`
 * is the presale wallet's balance in lamports, the same number the page shows.
 */
export function presaleProgressLines(raised, p) {
  const m = p.milestone(raised);
  const sol = (l, dp = 3) => escapeHtml(p.formatSol(l, dp));
  const extended = m.stage !== 'initial';
  const lines = [
    `📊 <b>Progress:</b> ${progressBar(m.pct / 100)} ${stagePercent(m.pct)} of the ${extended ? `${sol(m.from, 0)}–${sol(m.to, 0)} SOL extended stage` : `${sol(m.to, 0)} SOL initial target`}`,
    `📈 <b>Raised:</b> ${sol(raised)} SOL`,
  ];
  if (m.stage === 'full') lines.push('✅ <b>Hard cap reached:</b> SOL sent from now on is refunded');
  else lines.push(`⚡ <b>Remaining:</b> ${sol(m.remaining)} SOL ${extended ? 'to the hard cap' : `to ${sol(m.to, 0)} SOL`}`);
  if (extended) lines.push('🎯 Initial milestone achieved');
  return lines;
}

/**
 * The alert: { kind: 'presale', html, buttons }. `raised` is null if the wallet's balance couldn't be
 * read, in which case the progress lines are left out rather than guessed.
 */
export function presaleMessage({ sender, lamports, raised, signature }, p) {
  // One transfer can't count for more than the per-wallet maximum: the estimate stops there and the
  // rest is refundable (the snapshot also applies the sender's earlier transfers and the hard cap).
  const over = p.maxLamports != null && lamports > p.maxLamports;
  const counted = over ? p.maxLamports : lamports;
  const tokens = p.allocationTokens(counted, raised ?? counted);
  const rate = p.model === 'fixed_rate' ? `at ${p.formatTokens(p.tokensPerSol)} per SOL` : 'at the current total (pro rata: it changes as more SOL comes in)';
  const lines = [
    '🔥 <b>New presale contribution: $LANTERN</b>',
    '',
    `💰 <b>Sent:</b> ${escapeHtml(p.formatSol(lamports, 4))} SOL`,
    `🪙 <b>Estimated:</b> ${escapeHtml(p.formatTokens(tokens))} $LANTERN ${rate}`,
    `👛 <b>From:</b> <code>${escapeHtml(shortAddress(sender))}</code>`,
  ];
  if (over) lines.push(`Up to ${escapeHtml(p.formatSol(p.maxLamports, 4))} SOL per wallet counts; the rest is refundable.`);
  if (raised != null) lines.push('', ...presaleProgressLines(raised, p));
  return {
    kind: 'presale',
    html: lines.join('\n'),
    buttons: [
      { text: 'Join Presale', url: `${site()}/presale` },
      { text: 'View on Solscan', url: `https://solscan.io/tx/${encodeURIComponent(signature)}` },
    ],
  };
}

/**
 * deps: { wallet, minLamports, maxLamports?, model, tokensPerSol, isLive(ms), allocationTokens, milestone(raised),
 * formatSol, formatTokens, decodeBase58, getBalance(wallet) → lamports (bigint) }.
 * Only while the presale is live at the transaction's time: SOL arriving before it opens or after it
 * closes isn't a contribution, so it isn't announced as one.
 */
export async function presaleAlerts(tx, deps) {
  const incoming = incomingTransfers(tx, deps.wallet, deps.decodeBase58);
  const buys = [...incoming].filter(([, lamports]) => lamports >= deps.minLamports);
  if (!buys.length) return [];
  const at = typeof tx.timestamp === 'number' ? tx.timestamp * 1000 : Date.now();
  if (!deps.isLive(at)) return [];
  let raised = null;
  try { raised = await deps.getBalance(deps.wallet); } catch (e) { console.warn('[alerts] presale balance read failed:', e?.message ?? e); }
  return buys.map(([sender, lamports]) => presaleMessage({ sender, lamports, raised, signature: tx.signature }, deps));
}
