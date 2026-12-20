import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { AlertTriangle, ArrowRight, CalendarDays, Copy, ExternalLink, Info, Lock, Map as MapIcon, PauseCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { EXPLORER_ACCOUNT_URL, EXPLORER_NAME, EXPLORER_TX_URL, IS_DEVNET, ON_CHAIN, PREVIEW_TOOLS } from '../config';
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MAX_TOTAL_SUPPLY, MIN_CONTRIBUTION_SOL, PRESALE_END_ISO, PRESALE_MODEL, PRESALE_MULTISIG_LABEL,
  PRESALE_SQUADS_URL, PRESALE_START_ISO, PRESALE_WALLET_ADDRESS, RAISED_SOL_SPLIT_PCT, SOFT_CAP_SOL, SUPPLY_SPLIT_PCT, TOKEN_LAUNCH_DATE,
  TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS,
} from '../config/presale';
import {
  allocationTokens, checkContribution, configProblems, FIXED_RATE_MAX_TOKENS, formatSol, isPresaleAddressSet,
  mintPlanAt, parseSol, PRESALE_END_MS, PRESALE_PRICE_LAMPORTS, PRESALE_START_MS, presaleMilestone, reopeningText, shownPresaleStatus, type MintPlan,
  type PresaleStatus,
} from '../lib/presale';
import {
  contributionOf, forgetPresaleReads, isValidAddress, PresaleSendError, readPresaleAccount, sendContribution,
  type Contribution, type PresaleAccount, type SendStage,
} from '../lib/presaleChain';
import { LANTERN_SYMBOL, LANTERN_TIERS, EARLY_LP_MIN_BALANCE, rebateShare } from '../config/lanternToken';
import { fmtTokens } from '../components/LanternUtility';
import { useLanternWallet } from '../wallet/WalletContext';
import { WalletAction } from '../components/ui';
import { Icon } from '../components/Icon';
import { Address } from '../components/Address';
import { QrCode } from '../components/QrCode';
import { SocialLinks } from '../components/SocialLinks';
import { PresaleMilestone } from '../components/PresaleMilestone';
import { AUDIT, DOCS_PATH, GITHUB_URL, PENDING_DISCLOSURES } from '../content/transparency';
import { RelTime } from '../components/RelTime';
import { TxLink } from '../components/TxLink';
import { copyWithToast } from '../lib/clipboard';
import { describeWalletError } from '../lib/walletErrors';
import { track } from '../lib/analytics';
import { usePageMeta } from '../lib/pageMeta';
import { fmtDate, fmtPct, shortAddress } from '../lib/format';
import { refreshNow } from '../protocol/store';

/**
 * $LANTERN presale. Settings: src/config/presale.ts. Contributions are plain SOL transfers to the
 * presale wallet; every figure here is read from Solana (nothing is estimated except allocations).
 */

const QUICK = ['0.5', '1', '2', '5'];
const fixedRate = PRESALE_MODEL === 'fixed_rate';
const STATUS_LABEL: Record<PresaleStatus, string> = { live: 'Live', upcoming: 'Upcoming', paused: 'Paused', ended: 'Ended' };

type Load<T> = { status: 'idle' | 'loading' | 'ok' | 'error'; value?: T; error?: string };

/* The 60 / 30 / 10 mint at the two caps, from the same maths as the snapshot (src/lib/presale.ts mintPlan). */
const AT_SOFT_CAP = mintPlanAt(SOFT_CAP_SOL);
const AT_HARD_CAP = mintPlanAt(HARD_CAP_SOL);
/** "0.000012" SOL from lamports per token. */
const solPrice = (lamports: number) => (lamports / 1e9).toFixed(9).replace(/0+$/, '');
/** Whole tokens from raw units (6 decimals); "≈" when the floored amount has a fraction. */
const tokensOf = (units: bigint, decimals = 6) => {
  const n = Number(units) / 10 ** decimals;
  return `${Number.isInteger(n) ? '' : '≈ '}${fmtTokens(n)}`;
};
const LAUNCH_PRICE = solPrice(AT_HARD_CAP.launchPriceLamports);
const PRESALE_PRICE = solPrice(PRESALE_PRICE_LAMPORTS);
const LAUNCH_PREMIUM = AT_HARD_CAP.launchPriceLamports / PRESALE_PRICE_LAMPORTS - 1;

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** The presale wallet's balance: on load, every 60 s while the tab is visible, and on Refresh. */
function usePresaleAccount(enabled: boolean) {
  const [state, setState] = useState<Load<PresaleAccount>>({ status: enabled ? 'loading' : 'idle' });
  const load = useCallback((force = false) => {
    if (!enabled) return;
    setState((s) => ({ ...s, status: s.value ? s.status : 'loading' }));
    readPresaleAccount(force).then(
      (value) => setState({ status: 'ok', value }),
      () => setState((s) => ({ ...s, status: 'error', error: 'Couldn’t read the presale wallet from Solana.' })),
    );
  }, [enabled]);
  useEffect(() => {
    load();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 60_000);
    return () => clearInterval(t);
  }, [load]);
  return { ...state, reload: load };
}

/** SOL one wallet has sent to the presale wallet (null address: nothing to read). */
function useContribution(address: string | null) {
  const [state, setState] = useState<Load<Contribution> & { address?: string }>({ status: 'idle' });
  const load = useCallback((force = false) => {
    if (!address) return setState({ status: 'idle' });
    setState((s) => ({ status: 'loading', address, value: s.address === address ? s.value : undefined }));
    contributionOf(address, force).then(
      (value) => setState({ status: 'ok', value, address }),
      () => setState({ status: 'error', address, error: 'Couldn’t read this wallet’s transfers from Solana.' }),
    );
  }, [address]);
  useEffect(() => load(), [load]);
  return { ...state, reload: load };
}

