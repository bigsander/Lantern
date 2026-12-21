import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, CheckCircle2, Info } from 'lucide-react';
import type { Market, OutcomeLabel } from '../data/types';
import { DEVNET_PROGRAM_ID, IS_DEVNET, IS_MAINNET, PROGRAM_ID, SIMULATED_TX, USDC_LABEL } from '../config';
import { buy as quoteBuy, curveBuy, lpClaim, redeemValue, sell as quoteSell, type Outcome } from '../protocol/math';
import { IX_ACCOUNTS } from '../protocol/ledger';
import { toUsdc } from '../protocol/indexer';
import { chain } from '../protocol/chain';
import { ledgerOf } from '../protocol/store';
import { fmtCents, fmtDate, fmtDuration, fmtPct, fmtShares, fmtSigned, fmtUsdc, relTime } from '../lib/format';
import { useTx } from '../lib/tx';
import { useLanternWallet, type LanternWallet } from '../wallet/WalletContext';
import { Icon } from './Icon';
import { RelTime } from './RelTime';
import { SegmentedControl, WalletAction } from './ui';
import { WalletButton } from './shell';
import { EarlyLpStatus } from './EarlyLpStatus';
import { sendGhostDeposit } from '../lib/ghostTransfer';

const PREVIEW_NOTE = SIMULATED_TX ? ' Preview only: nothing was sent on-chain.' : '';
/** Slippage tolerance on every quote: the transaction fails instead of filling more than 1 % worse. */
const SLIPPAGE_BPS = 100n;
const UNIT_LABEL = USDC_LABEL;
/** What to do about a low balance, per network. */
const TOP_UP = SIMULATED_TX ? '' : IS_DEVNET ? ' or get more from your wallet menu' : ' or add USDC to your wallet';
/** Mainnet: where to learn how to get USDC on Solana (How it works, Getting started). */
const USDC_HELP = IS_MAINNET ? <> <Link to="/how-it-works#get-started">How to get USDC</Link></> : null;

/** "12.5" → 12_500_000n (6 decimals). Empty or invalid → 0n. */
export function parseUnits(s: string): bigint {
  const m = /^(\d*)(?:\.(\d{0,6}))?\d*$/.exec(s.trim());
  if (!m || (!m[1] && !m[2])) return 0n;
  return BigInt(m[1] || '0') * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0');
}
/** Quick amounts for USDC inputs: they only fill the box. */
const QUICK_USDC = ['10', '25', '50', '100'];
const minOut = (v: bigint) => (v * (10_000n - SLIPPAGE_BPS)) / 10_000n;
const label = (side: 'yes' | 'no') => (side === 'yes' ? 'Yes' : 'No');
const outcomeName = (o?: OutcomeLabel) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

function AmountInput({ label: text, unit, value, onChange, max, hint, quick }: {
  label: string; unit: string; value: string; onChange: (v: string) => void; max?: number | null; hint?: string; quick?: string[];
}) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-row">
        <label htmlFor={id}>{text}</label>
        {max != null && max > 0 && (
          <button type="button" className="link-btn" onClick={() => onChange(String(Math.floor(max * 100) / 100))}>
            Max {fmtShares(max)}
          </button>
        )}
      </div>
      <div className="amount-input">
        <input id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))} />
        <span className="amount-unit">{unit}</span>
      </div>
      {quick && (
        <div className="quick-amounts" role="group" aria-label="Quick picks">
          {quick.map((q) => (
            <button key={q} type="button" className="btn btn-secondary btn-sm" aria-pressed={value === q} onClick={() => onChange(q)}>{q} {unit}</button>
          ))}
        </div>
      )}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

function QuoteRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="quote">
      {rows.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>
      ))}
    </dl>
  );
}

function Done({ text, onReset, resetLabel = 'Make another' }: { text: string; onReset?: () => void; resetLabel?: string }) {
  return (
    <div className="panel-done" role="status">
      <Icon as={CheckCircle2} size="lg" />
      <p>{text}</p>
      {onReset && <button type="button" className="btn btn-secondary btn-block" onClick={onReset}>{resetLabel}</button>}
    </div>
  );
}

