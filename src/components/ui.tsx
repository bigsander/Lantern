import { createContext, useContext, useId, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertCircle, Info, RefreshCw, Search, Wallet, X } from 'lucide-react';
import { useLanternWallet } from '../wallet/WalletContext';
import { STAGE_LABEL, type Stage } from '../data/types';
import { CLUSTER_LABEL, IS_DEVNET, NO_SOL, ON_CHAIN, SOL_FAUCET_URL } from '../config';
import { Icon } from './Icon';

export function PageIntro({ title, lede, children }: { title: string; lede?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-intro">
      <div>
        <h1>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {children && <div className="page-intro-actions">{children}</div>}
    </div>
  );
}

export function Skeleton({ w, h = 14, className = '' }: { w?: number | string; h?: number | string; className?: string }) {
  return <span className={`skeleton ${className}`} style={{ width: w, height: h }} aria-hidden />;
}

/**
 * One figure. `empty` replaces a figure that is zero with what that means and what changes it (e.g.
 * "None open" / "Opens when a vault fills"), so a new network reads as early rather than broken.
 * It never stands in for a number: pass it only when the real value is 0. `hint` is a short line under
 * a figure that isn't zero (e.g. what it's made of).
 */
export interface StatItem { label: string; value: ReactNode; unit?: string; hint?: ReactNode; empty?: { text: string; hint?: ReactNode } }