function Countdown({ status, now }: { status: PresaleStatus; now: number }) {
  const target = status === 'live' ? PRESALE_END_MS : status === 'upcoming' && Number.isFinite(PRESALE_START_MS) ? PRESALE_START_MS : NaN;
  if (status === 'ended')
    return <p className="presale-countdown"><span className="muted">Closed</span> <b>{Number.isFinite(PRESALE_END_MS) ? fmtDate(PRESALE_END_ISO) : ''}</b></p>;
  if (status === 'paused') return <p className="presale-countdown"><span className="muted">Temporarily paused</span> <b>{reopeningText(now)}</b></p>;
  if (!Number.isFinite(target)) return <p className="presale-countdown"><span className="muted">Opening soon</span></p>;
  const left = Math.max(0, Math.floor((target - now) / 1000));
  const parts: [number, string][] = [[Math.floor(left / 86_400), 'd'], [Math.floor((left % 86_400) / 3_600), 'h'], [Math.floor((left % 3_600) / 60), 'm'], [left % 60, 's']];
  return (
    <div className="presale-countdown">
      <span className="muted">{status === 'live' ? 'Ends in' : 'Opens in'}</span>
      <span className="countdown-parts" role="timer" aria-label={`${parts.map(([v, u]) => `${v}${u}`).join(' ')}`}>
        {parts.map(([v, u]) => <span key={u}><b className="mono">{String(v).padStart(2, '0')}</b>{u}</span>)}
      </span>
      <span className="muted countdown-date">{fmtDate(status === 'live' ? PRESALE_END_ISO : PRESALE_START_ISO)}</span>
    </div>
  );
}

const STAGE_TEXT: Record<SendStage, string> = {
  checking: 'Checking the transfer…',
  signing: 'Approve the transfer in your wallet…',
  sending: 'Sending…',
  confirming: 'Confirming on Solana…',
};
const ERROR_TITLE: Record<PresaleSendError['kind'], string> = {
  refused: 'Not sent',
  rejected: 'Transaction declined',
  wallet: 'Wallet error: not sent',
  failed: 'Transfer failed',
  expired: 'Transfer expired: not sent',
  unknown: 'Not confirmed yet',
};

function SafetyBanner() {
  return (
    <div className="presale-safety" role="note">
      <Icon as={AlertTriangle} size="md" />
      <p>
        <b>Send SOL ONLY from a self-custody Solana wallet</b> (Phantom, Solflare, Backpack). <b>NEVER</b> send from an exchange
        (Binance, Kraken, Coinbase, OKX): {LANTERN_SYMBOL} is distributed directly back to the wallet address that sent the SOL, and an
        exchange address can’t receive it for you.
      </p>
    </div>
  );
}

/**
 * Who holds the presale SOL: the multisig badge, the vault address and links to verify both. While
 * contributions are locked the address is shown without a copy button, so nobody sends early.
 */
