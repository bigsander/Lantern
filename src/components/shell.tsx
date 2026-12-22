import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Snowflake, WifiOff } from 'lucide-react';
import { useLanternWallet } from '../wallet/WalletContext';
import { CLUSTER_LABEL, DEVNET_EXPLORER_ACCOUNT_URL, DEVNET_PROGRAM_ID, EXPLORER_ACCOUNT_URL, IS_DEVNET, IS_MAINNET, PROGRAM_ID, USDC_LABEL } from '../config';
import { fmtUsdc, shortAddress } from '../lib/format';
import { Icon } from './Icon';
import { ReferralTracker } from './ReferralTracker';
import { Address } from './Address';
import { BRAND_AMBER, FLAME_PATH, LOGO_HEIGHT, LOGO_WIDTH, MARK_PATH, WORDMARK_PATH, WORDMARK_STROKE } from '../brand/logo';
import { TokenBanner } from './TokenRebate';
import { LanternUtilityButton } from './LanternUtility';
import { PRIVACY, TERMS } from '../content/legal';
import { SocialLinks } from './SocialLinks';
import { SEASON } from '../config/season';
import { SEASON_ACTIVE } from '../lib/season';
import { useTxPending } from '../lib/txActivity';
import { usePresaleStatus } from '../lib/usePresaleStatus';
import { LANTERN_SYMBOL } from '../config/lanternToken';

/**
 * The Lantern logo: the lantern mark with its amber flame, and the "Lantern" wordmark, in currentColor
 * (white on Lantern's dark background). Transparent, so no box shows around it. Pass `label` where no
 * text names it.
 */
export function LanternLogo({ height = 30, label }: { height?: number; label?: string }) {
  return (
    <svg
      viewBox={`0 0 ${LOGO_WIDTH} ${LOGO_HEIGHT}`} height={height} width={Math.round((height * LOGO_WIDTH) / LOGO_HEIGHT)}
      className="lantern-logo" fill="currentColor"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <path d={MARK_PATH} />
      <path d={FLAME_PATH} fill={BRAND_AMBER} />
      <path d={WORDMARK_PATH} stroke="currentColor" strokeWidth={WORDMARK_STROKE} strokeLinejoin="miter" />
    </svg>
  );
}

const NAV = [
  { to: '/markets', label: 'Markets' },
  { to: '/vault', label: 'Vaults' },
  { to: '/propose', label: 'Propose' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/referrals', label: 'Referrals' },
  { to: '/roadmap', label: 'Roadmap' },
];

/**
 * The main links, plus "Presale" last while the presale is upcoming, live or paused (with a green dot
 * only while it's live). On phones the row scrolls sideways: a live presale's link comes first there,
 * the edges fade where there's more to see, and the current page's link is kept in view.
 */
export function MainNav() {
  const presale = usePresaleStatus();
  const showPresale = presale === 'live' || presale === 'upcoming' || presale === 'paused';
  const ref = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const { pathname } = useLocation();

  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const check = () => {
      const before = nav.scrollLeft > 2;
      const after = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
      setMore((m) => (m.before === before && m.after === after ? m : { before, after }));
    };
    check();
    nav.addEventListener('scroll', check, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    resize?.observe(nav);
    return () => {
      nav.removeEventListener('scroll', check);
      resize?.disconnect();
    };
  }, [showPresale]);

  useEffect(() => {
    const nav = ref.current;
    const link = nav?.querySelector<HTMLElement>('.nav-link.is-active');
    if (!nav || !link || nav.scrollWidth <= nav.clientWidth) return;
    const box = nav.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    if (at.left < box.left) nav.scrollLeft -= box.left - at.left + 16;
    else if (at.right > box.right) nav.scrollLeft += at.right - box.right + 16;
  }, [pathname, showPresale]);

  return (
    <nav ref={ref} className={`main-nav has-presale${presale === 'live' ? ' presale-live' : ''}${more.before ? ' more-before' : ''}${more.after ? ' more-after' : ''}`} aria-label="Main">
      {NAV.map((n) => (
        <NavLink key={n.to} to={n.to} className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}>
          {n.label}
        </NavLink>
      ))}
      {showPresale && (
        <NavLink
          to="/presale" className={({ isActive }) => `nav-link nav-presale${isActive ? ' is-active' : ''}`}
          title={presale === 'live' ? `The ${LANTERN_SYMBOL} presale is live` : presale === 'paused' ? `The ${LANTERN_SYMBOL} presale is temporarily paused` : `The ${LANTERN_SYMBOL} presale opens soon`}
        >
          {presale === 'live' && <span className="live-indicator" aria-hidden />}
          Presale
          {presale === 'live' && <span className="sr-only"> (live now)</span>}
          {presale === 'paused' && <span className="sr-only"> (paused)</span>}
        </NavLink>
      )}
    </nav>
  );
}

