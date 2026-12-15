import { useState } from 'react';
import { Coins, ExternalLink, Info, Lock, RefreshCw, Sparkles } from 'lucide-react';
import { PROTOCOL_FEE, TRADE_FEE } from '../config';
import {
  EARLY_LP_MIN_BALANCE, LANTERN_CHART_URL, LANTERN_EXPLORER_URL, LANTERN_MINT, LANTERN_SYMBOL, LANTERN_TIERS,
  isEarlyLp, nextTier, rebateShare, tierFor, type LanternTier,
} from '../config/lanternToken';
import { fmtPct, fmtUsdc } from '../lib/format';
import { useLanternBalance, type LanternBalance } from '../lib/useLanternBalance';
import { useLanternWallet } from '../wallet/WalletContext';
import { Address } from './Address';
import { Icon } from './Icon';
import { Modal } from './Modal';

/** Whole tokens: "123,457"; small amounts keep a few decimals. */
export const fmtTokens = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n > 0 && n < 1 ? 4 : 0 });

const TOP = LANTERN_TIERS[LANTERN_TIERS.length - 1];
const FIRST = LANTERN_TIERS[0];
/** "25% of the protocol's 0.3% fee". */
const shareText = (t: LanternTier) => `${fmtPct(rebateShare(t))} of the protocol’s ${fmtPct(PROTOCOL_FEE, 1)} fee`;
const EXAMPLE_VOLUME = 10_000;

/** One sentence for banners: "Hold 100,000+ $LANTERN for a weekly USDC rebate of up to all of the protocol's 0.3% fee on your trades." */
export const REBATE_PITCH = FIRST
  ? `Hold ${fmtTokens(FIRST.minBalance)}+ ${LANTERN_SYMBOL} for a weekly USDC rebate of ${LANTERN_TIERS.length > 1 ? 'up to ' : ''}${shareText(TOP)} on your trades.`
  : `Holders get part of the protocol’s fee back every week.`;

/** Header entry: opens the $LANTERN utility panel, and shows the wallet's tier once it has one. */
export function LanternUtilityButton() {
  const [open, setOpen] = useState(false);
  const w = useLanternWallet();
  const b = useLanternBalance();
  const tier = b.status === 'ready' ? tierFor(b.balance) : null;
  // On phones the wallet button needs the whole row while it connects or warns: this button steps aside.
  const stepAside = w.status === 'connecting' || w.status === 'wrong-network';
  return (
    <>
      <button
        type="button" className={`btn btn-ghost lantern-btn${tier ? ' has-tier' : ''}${stepAside ? ' steps-aside' : ''}`} onClick={() => setOpen(true)}
        aria-label={`${LANTERN_SYMBOL} utility${tier ? `: ${tier.name}` : ''}`} title={`${LANTERN_SYMBOL} utility`}
      >
        <Icon as={Coins} size="md" />
        <span className="lantern-btn-label" aria-hidden>{LANTERN_SYMBOL}</span>
        {tier && <span className="lantern-btn-tier" aria-hidden>{tier.name.replace('Tier ', 'T')}</span>}
      </button>
      {open && <LanternUtilityModal onClose={() => setOpen(false)} />}
    </>
  );
}