function Custody({ locked }: { locked: boolean }) {
  return (
    <div className="presale-custody">
      <span className="custody-badge"><Icon as={ShieldCheck} /> {PRESALE_MULTISIG_LABEL}</span>
      {locked
        ? <span className="mono custody-address" title={PRESALE_WALLET_ADDRESS}>{shortAddress(PRESALE_WALLET_ADDRESS)}</span>
        : <Address address={PRESALE_WALLET_ADDRESS} kind="Presale vault address" />}
      <a href={EXPLORER_ACCOUNT_URL(PRESALE_WALLET_ADDRESS)} target="_blank" rel="noopener noreferrer">{EXPLORER_NAME} <Icon as={ExternalLink} /></a>
      {PRESALE_SQUADS_URL && <a href={PRESALE_SQUADS_URL} target="_blank" rel="noopener noreferrer">Squads multisig <Icon as={ExternalLink} /></a>}
    </div>
  );
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export default function PresalePage() {
  usePageMeta('/presale');
  const w = useLanternWallet();
  const now = useNow(1000);
  const problems = useMemo(configProblems, []);
  const addressSet = isPresaleAddressSet();
  // On-chain builds read the presale wallet; the preview ledger has no chain to read.
  const reads = ON_CHAIN && addressSet;
  // A presale that can't take contributions (setup incomplete) never shows as live.
  const status: PresaleStatus = shownPresaleStatus(now, problems.length > 0);

  const account = usePresaleAccount(reads);
  const connected = w.status === 'connected' && w.address ? w.address : null;
  const mine = useContribution(reads ? connected : null);
  const raised = account.value?.lamports ?? null;
  const stage = raised == null ? null : presaleMilestone(raised).stage;

  return (
    <div className="container page presale-page">
      <header className="presale-head">
        <div>
          <h1>
            {LANTERN_SYMBOL} Presale <span className={`presale-badge is-${status}`}>{status === 'live' && <span className="live-dot" aria-hidden />}{STATUS_LABEL[status]}</span>
          </h1>
          <p className="lede">
            {status === 'paused'
              ? <>Temporarily paused on this website. When it’s open, every contribution is a public transfer on Solana, and {LANTERN_SYMBOL} goes to the wallet that sent it.</>
              : <>Send SOL from your own wallet. Every contribution is a public transfer on Solana, and {LANTERN_SYMBOL} goes to the wallet that sent it.</>}
          </p>
        </div>
        <Countdown status={status} now={now} />
      </header>

      {status === 'paused' && <PausedNotice now={now} />}
      {status === 'upcoming' && (
        <div className="presale-locked" role="status">
          <Icon as={Lock} size="md" />
          <div>
            <p><b>Presale opening soon — contributions currently locked</b></p>
            <p>
              Nothing can be sent from this page until the presale opens{Number.isFinite(PRESALE_START_MS) ? <> on {fmtDate(PRESALE_START_ISO)}</> : null}.
              Please don’t send SOL to the presale vault before then: only transfers made while the presale is live count, and anything else has to be refunded by hand.
            </p>
          </div>
        </div>
      )}
      {status === 'ended' && (
        <div className="presale-locked" role="status">
          <Icon as={Lock} size="md" />
          <div><p><b>Presale closed — contributions locked</b></p><p>SOL sent to the vault now isn’t a contribution and will have to be refunded by hand. {LANTERN_SYMBOL} launches on {TOKEN_LAUNCH_DATE}, once the final snapshot has been verified.</p></div>
        </div>
      )}
      {PREVIEW_TOOLS && problems.length > 0 && (
        <div className="presale-setup" role="note">
          <p><b>Setup before going live</b> (shown in dev and preview builds only). Sending stays off until each is fixed in <code>src/config/presale.ts</code>:</p>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {!ON_CHAIN && (
        <p className="panel-hint presale-note"><Icon as={Info} /> <span>Preview build: nothing is read from Solana and nothing can be sent. The live site and devnet builds read the presale wallet.</span></p>
      )}
      {IS_DEVNET && (
        <p className="panel-hint presale-note"><Icon as={Info} /> <span>Devnet build: contributions here are devnet SOL, with no value.</span></p>
      )}

      <section className="card presale-progress" aria-labelledby="raised-title">
        <div className="presale-progress-head">
          <h2 id="raised-title" className="section-title">Fundraising progress</h2>
          {reads && (
            <span className="presale-updated">
              {account.value && <span className="muted">Updated <RelTime iso={new Date(account.value.at).toISOString()} /></span>}
              <button type="button" className="icon-btn" aria-label="Refresh the amount raised" onClick={() => account.reload(true)} disabled={account.status === 'loading'}>
                <Icon as={RefreshCw} />
              </button>
            </span>
          )}
        </div>
        <PresaleMilestone raised={raised} loading={account.status === 'loading'} status={status} now={now} />
        <p className="field-hint">
          {account.status === 'error' ? account.error
            : reads ? (status === 'live' ? 'The presale vault’s SOL balance, read from Solana.'
              : status === 'paused' ? 'The presale vault’s current SOL balance, read from Solana: everything ever sent to it, whether or not the snapshot counts it as a contribution.'
              : 'The presale vault’s SOL balance, read from Solana. Contributions only count while the presale is live.')
            : addressSet ? 'Read from Solana on the live site.' : 'Shown once the presale wallet is published.'}
        </p>
        <div className="presale-wallet-row">
          <span className="presale-wallet-label">Presale vault</span>
          {addressSet ? <Custody locked={status !== 'live'} /> : <span className="muted">Not published yet</span>}
        </div>
      </section>

      <div className="presale-grid">
        <ContributeBox status={status} problems={problems.length > 0} account={account} mine={mine} raised={raised} />
        <div className="presale-side">
          <YourContribution connected={connected} reads={reads} mine={mine} raised={raised} />
          <section className="card" aria-labelledby="terms-title">
            <h2 id="terms-title" className="section-title">Sale terms</h2>
            <dl className="presale-terms">
              <Metric label="Sale model">{fixedRate ? 'Fixed rate' : 'Pro rata'}</Metric>
              <Metric label="Rate">{fixedRate ? <>1 SOL = <b className="mono">{fmtTokens(TOKENS_PER_SOL)}</b> {LANTERN_SYMBOL}</> : <>Shared by each wallet’s part of all eligible SOL</>}</Metric>
              <Metric label="Token price"><b className="mono">{PRESALE_PRICE}</b> SOL per {LANTERN_SYMBOL}</Metric>
              <Metric label="Current stage">{stage == null ? '–' : stage === 'initial' ? <>Initial target ({SOFT_CAP_SOL} SOL)</> : stage === 'extended' ? <>Extended target (up to {fmtTokens(HARD_CAP_SOL)} SOL)</> : 'Hard cap reached'}</Metric>
              <Metric label="Soft cap"><b className="mono">{fmtTokens(SOFT_CAP_SOL)}</b> SOL <span className="muted">(below it, all refunded)</span></Metric>
              <Metric label="Hard cap"><b className="mono">{fmtTokens(HARD_CAP_SOL)}</b> SOL <span className="muted">(never raised)</span></Metric>
              <Metric label="Presale allocation"><b className="mono">{fmtTokens(TOTAL_PRESALE_TOKENS)}</b> {LANTERN_SYMBOL}{fixedRate && FIXED_RATE_MAX_TOKENS === TOTAL_PRESALE_TOKENS && <span className="muted"> (hard cap × rate)</span>}</Metric>
              <Metric label="Max supply"><b className="mono">{fmtTokens(MAX_TOTAL_SUPPLY)}</b> {LANTERN_SYMBOL} <span className="muted">(at the hard cap)</span></Metric>
              <Metric label="Launch price"><b className="mono">{LAUNCH_PRICE}</b> SOL <span className="muted">(+{fmtPct(LAUNCH_PREMIUM, 0)})</span></Metric>
              <Metric label="Per wallet"><b className="mono">{MIN_CONTRIBUTION_SOL}</b> – <b className="mono">{MAX_CONTRIBUTION_SOL}</b> SOL</Metric>
              <Metric label="Custody">{PRESALE_MULTISIG_LABEL}</Metric>
              <Metric label="Token launch (TGE)">{TOKEN_LAUNCH_DATE} <span className="muted">(after the final snapshot)</span></Metric>
              <Metric label="Claim">Nothing to claim: sent to the contributing wallet at launch</Metric>
              <Metric label="Vesting">None for presale tokens</Metric>
              <Metric label="Team allocation">None in the published split</Metric>
              <Metric label="Use of funds">{RAISED_SOL_SPLIT_PCT.liquidity}% liquidity pool · {RAISED_SOL_SPLIT_PCT.promotion}% promotion, marketing &amp; reserve</Metric>
              <Metric label="Liquidity lock">{PENDING_DISCLOSURES.liquidityLock ?? <span className="muted">Not published yet</span>}</Metric>
              <Metric label="Promotion tokens release">{PENDING_DISCLOSURES.promotionVesting ?? <span className="muted">Not published yet</span>}</Metric>
            </dl>
          </section>
          <section className="card" aria-labelledby="dist-title">
            <h2 id="dist-title" className="section-title">How it works</h2>
            <ol className="facts">
              <li><b>Send SOL directly to the presale vault</b>, a dedicated {PRESALE_MULTISIG_LABEL} vault, from Phantom, Solflare or another self-custody wallet while the presale is live.</li>
              <li><b>A snapshot of the vault’s on-chain history</b>, taken when the presale closes or the hard cap fills, records every eligible sending wallet. SOL under the minimum, above a wallet’s maximum, past the hard cap, outside the presale window or sent while the presale was paused is listed for a refund to the wallet that sent it. If less than {SOFT_CAP_SOL} SOL is eligible when the presale ends, every contribution is refunded.</li>
              <li><b>{LANTERN_SYMBOL} is distributed directly to the sending wallets</b> at TGE (the token launch, on {TOKEN_LAUNCH_DATE} once the final snapshot has been verified), {fixedRate ? `at ${fmtTokens(TOKENS_PER_SOL)} per eligible SOL` : 'split by each wallet’s share of all eligible SOL'}.</li>
            </ol>
            <div className="presale-follow">
              <span>Presale and TGE updates</span>
              <SocialLinks />
            </div>
          </section>
          <section className="card" aria-labelledby="util-title">
            <h2 id="util-title" className="section-title">What {LANTERN_SYMBOL} is for</h2>
            <ul className="presale-utility">
              <li><b>Weekly USDC fee rebate</b>: up to {fmtPct(rebateShare(LANTERN_TIERS[LANTERN_TIERS.length - 1]))} of the protocol’s fee on your own trades, by holding tier. <span className="tag tag-accent">At launch</span></li>
              <li><b>Early LP access</b>: wallets holding {fmtTokens(EARLY_LP_MIN_BALANCE)}+ are marked Early LP on vaults being funded; a holder-only window is planned. <span className="tag tag-accent">Badge at launch</span></li>
              <li><b>Lower trading fees</b> through staking tiers. <span className="tag tag-muted">Planned</span></li>
              <li><b>LP boost</b>: part of the protocol’s fees paid on top to LPs who also stake. <span className="tag tag-muted">Planned</span></li>
            </ul>
            <p className="field-hint">Rebates come from the protocol’s share of trading fees, paid in USDC. Lantern markets themselves run 100% in USDC. <Link to="/vault">More on {LANTERN_SYMBOL}</Link></p>
          </section>
        </div>
      </div>

      <Tokenomics />
      <PresaleVerify />
      <PresaleFaq />
      <p className="presale-roadmap-link"><Icon as={MapIcon} /> <span>Lantern’s plan for the product, transparency and the community: <Link to="/roadmap">the road ahead</Link>.</span></p>

      <p className="presale-risk">
        <Icon as={Info} />
        <span>
          Contributions go to a {PRESALE_MULTISIG_LABEL} vault controlled by the Lantern team. Nothing on-chain enforces the rate, the caps or the distribution: the team sends {LANTERN_SYMBOL} to each
          contributing wallet from the snapshot. Tokens can lose all their value and nothing here is a promise of profit. Only send what you can afford to lose, and check
          that taking part is allowed where you live.
        </span>
      </p>
    </div>
  );
}

function PlanColumn({ title, plan }: { title: string; plan: MintPlan }) {
  return (
    <div className="presale-plan">
      <h3>{title}</h3>
      <dl className="quote">
        <div><dt>Presale ({SUPPLY_SPLIT_PCT.presale}%)</dt><dd className="mono">{tokensOf(plan.presaleUnits)}</dd></div>
        <div><dt>Liquidity pool ({SUPPLY_SPLIT_PCT.liquidity}%)</dt><dd className="mono">{tokensOf(plan.liquidityUnits)} + {formatSol(plan.liquidityLamports)} SOL</dd></div>
        <div><dt>Promotion &amp; reserve ({SUPPLY_SPLIT_PCT.promotion}%)</dt><dd className="mono">{tokensOf(plan.promotionUnits)} + {formatSol(plan.promotionLamports)} SOL</dd></div>
        <div><dt>Total supply minted</dt><dd className="mono">{tokensOf(plan.supplyUnits)}</dd></div>
        <div><dt>Launch price</dt><dd className="mono">{solPrice(plan.launchPriceLamports)} SOL</dd></div>
        <div><dt>Launch FDV</dt><dd className="mono">{formatSol(plan.launchFdvLamports, 2)} SOL</dd></div>
      </dl>
    </div>
  );
}

/** The 60 / 30 / 10 split, the mint at both caps and the minting rules. Figures come from the config. */
function Tokenomics() {
  const parts = [
    { key: 'presale', pct: SUPPLY_SPLIT_PCT.presale, name: 'Presale', tokens: TOTAL_PRESALE_TOKENS, what: <>to contributors, at {fmtTokens(TOKENS_PER_SOL)} per SOL</> },
    { key: 'liquidity', pct: SUPPLY_SPLIT_PCT.liquidity, name: 'Liquidity pool', tokens: Number(AT_HARD_CAP.liquidityUnits) / 1e6, what: <>paired with {RAISED_SOL_SPLIT_PCT.liquidity}% of the SOL raised</> },
    { key: 'promotion', pct: SUPPLY_SPLIT_PCT.promotion, name: 'Promotion, marketing & reserve', tokens: Number(AT_HARD_CAP.promotionUnits) / 1e6, what: <>plus {RAISED_SOL_SPLIT_PCT.promotion}% of the SOL raised</> },
  ];
  return (
    <section className="card presale-tokenomics" aria-labelledby="tokenomics-title">
      <h2 id="tokenomics-title" className="section-title">Tokenomics</h2>
      <div className="presale-split" role="img" aria-label={parts.map((p) => `${p.name} ${p.pct}%`).join(', ')}>
        {parts.map((p) => <span key={p.key} className={`is-${p.key}`} style={{ width: `${p.pct}%` }}>{p.pct}%</span>)}
      </div>
      <ul className="presale-split-legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span className={`presale-swatch is-${p.key}`} aria-hidden />
            <span><b>{p.pct}% {p.name}</b>: up to <b className="mono">{fmtTokens(p.tokens)}</b> {LANTERN_SYMBOL}, {p.what}</span>
          </li>
        ))}
      </ul>
      <div className="presale-plans">
        <PlanColumn title={`At the ${SOFT_CAP_SOL} SOL soft cap`} plan={AT_SOFT_CAP} />
        <PlanColumn title={`At the ${fmtTokens(HARD_CAP_SOL)} SOL hard cap`} plan={AT_HARD_CAP} />
      </div>
      <h3 className="presale-subtitle">Minting rules</h3>
      <ul className="presale-utility">
        <li><b>Supply follows the raise.</b> {LANTERN_SYMBOL} is minted once, after the presale: total supply = presale tokens sold ÷ {SUPPLY_SPLIT_PCT.presale}%. Tokens nobody bought are never minted, so the {SUPPLY_SPLIT_PCT.presale} / {SUPPLY_SPLIT_PCT.liquidity} / {SUPPLY_SPLIT_PCT.promotion} split holds at any raise, up to {fmtTokens(MAX_TOTAL_SUPPLY)} at the hard cap.</li>
        <li><b>Fixed launch price.</b> The pool gets {RAISED_SOL_SPLIT_PCT.liquidity}% of the SOL and half as many tokens as the presale sold, so it opens at {LAUNCH_PRICE} SOL per {LANTERN_SYMBOL}: {fmtPct(LAUNCH_PREMIUM, 0)} above the presale price of {PRESALE_PRICE} SOL, whatever is raised.</li>
        <li><b>Soft cap {SOFT_CAP_SOL} SOL.</b> Below it when the presale ends, there is no launch: nothing is minted and every contribution goes back to the wallet that sent it.</li>
        <li><b>Hard cap {fmtTokens(HARD_CAP_SOL)} SOL.</b> A fixed ceiling, never raised while the presale runs. At most {MAX_CONTRIBUTION_SOL} SOL per wallet ({fmtPct(MAX_CONTRIBUTION_SOL / HARD_CAP_SOL, 0)} of the hard cap).</li>
      </ul>
    </section>
  );
}