export function WalletButton({ block = false }: { block?: boolean }) {
  const w = useLanternWallet();
  const pending = useTxPending();
  const cls = `btn ${block ? 'btn-block ' : ''}`;
  if (w.status === 'disconnected')
    return (
      <button type="button" className={cls + 'btn-primary'} aria-label="Connect wallet" onClick={() => w.openModal('connect')} onPointerEnter={w.prefetch} onFocus={w.prefetch}>
        {/* One text item, no icon: the label sits exactly in the middle of the pill. */}
        <span>Connect<span className="wallet-label-more"> wallet</span></span>
      </button>
    );
  if (w.status === 'connecting')
    return (
      <button type="button" className={cls + 'btn-primary'} disabled aria-busy="true">
        <span className="spinner" aria-hidden /> Connecting…
      </button>
    );
  if (w.status === 'wrong-network')
    return (
      <button type="button" className={cls + 'btn-warn'} onClick={() => w.openModal('account')}>
        <Icon as={AlertTriangle} size="md" /> Wrong network
      </button>
    );
  return (
    <button type="button" className={cls + 'btn-account' + (pending ? ' is-pending' : '')} onClick={() => w.openModal('account')} aria-busy={pending || undefined}
      aria-label={`Wallet ${w.address}${pending ? ', transaction in progress' : ''}. Open wallet details`}
      title={pending ? 'A transaction is in progress: approve it in your wallet if it asks.' : undefined}>
      {pending ? <span className="spinner" aria-hidden /> : <span className="status-dot" aria-hidden />} <span className="mono">{shortAddress(w.address ?? '')}</span>
      {pending && <span className="wallet-pending" aria-hidden>Pending</span>}
    </button>
  );
}

export function BalanceChip() {
  const w = useLanternWallet();
  if (w.status !== 'connected' || w.balanceError) return null;
  return (
    <span className="balance-chip">
      <span className="sr-only">USDC balance: </span>
      <span className="mono">{w.usdc == null ? '–' : fmtUsdc(w.usdc, 2)}</span> <span className="unit">{USDC_LABEL}</span>
    </span>
  );
}