/** The instruction this action signs: program, accounts and arguments. */
export function TxDetails({ name, args }: { name: string; args: [string, string][] }) {
  return (
    <details className="tx-details">
      <summary>What you’ll sign</summary>
      <dl>
        <div><dt>Program</dt><dd className="mono">{PROGRAM_ID ?? (IS_DEVNET && DEVNET_PROGRAM_ID ? `${DEVNET_PROGRAM_ID} (devnet)` : 'lantern (not deployed yet)')}</dd></div>
        <div><dt>Instruction</dt><dd className="mono">{name}</dd></div>
        {args.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>
        ))}
        <div><dt>Accounts</dt><dd className="mono tx-accounts">{IX_ACCOUNTS[name].join(', ')}</dd></div>
      </dl>
    </details>
  );
}

/** Balance line under the amount input, including when it couldn't be read. */
function balanceHint(w: LanternWallet) {
  if (w.status !== 'connected') return undefined;
  if (w.balanceError) return 'Couldn’t read your USDC balance. Reconnect your wallet to check it.';
  return w.usdc != null ? `Balance ${fmtUsdc(w.usdc, 2)} ${UNIT_LABEL}` : undefined;
}

function useHoldings(m: Market) {
  const w = useLanternWallet();
  // A sample market's holdings live in the sample world, where no real wallet holds anything.
  const l = ledgerOf(m);
  const s = w.address ? l.shares(m.acct.id, w.address) : { yes: 0n, no: 0n };
  const lp = w.address ? l.lp(m.acct.id, w.address) : null;
  return { w, yes: s.yes, no: s.no, lp };
}

/* ───────────────────────────── Trade ───────────────────────────── */

type TradeMode = 'buy' | 'sell' | 'pairs';