/** The top of the page while the presale is paused on the website: why, when, and what that does and doesn't mean. */
function PausedNotice({ now }: { now: number }) {
  return (
    <section className="presale-pause" aria-labelledby="pause-title">
      <p className="section-kicker">The next phase starts here</p>
      <h2 id="pause-title">Lantern is preparing for its next phase.</h2>
      <p className="presale-pause-text">
        Lantern’s presale is temporarily paused while we focus on improving the platform, strengthening transparency, and preparing the next stage of community growth.
      </p>
      <p className="presale-reopen"><Icon as={CalendarDays} /> <b>{reopeningText(now)}</b></p>
      <p className="presale-pause-scope">
        The pause applies to this website: there’s no way to contribute here until the presale reopens. It isn’t an on-chain switch. The presale has no smart contract,
        and its Squads vault can still receive SOL sent to it directly. Anything that arrives during the pause isn’t a contribution: the snapshot lists it for a refund
        to the wallet that sent it, so please wait for the reopening. The terms, the token information and the other rules below are unchanged.
      </p>
      <div className="presale-pause-actions">
        <Link to="/roadmap" className="btn btn-primary">Explore the roadmap <Icon as={ArrowRight} /></Link>
        <a href="#terms-title" className="btn btn-ghost">Read the presale terms</a>
      </div>
    </section>
  );
}

