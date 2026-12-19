/**
 * The presale-buy alert: SOL sent into the presale wallet. It counts exactly what the /presale page
 * counts as a contribution (System Program transfers into the wallet, top level or inner, per sending
 * wallet; a transfer from the wallet itself is not one), and ignores anything under the minimum.
 * Pure: the presale settings, the allocation maths and the balance read come in as `deps`.
 */
import { escapeHtml, fmtPercent, progressBar, shortAddress } from './format.mjs';

const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const SYSTEM_TRANSFER = 2; // SystemInstruction::Transfer { lamports: u64 }

const site = () => (process.env.SITE_URL || process.env.VITE_SITE_URL || 'https://lanternmarkets.fun').replace(/\/+$/, '');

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

const ratio = (a, b) => (b > 0n ? Number((a * 1_000_000n) / b) / 1_000_000 : 0);

/**
 * The message. `raised` is the presale wallet's balance (what the page shows as raised), or null if it
 * couldn't be read, in which case the progress line is left out rather than guessed.
 */
export function presaleMessage({ sender, lamports, raised, signature }, p) {
  // One transfer can't count for more than the per-wallet maximum: the estimate stops there and the
  // rest is refundable (the snapshot also applies the sender's earlier transfers and the hard cap).
  const over = p.maxLamports != null && lamports > p.maxLamports;
  const counted = over ? p.maxLamports : lamports;
  const tokens = p.allocationTokens(counted, raised ?? counted);
  const rate = p.model === 'fixed_rate' ? `at ${p.formatTokens(p.tokensPerSol)} per SOL` : 'at the current total (pro rata: it changes as more SOL comes in)';
  const lines = [
    '<b>New presale contribution</b>',
    `<b>${escapeHtml(p.formatSol(lamports, 4))} SOL</b> from ${escapeHtml(shortAddress(sender))}`,
    `Estimated allocation: ${escapeHtml(p.formatTokens(tokens))} $LANTERN ${rate}`,
  ];
  if (over) lines.push(`Up to ${escapeHtml(p.formatSol(p.maxLamports, 4))} SOL per wallet counts; the rest is refundable.`);
  if (raised != null) {
    const r = ratio(raised, p.hardCapLamports);
    lines.push('', `${progressBar(r)}  ${escapeHtml(p.formatSol(raised, 2))} / ${escapeHtml(p.formatSol(p.hardCapLamports, 2))} SOL — ${fmtPercent(r)}`);
    if (p.softCapLamports) {
      const cap = escapeHtml(p.formatSol(p.softCapLamports, 2));
      lines.push(raised >= p.softCapLamports ? `Soft cap of ${cap} SOL reached` : `Soft cap: ${escapeHtml(p.formatSol(raised, 2))} / ${cap} SOL`);
    }
  }
  lines.push(
    '',
    `<a href="https://solscan.io/tx/${encodeURIComponent(signature)}">View on Solscan</a>  ·  <a href="${escapeHtml(site())}/presale">Join the presale</a>`,
  );
  return lines.join('\n');
}

/**
 * deps: { wallet, minLamports, maxLamports?, hardCapLamports, softCapLamports?, model, tokensPerSol, isLive(ms), allocationTokens,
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