export function TradePanel({ m }: { m: Market }) {
  const { w, yes, no } = useHoldings(m);
  const tx = useTx();
  const [mode, setMode] = useState<TradeMode>('buy');
  const [side, setSide] = useState<'yes' | 'no'>('yes');
  const [pairMode, setPairMode] = useState<'mint' | 'merge'>('mint');
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const isGhost = Boolean(m.ghost);
  const ghostAsset = m.ghostAsset ?? 'USDC';

  const a = m.acct;
  const pool = { yes: a.yesReserve, no: a.noReserve };
  const units = parseUnits(amount);
  const n = toUsdc(units);
  const held = side === 'yes' ? yes : no;
  const fee = `Fee (${fmtPct(m.feeRate, 1)})`;
  // The backers' part of the fee, from this market's own account (the rest goes to the protocol).
  const lpShare = Number(a.lpFeeShareBps) / 10_000;

  let rows: [string, ReactNode][] = [];
  let reason: string | null = null;
  let hint: ReactNode = null;
  let run: (() => Promise<string>) | null = null;
  let actionLabel = '';
  let note: ReactNode = null;
  let ixName = 'buy';
  let ixArgs: [string, string][] = [];

  if (mode === 'buy') {
    let q: ReturnType<typeof quoteBuy> | null = null;
    try {
      q = units > 0n ? quoteBuy(pool, side, units, a.feeBps) : null;
    } catch {
      q = null;
    }
    const after = q ? (side === 'yes' ? Number(q.pool.no) / Number(q.pool.yes + q.pool.no) : Number(q.pool.yes) / Number(q.pool.yes + q.pool.no)) : null;
    const shares = q ? toUsdc(q.shares) : 0;
    rows = [
      ['Price now', fmtCents(side === 'yes' ? m.yesPrice : 1 - m.yesPrice)],
      ['Average price', q ? fmtCents(n / shares) : '–'],
      ['Shares', q ? fmtShares(shares) : '–'],
      [fee, q ? `${fmtUsdc(toUsdc(q.fee), 2)} USDC` : '–'],
      [`${label(side)} price after`, after != null ? fmtCents(after) : '–'],
      [`Pays if ${label(side)} wins`, q ? `${fmtUsdc(shares, 2)} USDC` : '–'],
      [`Profit if ${label(side)} wins`, q ? `${fmtSigned(shares - n)} USDC` : '–'],
    ];
    if (!units) reason = 'Enter an amount';
    else if (!q) {
      reason = 'Amount too small';
      hint = 'After the fee this buys nothing. Enter a larger amount.';
    } else if (w.usdc != null && n > w.usdc) {
      reason = 'Not enough USDC';
      hint = <>You have {fmtUsdc(w.usdc, 2)} {UNIT_LABEL}. Lower the amount{TOP_UP}.{USDC_HELP}</>;
    }
    if (q) {
      // The payout row is a possibility, never a promise: say so where the number is.
      note = <>Not guaranteed: these shares pay only if {label(side)} wins, and nothing if {label(side === 'yes' ? 'no' : 'yes')} wins. The price can move before your order lands.</>;
      const min = minOut(q.shares);
      ixArgs = [['side', side], ['amount_in', units.toString()], ['min_shares_out', min.toString()]];
      run = async () => {
        if (isGhost) {
          await sendGhostDeposit({ ghostId: m.id, amount: n, asset: ghostAsset, side });
          return `Bought ${fmtShares(shares)} ${label(side)} shares for ${fmtUsdc(n, 2)} ${ghostAsset}`;
        }
        const r = await chain.buy(m.num, w.address!, side, units, min);
        return `Bought ${fmtShares(toUsdc(r.shares))} ${label(side)} shares for ${fmtUsdc(n, 2)} USDC`;
      };
    }
    actionLabel = `Buy ${label(side)}`;
  } else if (mode === 'sell') {
    let q: ReturnType<typeof quoteSell> | null = null;
    try {
      q = units > 0n && units <= held ? quoteSell(pool, side, units, a.feeBps) : null;
    } catch {
      q = null;
    }
    rows = [
      ['Price now', fmtCents(side === 'yes' ? m.yesPrice : 1 - m.yesPrice)],
      ['You hold', `${fmtShares(toUsdc(held))} ${label(side)}`],
      [fee, q ? `${fmtUsdc(toUsdc(q.fee), 2)} USDC` : '–'],
      ['You receive', q ? `${fmtUsdc(toUsdc(q.amountOut), 2)} USDC` : '–'],
    ];
    ixName = 'sell';
    if (w.status === 'connected' && held === 0n) {
      reason = 'No shares to sell';
      hint = `You don’t hold ${label(side)} shares in this market. Switch outcome if you hold the other side, or switch to Buy.`;
    } else if (!units) reason = 'Enter shares to sell';
    else if (units > held) {
      reason = 'More than you hold';
      hint = `You hold ${fmtShares(toUsdc(held))} ${label(side)} shares. Lower the amount or press Max.`;
    }
    if (q && !reason) {
      const min = minOut(q.amountOut);
      ixArgs = [['side', side], ['shares_in', units.toString()], ['min_amount_out', min.toString()]];
      run = async () => {
        const r = await chain.sell(m.num, w.address!, side, units, min);
        return `Sold ${fmtShares(n)} ${label(side)} shares for ${fmtUsdc(toUsdc(r.amountOut), 2)} USDC`;
      };
    }
    actionLabel = `Sell ${label(side)}`;
  } else {
    const pairs = yes < no ? yes : no;
    ixName = pairMode === 'mint' ? 'mint_pair' : 'merge_pair';
    ixArgs = [['amount', units.toString()]];
    rows = pairMode === 'mint'
      ? [['You pay', units ? `${fmtUsdc(n, 2)} USDC` : '–'], ['You get', units ? `${fmtShares(n)} Yes + ${fmtShares(n)} No` : '–'], ['Fee', 'None']]
      : [['You return', units ? `${fmtShares(n)} Yes + ${fmtShares(n)} No` : '–'], ['You get', units ? `${fmtUsdc(n, 2)} USDC` : '–'], ['Pairs you hold', fmtShares(toUsdc(pairs))]];
    if (!units) reason = 'Enter an amount';
    else if (pairMode === 'mint' && w.usdc != null && n > w.usdc) {
      reason = 'Not enough USDC';
      hint = <>You have {fmtUsdc(w.usdc, 2)} {UNIT_LABEL}. Lower the amount{TOP_UP}.{USDC_HELP}</>;
    } else if (pairMode === 'merge' && units > pairs) {
      reason = pairs ? 'More pairs than you hold' : 'No pairs to merge';
      hint = `Merging needs one Yes and one No for each USDC. You hold ${fmtShares(toUsdc(yes))} Yes and ${fmtShares(toUsdc(no))} No.`;
    }
    run = async () => {
      if (pairMode === 'mint') await chain.mintPair(m.num, w.address!, units);
      else await chain.mergePair(m.num, w.address!, units);
      return pairMode === 'mint' ? `Minted ${fmtShares(n)} Yes + No pairs for ${fmtUsdc(n, 2)} USDC` : `Merged ${fmtShares(n)} pairs back into ${fmtUsdc(n, 2)} USDC`;
    };
    actionLabel = pairMode === 'mint' ? 'Mint pairs' : 'Merge pairs';
  }

  const submit = async () => {
    if (!run) return;
    const text = await tx.run({ label: actionLabel + (units ? ` · ${fmtShares(n)}` : ''), exec: run, action: mode === 'pairs' ? pairMode : mode, market: m.id });
    if (!text) return;
    setDone(`${text}.${PREVIEW_NOTE}`);
    setAmount('');
  };

  return (
    <section className="panel" aria-labelledby="trade-title">
      <h2 id="trade-title" className="panel-title">Trade</h2>
      {done ? <Done text={done} onReset={() => setDone(null)} /> : (
        <>
          <SegmentedControl label="Buy, sell or pairs" value={mode} onChange={(v) => { setMode(v); setAmount(''); }}
            options={[{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }, { value: 'pairs', label: 'Pairs' }]} />
          {mode === 'pairs' ? (
            <>
              <SegmentedControl label="Mint or merge" value={pairMode} onChange={(v) => { setPairMode(v); setAmount(''); }}
                options={[{ value: 'mint', label: 'Mint' }, { value: 'merge', label: 'Merge' }]} />
              <p className="panel-lede">{pairMode === 'mint' ? '1 USDC always mints 1 Yes + 1 No. Exactly one of them will pay 1 USDC.' : '1 Yes + 1 No always merge back into 1 USDC, any time before settlement.'}</p>
            </>
          ) : (
            <div className="outcome-pick" role="group" aria-label="Outcome">
              <button type="button" className="outcome-btn outcome-yes" aria-pressed={side === 'yes'} onClick={() => setSide('yes')}>
                <span>Yes</span><span className="mono">{fmtCents(m.yesPrice)}</span>
              </button>
              <button type="button" className="outcome-btn outcome-no" aria-pressed={side === 'no'} onClick={() => setSide('no')}>
                <span>No</span><span className="mono">{fmtCents(1 - m.yesPrice)}</span>
              </button>
            </div>
          )}
          <AmountInput
            label={mode === 'sell' ? 'Shares' : mode === 'pairs' && pairMode === 'merge' ? 'Pairs' : 'Amount'}
            unit={mode === 'sell' ? 'shares' : mode === 'pairs' && pairMode === 'merge' ? 'pairs' : isGhost && mode === 'buy' ? ghostAsset : 'USDC'}
            value={amount}
            onChange={setAmount}
            max={w.status === 'connected' ? (mode === 'sell' ? toUsdc(held) : mode === 'pairs' && pairMode === 'merge' ? toUsdc(yes < no ? yes : no) : w.usdc) : null}
            hint={mode === 'buy' || (mode === 'pairs' && pairMode === 'mint') ? balanceHint(w) : undefined}
            quick={mode === 'buy' || (mode === 'pairs' && pairMode === 'mint') ? (isGhost && mode === 'buy' && ghostAsset === 'SOL' ? ['0.1', '0.5', '1', '2'] : QUICK_USDC) : undefined}
          />
          <QuoteRows rows={rows} />
          {(mode === 'buy' || mode === 'sell') && (
            <p className="panel-hint fee-note">
              Fee: {fmtPct(m.feeRate, 1)} of each trade: {fmtPct(m.feeRate * lpShare, 1)} stays in this market’s vault for its backers and{' '}
              {fmtPct(m.feeRate * (1 - lpShare), 1)} goes to the protocol. Solana’s network fee is separate, paid in SOL; your wallet shows it before you approve.
            </p>
          )}
          {note && <p className="panel-hint quote-note">{note}</p>}
          <WalletAction label={actionLabel} tone={mode === 'pairs' ? 'primary' : side} onClick={submit} disabledReason={reason} hint={hint} busy={tx.busy} />
          {w.status === 'connected' && (yes > 0n || no > 0n) && (
            <p className="panel-hint">You hold <b className="mono">{fmtShares(toUsdc(yes))}</b> Yes and <b className="mono">{fmtShares(toUsdc(no))}</b> No.</p>
          )}
          <TxDetails name={ixName} args={ixArgs} />
          <p className="panel-hint"><Icon as={Info} /> The vault takes the other side of every trade. Every Yes + No pair is backed by 1 USDC, so each winning share pays exactly 1 USDC. Orders fail instead of filling more than 1% worse than quoted.</p>
        </>
      )}
    </section>
  );
}