export function StatRow({ items, loading = false, label, mobileCols = 4 }: { items: StatItem[]; loading?: boolean; label: string; mobileCols?: 2 | 4 }) {
  return (
    <dl className={`stat-row${mobileCols === 2 ? ' stat-row-m2' : ''}`} aria-label={label} aria-busy={loading}>
      {items.map((s) => (
        <div className="stat" key={s.label}>
          <dt>{s.label}</dt>
          <dd>
            {loading ? <Skeleton w={80} h={26} /> : s.empty ? (
              <>
                <span className="stat-value is-empty">{s.empty.text}</span>
                {s.empty.hint && <span className="stat-hint">{s.empty.hint}</span>}
              </>
            ) : (
              <>
                <span className="stat-value">{s.value}</span>
                {s.unit && <span className="stat-unit">{s.unit}</span>}
                {s.hint && <span className="stat-hint">{s.hint}</span>}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon" aria-hidden>{icon}</div>}
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action && <div className="empty-actions">{action}</div>}
    </div>
  );
}

/** Says what failed and what to do next. */
export function ErrorState({ title, error, onRetry }: { title: string; error?: Error; onRetry?: () => void }) {
  return (
    <div className="empty-state error-state" role="alert">
      <div className="empty-icon" aria-hidden><Icon as={AlertCircle} size="lg" /></div>
      <h2>{title}</h2>
      <p>
        {error?.message || 'Lantern couldn’t reach the Solana network.'} Check your internet connection and press Try again. If it keeps failing,
        Solana may be busy: wait a minute and retry.
      </p>
      {onRetry && (
        <div className="empty-actions">
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <Icon as={RefreshCw} size="md" /> Try again
          </button>
        </div>
      )}
    </div>
  );
}

export function SegmentedControl<T extends string>({ label, options, value, onChange, size = 'md' }: {
  label: string; options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; size?: 'md' | 'lg';
}) {
  return (
    <div className={`segmented segmented-${size}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="segmented-btn" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function FilterTabs<T extends string>({ label, options, value, onChange }: {
  label: string; options: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="filter-tabs" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="filter-tab" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count != null && <span className="filter-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchBar({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="search">
      <Icon as={Search} size="md" />
      <label htmlFor={id} className="sr-only">{label}</label>
      <input ref={ref} id={id} type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" />
      {value && (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
        >
          <Icon as={X} size="md" />
        </button>
      )}
    </div>
  );
}

export function StageBadge({ stage }: { stage: Stage }) {
  return <span className={`stage-badge stage-${stage}`}>{STAGE_LABEL[stage]}</span>;
}

/**
 * The one action button every panel uses. It always shows the right thing for the
 * wallet's state: Connect, Connecting, Wrong network, or the action itself. When the
 * action is blocked, the button says why and `hint` says what to do about it.
 */
/** The sample market whose panels are showing, if any: see SampleMarketActions. */
const SampleMarket = createContext<{ slug: string; open: boolean } | null>(null);

/**
 * Wraps a market's action panels. For a sample market (config: INCLUDE_SEED_MARKETS_ON_MAINNET) every
 * WalletAction inside shows a disabled button and says why, whatever the wallet's state, so nothing
 * can be signed or sent for a market that isn't on-chain. Quotes and inputs still work.
 */
export function SampleMarketActions({ m, children }: { m: { id: string; stage: Stage; sample?: boolean }; children: ReactNode }) {
  const value = m.sample ? { slug: m.id, open: m.stage === 'funding' || m.stage === 'trading' } : null;
  return <SampleMarket.Provider value={value}>{children}</SampleMarket.Provider>;
}

export function WalletAction({ label, onClick, disabledReason, hint, busy = false, tone = 'primary' }: {
  label: string; onClick: () => void; disabledReason?: string | null; hint?: ReactNode; busy?: boolean; tone?: 'primary' | 'yes' | 'no';
}) {
  const w = useLanternWallet();
  const sample = useContext(SampleMarket);
  const noteId = useId();
  if (sample)
    return (
      <>
        <button type="button" className="btn btn-secondary btn-block btn-lg" disabled aria-describedby={noteId}>
          {label}: demo market
        </button>
        <p className="panel-hint" id={noteId} role="note">
          <Icon as={Info} />
          <span>
            This is a demo market, shown so you can see how Lantern works. It isn’t on Solana, so it can’t be funded, traded or settled.
            {/* An open question can be proposed for real; a closed one is about a date that has passed. */}
            {sample.open && <> <Link to={`/propose?sample=${encodeURIComponent(sample.slug)}`}>Propose it on-chain</Link></>}
          </span>
        </p>
      </>
    );
  if (w.status === 'disconnected')
    return (
      <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => w.openModal('connect')} onPointerEnter={w.prefetch} onFocus={w.prefetch}>
        <Icon as={Wallet} size="md" /> Connect wallet
      </button>
    );
  if (w.status === 'connecting')
    return (
      <button type="button" className="btn btn-primary btn-block btn-lg" disabled aria-busy="true">
        <span className="spinner" aria-hidden /> Connecting…
      </button>
    );
  if (w.status === 'wrong-network')
    return (
      <>
        <button type="button" className="btn btn-warn btn-block btn-lg" onClick={() => w.openModal('account')}>
          Switch to {CLUSTER_LABEL}
        </button>
        <p className="panel-hint">Change the network in your wallet’s settings, then come back.</p>
      </>
    );
  // On-chain: a wallet with no SOL can't pay a single network fee, so say how to get some first.
  const noSol = ON_CHAIN && w.sol != null && w.sol < NO_SOL;
  return (
    <>
      <button type="button" className={`btn btn-${tone} btn-block btn-lg`} onClick={onClick} disabled={!!disabledReason || busy || noSol} aria-busy={busy}>
        {busy ? (<><span className="spinner" aria-hidden /> Confirm in your wallet…</>) : noSol ? (IS_DEVNET ? 'Get devnet SOL first' : 'Add SOL for fees first') : disabledReason || label}
      </button>
      {!busy && noSol ? (
        <p className="panel-hint panel-hint-warn" role="status">
          {IS_DEVNET ? (
            <span>
              Network fees are paid in SOL, and this wallet has none on devnet. Get some free at{' '}
              <a href={SOL_FAUCET_URL} target="_blank" rel="noopener noreferrer">{SOL_FAUCET_URL.replace('https://', '')}</a> (choose Devnet), then come back.
            </span>
          ) : (
            <span>Network fees are paid in SOL, and this wallet has none. Add a little SOL to it (0.01 SOL covers many transactions), then come back. <Link to="/how-it-works#get-started">How to get SOL</Link></span>
          )}
        </p>
      ) : !busy && disabledReason && hint && <p className="panel-hint panel-hint-warn" role="status">{hint}</p>}
    </>
  );
}