function Status({ b, onClose }: { b: LanternBalance; onClose: () => void }) {
  const w = useLanternWallet();
  if (b.status === 'unlaunched')
    return (
      <div className="lantern-status">
        <p className="lantern-status-title">Token launching soon</p>
        <p className="lantern-status-text">
          Your balance and tier show here once {LANTERN_SYMBOL} is live. Until then, any token calling itself {LANTERN_SYMBOL} isn’t ours.
        </p>
      </div>
    );
  if (b.status === 'mainnet-only')
    return (
      <div className="lantern-status">
        <p className="lantern-status-text">
          This test copy of Lantern doesn’t read mainnet balances. Your {LANTERN_SYMBOL} balance and tier show on the mainnet app.
        </p>
      </div>
    );
  if (b.status === 'no-wallet')
    return (
      <div className="lantern-status">
        <p className="lantern-status-text">Connect a wallet to see your {LANTERN_SYMBOL} balance and tier.</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { onClose(); w.openModal('connect'); }}>Connect wallet</button>
      </div>
    );
  if (b.status === 'loading')
    return (
      <div className="lantern-status" aria-busy="true">
        <span className="skeleton" style={{ width: '60%', height: 22 }} />
        <span className="skeleton" style={{ width: '40%', height: 16 }} />
      </div>
    );
  if (b.status === 'error')
    return (
      <div className="lantern-status">
        <p className="lantern-status-text">Couldn’t read your {LANTERN_SYMBOL} balance from Solana.</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={b.retry}><Icon as={RefreshCw} /> Try again</button>
      </div>
    );
  const tier = tierFor(b.balance);
  const next = nextTier(b.balance);
  return (
    <div className="lantern-status">
      <dl className="lantern-stats">
        <div><dt>Your balance</dt><dd className="mono">{fmtTokens(b.balance)} <span className="unit">{LANTERN_SYMBOL}</span></dd></div>
        <div><dt>Tier</dt><dd>{tier ? <span className="tier-badge">{tier.name}</span> : <span className="muted">No tier yet</span>}</dd></div>
        <div><dt>Weekly rebate</dt><dd>{tier ? fmtPct(rebateShare(tier)) : '–'}</dd></div>
        <div><dt>Early LP</dt><dd>{isEarlyLp(b.balance) ? <EarlyLpBadge /> : <span className="muted">Locked</span>}</dd></div>
      </dl>
      {next && (
        <p className="lantern-status-text">
          {fmtTokens(next.minBalance - b.balance)} more {LANTERN_SYMBOL} reaches {next.name}: {shareText(next)} back.
        </p>
      )}
    </div>
  );
}