/** How to check the presale yourself, and what happens after a contribution, step by step. */
function PresaleVerify() {
  return (
    <section className="card presale-verify" aria-labelledby="verify-title">
      <h2 id="verify-title" className="section-title">Verify the presale</h2>
      <div className="presale-verify-grid">
        <dl className="presale-terms">
          <Metric label="Presale vault"><a href={EXPLORER_ACCOUNT_URL(PRESALE_WALLET_ADDRESS)} target="_blank" rel="noopener noreferrer">{shortAddress(PRESALE_WALLET_ADDRESS)} on {EXPLORER_NAME} <Icon as={ExternalLink} /></a></Metric>
          <Metric label="Multisig"><a href={PRESALE_SQUADS_URL} target="_blank" rel="noopener noreferrer">{PRESALE_MULTISIG_LABEL} on Squads <Icon as={ExternalLink} /></a></Metric>
          <Metric label="Presale smart contract">None: contributions are plain SOL transfers to the vault. The caps and rate are applied by the snapshot, not enforced on-chain.</Metric>
          <Metric label="Snapshot script"><a href={`${GITHUB_URL}/blob/main/scripts/presale-snapshot.mjs`} target="_blank" rel="noopener noreferrer">Public on GitHub <Icon as={ExternalLink} /></a>: anyone can re-run it against the vault</Metric>
          <Metric label="Security audit">{AUDIT ? <a href={AUDIT.reportUrl} target="_blank" rel="noopener noreferrer">{AUDIT.firm}, {AUDIT.date} <Icon as={ExternalLink} /></a> : <>Independent security audit: <b>Not yet completed</b></>}</Metric>
          <Metric label="Documentation"><Link to={DOCS_PATH}>How Lantern works</Link> · <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">Source on GitHub <Icon as={ExternalLink} /></a></Metric>
        </dl>
        <div>
          <h3 className="presale-verify-sub">After you send</h3>
          <ol className="facts">
            <li><b>Your transfer is public at once</b>: it shows in the vault’s history on {EXPLORER_NAME}, and under Your contribution here.</li>
            <li><b>The presale closes on {fmtDate(PRESALE_END_ISO)}</b>, or earlier if the {fmtTokens(HARD_CAP_SOL)} SOL hard cap fills.</li>
            <li><b>The snapshot</b> reads the vault’s whole history and lists each wallet’s eligible SOL, its {LANTERN_SYMBOL} and any refund, with the reason.</li>
            <li><b>At launch ({TOKEN_LAUNCH_DATE})</b> {LANTERN_SYMBOL} is minted once and sent by the team, from the snapshot, to each contributing wallet. Refunds go back from the multisig, which needs its signers’ approval.</li>
            <li><b>Below {SOFT_CAP_SOL} SOL</b> eligible at the close, nothing is minted and every contribution is refunded.</li>
          </ol>
        </div>
      </div>
    </section>
  );
}