/* ───────────────────────────── Fund ───────────────────────────── */

export function FundPanel({ m, showCurveLink = true }: { m: Market; showCurveLink?: boolean }) {
  const { w, lp } = useHoldings(m);
  const tx = useTx();
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const isGhost = Boolean(m.ghost);
  const ghostAsset = m.ghostAsset ?? 'USDC';
  const a = m.acct;
  const typed = parseUnits(amount);
  // Exact USDC left to the target. Curve costs aren't round, so "what's left" can be a few
  // millionths more than the cents shown: an amount within a cent of filling the vault fills it.
  // (The program charges only what reaching the target costs, so offering a little more is safe.)
  const leftRaw = a.target > a.raised ? a.target - a.raised : 0n;
  const lpShare = Number(a.lpFeeShareBps) / 10_000;
  const units = typed > 0n && typed < leftRaw && leftRaw - typed <= 10_000n ? leftRaw : typed;
  const n = toUsdc(typed);
  const left = toUsdc(leftRaw);
  const now = ledgerOf(m).now();
  const expired = now >= a.fundingDeadline;

  let q: ReturnType<typeof curveBuy> | null = null;
  try {
    q = units > 0n ? curveBuy(a, a.lpSupply, units) : null;
  } catch {
    q = null;
  }

  if (expired) {
    const close = async () => {
      const text = await tx.run({ label: 'Close this funding round', action: 'cancel_funding', market: m.id, exec: async () => { await chain.cancelUnfunded(m.num, w.address!); return 'Closed the funding round. Backers can now withdraw in full'; } });
      if (text) setDone(`${text}.${PREVIEW_NOTE}`);
    };
    return (
      <section className="panel" aria-labelledby="fund-title">
        <h2 id="fund-title" className="panel-title">Funding ended</h2>
        {done ? <Done text={done} /> : (
          <>
            <p className="panel-lede">This vault didn’t reach {fmtUsdc(m.fundingTarget)} USDC by its deadline. Anyone can close the round; then every backer withdraws exactly what they paid and the proposer gets the bond back.</p>
            <WalletAction label="Close funding round" onClick={close} busy={tx.busy} />
            <TxDetails name="cancel_unfunded" args={[]} />
          </>
        )}
      </section>
    );
  }

  let reason: string | null = null;
  let hint: ReactNode = null;
  if (!units) reason = 'Enter an amount';
  else if (!isGhost && n < 1 && units < leftRaw) {
    reason = 'Minimum is 1 USDC';
    hint = 'Enter at least 1 USDC.';
  } else if (isGhost && ghostAsset === 'SOL' && n < 0.01) {
    reason = 'Minimum is 0.01 SOL';
    hint = 'Enter at least 0.01 SOL.';
  } else if (isGhost && ghostAsset === 'SOL' && w.sol != null && n > w.sol) {
    reason = 'Not enough SOL';
    hint = `You have ${w.sol.toFixed(3)} SOL.`;
  } else if ((!isGhost || ghostAsset === 'USDC') && w.usdc != null && Math.min(n, left) > w.usdc) {
    reason = 'Not enough USDC';
    hint = <>You have {fmtUsdc(w.usdc, 2)} {UNIT_LABEL}. Lower the amount{TOP_UP}.{USDC_HELP}</>;
  } else if (!isGhost && (!q || q.shares === 0n)) reason = 'Amount too small';

  const shares = q ? toUsdc(q.shares) : 0;
  const cost = q ? toUsdc(q.cost) : 0;
  const min = q ? minOut(q.shares) : 0n;

  const submit = async () => {
    if (!isGhost && !q) return;
    const text = await tx.run({
      label: `Fund this vault with ${fmtUsdc(isGhost ? n : cost, 2)} ${isGhost ? ghostAsset : 'USDC'}`,
      action: 'fund',
      market: m.id,
      exec: async () => {
        if (isGhost) {
          await sendGhostDeposit({ ghostId: m.id, amount: n, asset: ghostAsset, side: 'fund' });
          return `Funded ${fmtUsdc(n, 2)} ${ghostAsset} into this vault`;
        }
        const r = await chain.fund(m.num, w.address!, units, min);
        const base = `Funded ${fmtUsdc(toUsdc(r.cost), 2)} USDC for ${fmtShares(toUsdc(r.shares))} vault shares`;
        return r.graduated ? `${base}. That filled the vault: trading is open` : base;
      },
    });
    if (!text) return;
    setDone(`${text}.${PREVIEW_NOTE}`);
    setAmount('');
  };

  return (
    <section className="panel" aria-labelledby="fund-title">
      <h2 id="fund-title" className="panel-title">Fund the vault</h2>
      {done ? <Done text={done} onReset={() => setDone(null)} /> : (
        <>
          <EarlyLpStatus />
          <p className="panel-lede">Trading opens the moment this vault reaches {fmtUsdc(m.fundingTarget)} USDC: <b className="mono">{fmtUsdc(left)}</b> USDC to go, funding ends {relTime(m.fundingEndsAt)}.</p>
          <AmountInput
            label="Amount"
            unit={isGhost ? ghostAsset : 'USDC'}
            value={amount}
            onChange={setAmount}
            max={
              w.status === 'connected'
                ? isGhost && ghostAsset === 'SOL'
                  ? w.sol
                  : w.usdc != null
                    ? Math.min(w.usdc, Math.ceil(left * 100) / 100)
                    : null
                : null
            }
            hint={isGhost && ghostAsset === 'SOL' ? (w.sol != null ? `Balance ${w.sol.toFixed(3)} SOL` : undefined) : balanceHint(w)}
            quick={isGhost && ghostAsset === 'SOL' ? ['0.1', '0.5', '1', '2'] : QUICK_USDC}
          />
          <QuoteRows rows={[
            ['Price now', `${m.sharePrice.toFixed(3)} USDC / share`],
            ['Your average price', q && shares ? `${(cost / shares).toFixed(3)} USDC / share` : '–'],
            ['You get', q ? `${fmtShares(shares)} vault shares` : '–'],
            ['Share of the full vault', q ? fmtPct(shares / m.supplyAtTarget, 2) : '–'],
            ...(q && cost < n - 0.005 ? [['Charged', `${fmtUsdc(cost, 2)} USDC (fills the target)`] as [string, string]] : []),
          ]} />
          <WalletAction label="Fund vault" onClick={submit} disabledReason={reason} hint={hint} busy={tx.busy} />
          {lp && <p className="panel-hint">You’ve put in <b className="mono">{fmtUsdc(toUsdc(lp.deposited), 2)}</b> USDC for <b className="mono">{fmtShares(toUsdc(lp.shares))}</b> shares.</p>}
          <TxDetails name="fund" args={[['amount', units.toString()], ['min_lp_out', min.toString()]]} />
          <div className="panel-hint fund-facts">
            <Icon as={Info} />
            <div>
              <p><b>What you’re buying: vault shares.</b> Once trading opens, the vault takes the other side of every trade and keeps {fmtPct(lpShare)} of the trading fee ({fmtPct(m.feeRate * lpShare, 1)} of each trade) for its backers.</p>
              <p>Shares can end up worth more or less than you paid: if traders are right more often than the fees cover, the vault pays out more than it takes in.</p>
              <p>The price per share rises as the vault fills, so earlier backers pay less. Deposits can’t be withdrawn while funding is open; if the target isn’t reached by {fmtDate(m.fundingEndsAt)}, every backer withdraws exactly what they paid.</p>
            </div>
          </div>
          {showCurveLink && <Link to={`/markets/${m.id}/funding`} className="panel-link">See the whole funding curve <Icon as={ArrowRight} /></Link>}
        </>
      )}
    </section>
  );
}