/** The $LANTERN utility panel: balance and tier, the tiers, how the weekly rebate works, Early LP, and the contract. */
export function LanternUtilityModal({ onClose }: { onClose: () => void }) {
  const b = useLanternBalance();
  const current = b.status === 'ready' ? tierFor(b.balance) : null;
  const example = LANTERN_TIERS[Math.min(1, LANTERN_TIERS.length - 1)];
  return (
    <Modal title={`${LANTERN_SYMBOL} utility`} onClose={onClose}>
      <Status b={b} onClose={onClose} />

      <h3 className="modal-subhead">Tiers</h3>
      <div className="table-wrap">
        <table className="data-table tier-table">
          <thead><tr><th scope="col">Tier</th><th scope="col" className="num">Hold</th><th scope="col" className="num">Rebate</th><th scope="col" className="num">Of volume</th></tr></thead>
          <tbody>
            {LANTERN_TIERS.map((t) => (
              <tr key={t.name} className={t === current ? 'is-current' : undefined} aria-current={t === current ? 'true' : undefined}>
                <th scope="row">{t.name}</th>
                <td className="num mono">{fmtTokens(t.minBalance)}+</td>
                <td className="num mono">{fmtPct(rebateShare(t))}</td>
                <td className="num mono">{fmtPct(PROTOCOL_FEE * rebateShare(t), 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="modal-subhead">How the weekly rebate works</h3>
      <p className="modal-text">
        Each trade pays a {fmtPct(TRADE_FEE, 1)} fee: {fmtPct(TRADE_FEE - PROTOCOL_FEE, 1)} stays in the market’s vault for its backers and{' '}
        {fmtPct(PROTOCOL_FEE, 1)} goes to the protocol. Your tier sets how much of that {fmtPct(PROTOCOL_FEE, 1)} comes back to you, in USDC.
        {example && <> For example, trading {fmtUsdc(EXAMPLE_VOLUME)} USDC in a week at {example.name} returns {fmtUsdc(EXAMPLE_VOLUME * PROTOCOL_FEE * rebateShare(example), 2)} USDC.</>}
      </p>
      <ol className="facts token-steps">
        <li><b>The week</b> runs Monday 00:00 to Monday 00:00 UTC.</li>
        <li><b>After it ends,</b> a keeper adds up the protocol fee each wallet paid, from Lantern’s on-chain trade records.</li>
        <li><b>Each wallet’s tier</b> is set by its {LANTERN_SYMBOL} balance when the keeper runs. The rebate is sent in USDC from the protocol treasury, on-chain.</li>
      </ol>

      <h3 className="modal-subhead">Early LP access</h3>
      <p className="modal-text">
        Wallets holding {fmtTokens(EARLY_LP_MIN_BALANCE)}+ {LANTERN_SYMBOL} are marked <b>Early LP unlocked</b> on vaults being funded. A short
        holder-only window when each vault opens is planned; funding itself stays open to everyone today.
      </p>

      <h3 className="modal-subhead">Token contract</h3>
      {LANTERN_MINT ? (
        <p className="modal-text token-ca">
          <Address address={LANTERN_MINT} kind={`${LANTERN_SYMBOL} contract address`} />
          <a href={LANTERN_EXPLORER_URL(LANTERN_MINT)} target="_blank" rel="noopener noreferrer">Solscan <Icon as={ExternalLink} /></a>
          <a href={LANTERN_CHART_URL(LANTERN_MINT)} target="_blank" rel="noopener noreferrer">DexScreener <Icon as={ExternalLink} /></a>
        </p>
      ) : (
        <p className="modal-text">Not launched yet. The contract address will appear here at launch.</p>
      )}

      <p className="modal-fineprint token-fineprint">
        <Icon as={Info} /> Lantern runs 100% in USDC: you never need {LANTERN_SYMBOL} to trade, back a vault or collect winnings. Rebates come
        from protocol fees and depend on your own trading; holding the token doesn’t pay anything by itself. Tiers and terms can change.
        Nothing here is an offer of the token or financial advice.
      </p>
    </Modal>
  );
}

function EarlyLpBadge() {
  return (
    <span className="lp-badge" title={`You hold ${fmtTokens(EARLY_LP_MIN_BALANCE)}+ ${LANTERN_SYMBOL}`}>
      <Icon as={Sparkles} /> Early LP unlocked
    </span>
  );
}

/**
 * Early LP status where vaults are funded: the badge for holders of EARLY_LP_MIN_BALANCE, otherwise a
 * quiet line saying how much $LANTERN it takes (or that the token is launching soon).
 */
export function EarlyLpStatus() {
  const b = useLanternBalance();
  const [open, setOpen] = useState(false);
  const details = (
    <button type="button" className="link-btn" onClick={() => setOpen(true)}>{LANTERN_SYMBOL} utility</button>
  );
  let body;
  if (b.status === 'ready' && isEarlyLp(b.balance)) body = <div className="lp-status"><EarlyLpBadge /></div>;
  else if (b.status === 'ready')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Hold {fmtTokens(EARLY_LP_MIN_BALANCE)} {LANTERN_SYMBOL} for Early LP access: {fmtTokens(EARLY_LP_MIN_BALANCE - b.balance)} more. {details}</span></p>;
  else if (b.status === 'no-wallet' || b.status === 'mainnet-only')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Early LP access for wallets holding {fmtTokens(EARLY_LP_MIN_BALANCE)}+ {LANTERN_SYMBOL}. {details}</span></p>;
  else if (b.status === 'unlaunched')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Early LP access for {LANTERN_SYMBOL} holders: token launching soon. {details}</span></p>;
  else return null;
  return (
    <>
      {body}
      {open && <LanternUtilityModal onClose={() => setOpen(false)} />}
    </>
  );
}