function PresaleFaq() {
  const mid = mintPlanAt(300);
  const tier = (i: number) => LANTERN_TIERS[i];
  const faq: { q: string; a: ReactNode }[] = [
    {
      q: `When do I get my ${LANTERN_SYMBOL}?`,
      a: <>At the token launch on {TOKEN_LAUNCH_DATE}, after the presale closes ({fmtDate(PRESALE_END_ISO)}) and the final snapshot of the vault has been verified. It goes directly to the wallet that sent the SOL: nothing to claim.</>,
    },
    {
      q: `What if less than ${SOFT_CAP_SOL} SOL is raised?`,
      a: <>Then there is no launch. No {LANTERN_SYMBOL} is minted, and every contribution is sent back from the presale vault to the wallet it came from.</>,
    },
    {
      q: `What if the presale ends between ${SOFT_CAP_SOL} and ${fmtTokens(HARD_CAP_SOL)} SOL?`,
      a: <>The supply is minted in proportion to what was raised, so the split and the launch price don’t change. At 300 SOL, for example: {tokensOf(mid.presaleUnits)} {LANTERN_SYMBOL} to contributors, {tokensOf(mid.liquidityUnits)} + {formatSol(mid.liquidityLamports)} SOL in the pool, {tokensOf(mid.promotionUnits)} + {formatSol(mid.promotionLamports)} SOL for promotion and reserve: {tokensOf(mid.supplyUnits)} in total.</>,
    },
    {
      q: `Why does ${LANTERN_SYMBOL} launch ${fmtPct(LAUNCH_PREMIUM, 0)} above the presale price?`,
      a: <>The pool is seeded with {RAISED_SOL_SPLIT_PCT.liquidity}% of the SOL and half as many tokens as the presale sold: 0.6 SOL for every 50,000 {LANTERN_SYMBOL}, which is {LAUNCH_PRICE} SOL each against {PRESALE_PRICE} SOL in the presale. That holds at any raise between the caps. After launch the price is set by trading.</>,
    },
    {
      q: 'Can the hard cap be raised?',
      a: <>No. {fmtTokens(HARD_CAP_SOL)} SOL is the ceiling for the whole presale. Once it’s reached the page stops sending, and anything sent after is refunded.</>,
    },
    {
      q: 'How much SOL for a fee-rebate tier?',
      a: <>At {fmtTokens(TOKENS_PER_SOL)} {LANTERN_SYMBOL} per SOL: {LANTERN_TIERS.map((t, i) => `${t.name} (${fmtTokens(t.minBalance)}+) is ${fmtTokens(t.minBalance / TOKENS_PER_SOL)} SOL${i < LANTERN_TIERS.length - 1 ? ', ' : ''}`)}. {fmtTokens(tier(0).minBalance)}+ also marks a wallet as Early LP.</>,
    },
    {
      q: 'Where does the SOL go?',
      a: <>Into the {PRESALE_MULTISIG_LABEL} vault shown above. At launch {RAISED_SOL_SPLIT_PCT.liquidity}% is paired with {LANTERN_SYMBOL} in the liquidity pool and {RAISED_SOL_SPLIT_PCT.promotion}% funds promotion, marketing and the reserve.</>,
    },
  ];
  return (
    <section className="card presale-faq" aria-labelledby="presale-faq-title">
      <h2 id="presale-faq-title" className="section-title">Presale questions</h2>
      <dl className="faq">
        {faq.map((f) => <div key={f.q} className="faq-item"><dt>{f.q}</dt><dd>{f.a}</dd></div>)}
      </dl>
    </section>
  );
}