/* ───────────────────────────── Resolution and settlement ───────────────────────────── */

function ClaimRow({ text, action, onClick, busy }: { text: ReactNode; action: string; onClick: () => void; busy: boolean }) {
  return (
    <div className="claim-row">
      <p>{text}</p>
      <WalletAction label={action} onClick={onClick} busy={busy} />
    </div>
  );
}

export function ResolutionPanel({ m }: { m: Market }) {
  const { w, yes, no, lp } = useHoldings(m);
  const tx = useTx();
  const [pick, setPick] = useState<Outcome>('yes');
  const [done, setDone] = useState<string | null>(null);
  const l = ledgerOf(m);
  const a = m.acct;
  const now = l.now();
  const me = w.address;
  const act = async (action: string, text: string, exec: () => Promise<string>) => {
    const r = await tx.run({ label: text, exec, action, market: m.id });
    if (r) setDone(`${r}.${PREVIEW_NOTE}`);
  };
  const finalize = () => act('finalize', 'Finalize this market', async () => {
    const r = await chain.finalize(m.num, me!);
    return `Settled: ${outcomeName(r.outcome)}`;
  });

  if (done) return <section className="panel"><h2 className="panel-title">Done</h2><Done text={done} onReset={() => setDone(null)} resetLabel="See what’s next" /></section>;

  // ── Cancelled: refunds and the proposer's bond.
  if (m.stage === 'cancelled') {
    const bondBack = me === a.proposer && a.proposalBondHeld > 0n;
    return (
      <section className="panel" aria-labelledby="res-title">
        <h2 id="res-title" className="panel-title">Funding didn’t reach the target</h2>
        <p className="panel-lede">This market never opened. Every backer can withdraw exactly what they paid, and the proposer gets the bond back.</p>
        {lp ? (
          <ClaimRow text={<>You paid <b className="mono">{fmtUsdc(toUsdc(lp.deposited), 2)}</b> USDC into this vault.</>} action="Withdraw in full" busy={tx.busy}
            onClick={() => act('refund', 'Withdraw your deposit', async () => `Withdrew ${fmtUsdc(toUsdc((await chain.refund(m.num, me!)).amount), 2)} USDC`)} />
        ) : w.status === 'connected' ? <p className="panel-hint">This wallet didn’t back this vault, so there’s nothing to withdraw.</p> : <WalletButton block />}
        {bondBack && <ClaimRow text="Your 25 USDC proposal bond is ready to collect." action="Collect bond" busy={tx.busy} onClick={() => act('claim_bond', 'Collect your bond', async () => `Collected ${fmtUsdc(toUsdc((await chain.claimBond(m.num, me!)).amount), 2)} USDC`)} />}
        <TxDetails name="refund" args={[]} />
      </section>
    );
  }

  // ── Settled: redeem, LP claim, bonds.
  if (m.stage === 'resolved') {
    const o = m.outcome as Outcome;
    const payout = toUsdc(redeemValue(o, 'yes', yes) + redeemValue(o, 'no', no));
    const lpValue = lp ? toUsdc(lpClaim(a.lpTotal, lp.shares, a.lpSupply)) : 0;
    const bond = (me === a.proposer ? a.proposalBondHeld : 0n) + (me === a.challenger ? a.challengeBondHeld : 0n);
    const nothing = !(yes || no) && !lp && !bond;
    return (
      <section className="panel" aria-labelledby="res-title">
        <h2 id="res-title" className="panel-title">Resolved: {outcomeName(m.outcome)}</h2>
        <p className="panel-lede">
          {m.outcome === 'invalid' ? 'The market couldn’t be resolved fairly, so every share redeems for 0.5 USDC.' : `Each ${outcomeName(m.outcome)} share redeems for 1 USDC. The other side pays nothing.`}
        </p>
        {w.status !== 'connected' ? <WalletButton block /> : nothing ? (
          <p className="panel-hint">Nothing to collect: this wallet holds no shares, vault stake or bond in this market.</p>
        ) : (
          <>
            {(yes > 0n || no > 0n) && (
              <ClaimRow text={<>Your {yes > 0n && <><b className="mono">{fmtShares(toUsdc(yes))}</b> Yes</>}{yes > 0n && no > 0n && ' and '}{no > 0n && <><b className="mono">{fmtShares(toUsdc(no))}</b> No</>} shares pay <b className="mono">{fmtUsdc(payout, 2)}</b> USDC.</>}
                action={payout ? 'Redeem' : 'Clear losing shares'} busy={tx.busy}
                onClick={() => act('redeem', 'Redeem your shares', async () => `Redeemed ${fmtUsdc(toUsdc((await chain.redeem(m.num, me!)).amount), 2)} USDC`)} />
            )}
            {lp && (
              <ClaimRow text={<>Your vault share is worth <b className="mono">{fmtUsdc(lpValue, 2)}</b> USDC (you put in {fmtUsdc(toUsdc(lp.deposited), 2)}).</>} action="Claim vault share" busy={tx.busy}
                onClick={() => act('claim_lp', 'Claim your vault share', async () => `Claimed ${fmtUsdc(toUsdc((await chain.claimLp(m.num, me!)).amount), 2)} USDC from the vault`)} />
            )}
            {bond > 0n && (
              <ClaimRow text={<>Your bond of <b className="mono">{fmtUsdc(toUsdc(bond), 2)}</b> USDC is ready to collect.</>} action="Collect bond" busy={tx.busy}
                onClick={() => act('claim_bond', 'Collect your bond', async () => `Collected ${fmtUsdc(toUsdc((await chain.claimBond(m.num, me!)).amount), 2)} USDC`)} />
            )}
          </>
        )}
        <TxDetails name="redeem" args={[]} />
      </section>
    );
  }

  // ── Closed, waiting for the resolver.
  if (m.resolution === 'awaiting') {
    const isResolver = me === a.resolver;
    const late = now > a.resolveBy;
    return (
      <section className="panel" aria-labelledby="res-title">
        <h2 id="res-title" className="panel-title">Trading closed</h2>
        <p className="panel-lede">
          {late ? 'The resolver missed the deadline. Anyone can now settle this market as Invalid, which pays 0.5 USDC per share.'
            : <>Waiting for the resolver to propose the outcome, due {relTime(m.resolveBy)}. Then anyone has {fmtDuration(a.challengePeriod)} to challenge it.</>}
        </p>
        <QuoteRows rows={[['Last Yes price', fmtCents(m.yesPrice)], ['Last No price', fmtCents(1 - m.yesPrice)]]} />
        {late ? (
          <>
            <WalletAction label="Settle as Invalid" onClick={finalize} busy={tx.busy} />
            <TxDetails name="finalize" args={[]} />
          </>
        ) : isResolver ? (
          <>
            <SegmentedControl label="Outcome" value={pick} onChange={setPick}
              options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'invalid', label: 'Invalid' }]} />
            <WalletAction label={`Propose ${outcomeName(pick)}`} busy={tx.busy}
              onClick={() => act('propose_outcome', `Propose ${outcomeName(pick)}`, async () => { await chain.proposeResolution(m.num, me!, pick); return `Proposed ${outcomeName(pick)}. The challenge window is open for ${fmtDuration(a.challengePeriod)}`; })} />
            <TxDetails name="propose_resolution" args={[['outcome', pick]]} />
            <p className="panel-hint"><Icon as={Info} /> You’re this market’s resolver. Check the source in “How this resolves” before proposing.</p>
          </>
        ) : w.status === 'disconnected' ? <WalletButton block /> : null}
      </section>
    );
  }

  // ── Outcome proposed: challenge window.
  if (m.resolution === 'proposed') {
    const open = now < a.proposedTs + a.challengePeriod;
    return (
      <section className="panel" aria-labelledby="res-title">
        <h2 id="res-title" className="panel-title">Proposed: {outcomeName(m.proposedOutcome)}</h2>
        <p className="panel-lede">
          {open ? <>The challenge window closes <RelTime iso={m.challengeEndsAt!} />. Anyone who thinks this outcome is wrong can challenge it by posting a {fmtUsdc(m.challengeBond)} USDC bond, which comes back if the arbitrator agrees with the challenge.</>
            : 'No one challenged in time, so this outcome stands. Anyone can finalize the market to open redemptions.'}
        </p>
        {open ? (
          <>
            <WalletAction label={`Challenge (${fmtUsdc(m.challengeBond)} USDC bond)`} busy={tx.busy}
              disabledReason={w.usdc != null && w.usdc < m.challengeBond ? 'Not enough USDC for the bond' : null}
              onClick={() => act('challenge', 'Challenge the proposed outcome', async () => { await chain.challenge(m.num, me!); return `Challenge posted. The arbitrator decides within ${fmtDuration(a.arbitrationPeriod)}`; })} />
            <TxDetails name="challenge" args={[]} />
          </>
        ) : (
          <>
            <WalletAction label="Finalize market" onClick={finalize} busy={tx.busy} />
            <TxDetails name="finalize" args={[]} />
          </>
        )}
      </section>
    );
  }

  // ── Disputed: waiting for the arbitrator.
  const ruled = now >= a.proposedTs + a.challengePeriod + a.arbitrationPeriod;
  return (
    <section className="panel" aria-labelledby="res-title">
      <h2 id="res-title" className="panel-title">Disputed</h2>
      <p className="panel-lede">
        {ruled ? 'The arbitrator didn’t rule in time. Anyone can settle the market as Invalid; the challenger gets the bond back.'
          : <>The proposed outcome ({outcomeName(m.proposedOutcome)}) was challenged. The arbitrator rules by {relTime(m.arbitrationEndsAt!)}; it can only pick Yes, No or Invalid and can’t move any funds.</>}
      </p>
      {ruled && (
        <>
          <WalletAction label="Settle as Invalid" onClick={finalize} busy={tx.busy} />
          <TxDetails name="finalize" args={[]} />
        </>
      )}
    </section>
  );
}