export function AppHeader() {
  return (
    <header className="app-header">
      <div className="container header-inner">
        <div className="brand-wrap">
          <Link to="/" className="brand" aria-label="Lantern home">
            <LanternLogo height={30} />
          </Link>
          {IS_DEVNET && (
            <Link to="/how-it-works#devnet" className="beta-badge" title="Devnet beta: Lantern runs on Solana devnet with test USDC, no real money. How to try it">
              Devnet beta
            </Link>
          )}
          {SEASON_ACTIVE && <span className="season-chip"><Icon as={Snowflake} /> {SEASON.label}</span>}
        </div>
        <MainNav />
        <div className="header-actions">
          <LanternUtilityButton />
          <BalanceChip />
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Sits under the header and only appears when something needs attention. */
export function NetworkBanner() {
  const w = useLanternWallet();
  const online = useOnline();
  if (w.status === 'wrong-network')
    return (
      <div className="net-banner net-banner-warn" role="alert">
        <div className="container net-banner-inner">
          <Icon as={AlertTriangle} />
          <p>
            <strong>Your wallet is on the wrong network.</strong> Lantern runs on {CLUSTER_LABEL}. Switch network in your wallet’s settings to trade or fund.
          </p>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => w.openModal('account')}>
            How to fix
          </button>
        </div>
      </div>
    );
  if (!online)
    return (
      <div className="net-banner net-banner-error" role="alert">
        <div className="container net-banner-inner">
          <Icon as={WifiOff} />
          <p><strong>You’re offline.</strong> Prices and balances can’t update. Check your internet connection; the page refreshes its data when you’re back.</p>
        </div>
      </div>
    );
  return null;
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <LanternLogo height={28} label="Lantern" />
          <SocialLinks />
        </div>
        <nav className="footer-links" aria-label="Footer">
          <Link to="/how-it-works">How it works</Link>
          <Link to="/markets">Markets</Link>
          <Link to="/propose">Propose a market</Link>
          <Link to="/leaderboard">Leaderboard</Link>
          <Link to="/referrals">Referrals</Link>
          <Link to="/how-it-works#control">Who controls what</Link>
          <Link to="/how-it-works#risks">Risks</Link>
          {/* Shown once their text exists in src/content/legal.ts. */}
          {TERMS && <Link to="/terms">Terms of use</Link>}
          {PRIVACY && <Link to="/privacy">Privacy</Link>}
        </nav>
        {PROGRAM_ID ? (
          <p className="footer-program">
            Lantern program <Address address={PROGRAM_ID} kind="Program address" />
            <a href={EXPLORER_ACCOUNT_URL(PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
              Solscan <Icon as={ExternalLink} />
            </a>
          </p>
        ) : DEVNET_PROGRAM_ID ? (
          <p className="footer-program">
            Lantern program, devnet test deployment <Address address={DEVNET_PROGRAM_ID} kind="Devnet program address" />
            <a href={DEVNET_EXPLORER_ACCOUNT_URL(DEVNET_PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
              Solana Explorer <Icon as={ExternalLink} />
            </a>
          </p>
        ) : null}
        <p className="footer-note">
          {IS_MAINNET
            ? 'Markets run on the Lantern program on Solana mainnet, with USDC. Prediction markets carry risk: only use money you can afford to lose, and check they’re allowed where you live.'
            : IS_DEVNET
            ? 'Devnet build. Markets run on the Lantern program on Solana devnet, with test USDC from the faucet in your wallet menu; nothing here is real money. Prediction markets carry risk: only use money you can afford to lose, and check they’re allowed where you live.'
            : 'Preview build. Markets run on a preview ledger in your browser with test USDC, under the same rules as the Lantern program; nothing is sent on-chain. Prediction markets carry risk: only use money you can afford to lose, and check they’re allowed where you live.'}
        </p>
      </div>
    </footer>
  );
}

/** Shown for the split second a page's code is loading: the page outline, not a spinner. */
function PageFallback() {
  return (
    <div className="container page" aria-busy="true" aria-label="Loading page">
      <span className="skeleton" style={{ width: 240, height: 36 }} />
      <span className="skeleton mt-16" style={{ width: '60%', height: 18 }} />
      <span className="skeleton mt-16" style={{ width: '100%', height: 240 }} />
    </div>
  );
}

/** New page: back to the top, or to the #section in the link (pages load lazily, so wait for it to render). */
function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    let frame = 0;
    let tries = 0;
    const scroll = () => {
      const target = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (target) target.scrollIntoView();
      else if (tries++ < 120) frame = requestAnimationFrame(scroll);
    };
    scroll();
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash]);
  return null;
}

/**
 * A short fade when the page changes (not on first load, not for #anchors, not with reduced motion):
 * opacity only, 180 ms ease-out, so it never shifts layout or fixed elements.
 */
function useRouteFade() {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    ref.current?.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  }, [pathname]);
  return ref;
}

export function AppShell() {
  const mainRef = useRouteFade();
  return (
    <>
      <ReferralTracker />
      <a href="#main" className="skip-link">Skip to content</a>
      <ScrollToTop />
      <AppHeader />
      <NetworkBanner />
      <TokenBanner />
      <main id="main" tabIndex={-1} ref={mainRef}>
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