function ContributeBox({ status, problems, account, mine, raised }: {
  status: PresaleStatus; problems: boolean; account: ReturnType<typeof usePresaleAccount>; mine: ReturnType<typeof useContribution>; raised: bigint | null;
}) {
  const w = useLanternWallet();
  const [method, setMethod] = useState<'wallet' | 'manual'>('wallet');
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState<SendStage | null>(null);
  const [result, setResult] = useState<{ ok: boolean; title: string; text: string; signature: string | null } | null>(null);
  const amountId = useId();
  const addressSet = isPresaleAddressSet();

  const lamports = parseSol(amount);
  const walletLamports = ON_CHAIN && w.sol != null ? BigInt(Math.floor(w.sol * 1e9)) : null;
  const contributed = mine.value?.lamports ?? 0n;
  const check = checkContribution(lamports, { contributed, raised, walletLamports });
  const estimate = lamports > 0n ? allocationTokens(lamports, fixedRate ? 0n : (raised ?? 0n) + lamports) : 0;

  const blocked =
    status === 'paused' ? 'The presale is temporarily paused'
    : !ON_CHAIN ? 'Sending is off in the preview build'
    : !addressSet || problems ? 'The presale isn’t open yet'
    : status === 'upcoming' ? 'The presale hasn’t opened yet'
    : status === 'ended' ? 'The presale has ended'
    : account.status === 'error' ? 'Couldn’t read the presale wallet'
    : !account.value ? 'Checking the presale wallet…'
    : !account.value.isWallet ? 'The presale address isn’t a wallet'
    : w.status === 'connected' && mine.status === 'loading' ? 'Checking your earlier contributions…'
    : check.error;

  const send = async () => {
    // The button is disabled whenever `blocked` is set; this also stops any other path from sending.
    if (stage || blocked || status !== 'live') return;
    setResult(null);
    track('Transaction started', { action: 'presale' });
    const id = toast.loading('Confirm in your wallet', { description: `Send ${formatSol(lamports)} SOL to the ${LANTERN_SYMBOL} presale` });
    const view = (sig: string) => ({ label: `View on ${EXPLORER_NAME}`, onClick: () => window.open(EXPLORER_TX_URL(sig), '_blank', 'noopener,noreferrer') });
    try {
      const signature = await sendContribution(lamports, setStage);
      const text = `${formatSol(lamports)} SOL sent to the presale wallet. Your estimated allocation updates in a moment.`;
      toast.success('Contribution confirmed', { id, description: text, action: view(signature) });
      setResult({ ok: true, title: 'Contribution confirmed', text, signature });
      track('Transaction confirmed', { action: 'presale' });
      setAmount('');
    } catch (e) {
      const err = e instanceof PresaleSendError ? e : null;
      const f = err ? { title: ERROR_TITLE[err.kind], description: err.message } : describeWalletError(e, 'transaction');
      toast.error(f.title, { id, description: f.description, action: err?.signature ? view(err.signature) : undefined });
      setResult({ ok: false, title: f.title, text: f.description, signature: err?.signature ?? null });
      track('Transaction failed', { action: 'presale', reason: f.title });
    } finally {
      setStage(null);
      forgetPresaleReads(w.address ?? undefined);
      account.reload(true);
      mine.reload(true);
      refreshNow().catch(() => {});
    }
  };

  if (status === 'paused') {
    return (
      <section className="panel presale-buy" aria-labelledby="buy-title">
        <h2 id="buy-title" className="panel-title">Contribute</h2>
        <div className="presale-paused-box" role="status">
          <Icon as={PauseCircle} size="md" />
          <div>
            <p><b>Contributions are paused on this website.</b> {reopeningText()}.</p>
            <p>Until the presale reopens there’s no send button, presale address or QR code here.</p>
          </div>
        </div>
        <p className="field-hint">
          The pause is on this website only. The presale vault is an ordinary Squads vault on Solana, so SOL sent to it directly still arrives,
          but it isn’t a contribution: the snapshot lists it for a refund to the wallet that sent it. Please wait for the reopening.
        </p>
        <Link to="/roadmap" className="btn btn-secondary">See what we’re building <Icon as={ArrowRight} /></Link>
      </section>
    );
  }

  return (
    <section className="panel presale-buy" aria-labelledby="buy-title">
      <h2 id="buy-title" className="panel-title">Contribute</h2>
      <SafetyBanner />
      <div className="segmented segmented-md" role="group" aria-label="How to send">
        <button type="button" className="segmented-btn" aria-pressed={method === 'wallet'} onClick={() => setMethod('wallet')}>Send from wallet</button>
        <button type="button" className="segmented-btn" aria-pressed={method === 'manual'} onClick={() => setMethod('manual')}>Send manually</button>
      </div>

      {method === 'wallet' ? (
        <>
          <div className="field">
            <div className="field-row">
              <label htmlFor={amountId}>Amount</label>
              {w.status === 'connected' && w.sol != null && <span className="field-hint">Balance <b className="mono">{w.sol.toLocaleString('en-US', { maximumFractionDigits: 4 })}</b> SOL</span>}
            </div>
            <div className="amount-input">
              <input id={amountId} inputMode="decimal" autoComplete="off" placeholder="0" value={amount} disabled={!!stage}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))} />
              <span className="amount-unit">SOL</span>
            </div>
            <div className="quick-amounts" role="group" aria-label="Quick amounts">
              {QUICK.map((q) => (
                <button key={q} type="button" className="btn btn-secondary btn-sm" aria-pressed={amount === q} disabled={!!stage} onClick={() => setAmount(q)}>{q} SOL</button>
              ))}
            </div>
          </div>
          <dl className="quote">
            <div><dt>You send</dt><dd className="mono">{lamports > 0n ? `${formatSol(lamports)} SOL` : '–'}</dd></div>
            <div><dt>Estimated {LANTERN_SYMBOL} at TGE</dt><dd className="mono">{estimate > 0 ? fmtTokens(estimate) : '–'}</dd></div>
            <div><dt>Limits</dt><dd>{MIN_CONTRIBUTION_SOL}–{MAX_CONTRIBUTION_SOL} SOL per wallet</dd></div>
          </dl>
          {!fixedRate && <p className="field-hint">Pro rata: the estimate assumes no one else sends more; the final share depends on the total raised.</p>}
          <WalletAction label="Send SOL to Presale" onClick={send} disabledReason={blocked} busy={!!stage} />
          {stage && <p className="panel-hint" role="status"><span className="spinner" aria-hidden /> {STAGE_TEXT[stage]}</p>}
          {!stage && result && (
            <p className={`panel-hint${result.ok ? '' : ' panel-hint-warn'}`} role="status">
              <span><b>{result.title}.</b> {result.text}{result.signature && <> <a href={EXPLORER_TX_URL(result.signature)} target="_blank" rel="noopener noreferrer">View on {EXPLORER_NAME} <Icon as={ExternalLink} /></a></>}</span>
            </p>
          )}
          {w.status === 'connected' && contributed > 0n && !stage && (
            <p className="field-hint">This wallet has sent {formatSol(contributed)} SOL so far; it can send up to {formatSol(check.maxLamports)} SOL more.</p>
          )}
        </>
      ) : (
        <div className="presale-manual">
          {addressSet && status !== 'live' ? (
            <p className="presale-manual-locked">
              <Icon as={Lock} /> <span>The address to send to, with its copy button and QR code, appears here while the presale is live. You can already verify the vault above on {EXPLORER_NAME} and Squads.</span>
            </p>
          ) : addressSet ? (
            <>
              <p className="field-hint">Send SOL to this address from a self-custody wallet. The same limits apply ({MIN_CONTRIBUTION_SOL}–{MAX_CONTRIBUTION_SOL} SOL per wallet), and {LANTERN_SYMBOL} goes to the wallet you send from.</p>
              <div className="presale-address">
                <span className="custody-badge"><Icon as={ShieldCheck} /> {PRESALE_MULTISIG_LABEL}</span>
                <code className="mono">{PRESALE_WALLET_ADDRESS}</code>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyWithToast(PRESALE_WALLET_ADDRESS, 'Presale address')}>
                  <Icon as={Copy} /> Copy address
                </button>
              </div>
              <div className="presale-qr"><QrCode value={PRESALE_WALLET_ADDRESS} label={`QR code of the presale address ${PRESALE_WALLET_ADDRESS}`} /></div>
              <p className="field-hint">Check the address on your wallet’s confirmation screen before you send. After sending, look it up under Your contribution.</p>
            </>
          ) : (
            <p className="muted">The presale address appears here once it’s published.</p>
          )}
        </div>
      )}
    </section>
  );
}

function ContributionResult({ c, raised }: { c: Contribution; raised: bigint | null }) {
  const tokens = allocationTokens(c.lamports, fixedRate ? 0n : raised ?? c.lamports);
  return (
    <>
      <dl className="quote">
        <div><dt>SOL sent</dt><dd className="mono">{formatSol(c.lamports)} SOL</dd></div>
        <div><dt>Estimated {LANTERN_SYMBOL}</dt><dd className="mono">{c.lamports > 0n ? fmtTokens(tokens) : '–'}</dd></div>
      </dl>
      {c.txs.length > 0 && (
        <ol className="activity-list presale-txs">
          {c.txs.map((t) => (
            <li key={t.signature} className="activity-row">
              <span className="activity-what">{formatSol(t.lamports)} SOL</span>
              <span className="activity-meta">{t.time && <RelTime iso={new Date(t.time * 1000).toISOString()} />}<TxLink sig={t.signature} /></span>
            </li>
          ))}
        </ol>
      )}
      {!c.complete && <p className="field-hint">This wallet has a long history, so only its recent transactions were checked: the total may be higher.</p>}
      {!fixedRate && c.lamports > 0n && <p className="field-hint">Pro rata: the estimate uses the amount raised so far and changes as others contribute.</p>}
    </>
  );
}

function YourContribution({ connected, reads, mine, raised }: {
  connected: string | null; reads: boolean; mine: ReturnType<typeof useContribution>; raised: bigint | null;
}) {
  const w = useLanternWallet();
  const [input, setInput] = useState('');
  const [lookup, setLookup] = useState<string | null>(null);
  const other = useContribution(reads ? lookup : null);
  const inputId = useId();
  const invalid = input.trim() !== '' && !isValidAddress(input.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const a = input.trim();
    if (a && isValidAddress(a)) setLookup(a);
  };
  return (
    <section className="card presale-mine" aria-labelledby="mine-title">
      <h2 id="mine-title" className="section-title">Your contribution</h2>
      {!reads ? (
        <p className="muted">Contributions are read from Solana once the presale wallet is published{ON_CHAIN ? '' : ', on the live site'}.</p>
      ) : connected ? (
        mine.status === 'error' ? <p className="panel-hint panel-hint-warn">{mine.error} <button type="button" className="link-btn" onClick={() => mine.reload(true)}>Try again</button></p>
        : mine.value ? <ContributionResult c={mine.value} raised={raised} />
        : <p className="panel-hint" role="status"><span className="spinner" aria-hidden /> Reading your transfers to the presale wallet…</p>
      ) : (
        <p className="muted">
          <button type="button" className="link-btn" onClick={() => w.openModal('connect')}>Connect your wallet</button> to see what it has sent, or check any address below.
        </p>
      )}
      {reads && (
        <form className="field presale-lookup" onSubmit={submit}>
          <label htmlFor={inputId}>Check any wallet address</label>
          <div className="presale-lookup-row">
            <input id={inputId} className="mono" autoComplete="off" spellCheck={false} placeholder="Wallet address" value={input}
              onChange={(e) => setInput(e.target.value)} aria-invalid={invalid || undefined} />
            <button type="submit" className="btn btn-secondary" disabled={!input.trim() || invalid || other.status === 'loading'}>Check</button>
          </div>
          {invalid && <p className="field-error">That isn’t a Solana address.</p>}
          {lookup && other.status === 'loading' && <p className="panel-hint" role="status"><span className="spinner" aria-hidden /> Reading transfers…</p>}
          {lookup && other.status === 'error' && <p className="panel-hint panel-hint-warn">{other.error}</p>}
          {lookup && other.value && other.address === lookup && <ContributionResult c={other.value} raised={raised} />}
        </form>
      )}
    </section>
  );
}
