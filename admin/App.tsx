/** The admin panel's shell: status bar, setup banners and the four tabs. */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ENV, rpcHealth } from './lib/data.ts';
import { useResource } from './lib/useResource.ts';
import { MarketsTab } from './tabs/MarketsTab.tsx';
import { PresaleTab } from './tabs/PresaleTab.tsx';
import { ReadinessTab } from './tabs/ReadinessTab.tsx';
import { WalletsTab } from './tabs/WalletsTab.tsx';
import { clock } from './ui.tsx';

const TABS = [
  ['presale', 'Presale command center'],
  ['wallets', 'Protocol wallet & multisig'],
  ['markets', 'Live markets'],
  ['readiness', 'Pre-launch readiness'],
] as const;
type Tab = (typeof TABS)[number][0];
const AUTO_KEY = 'lantern-admin-auto-refresh';
const AUTO_OPTIONS = [[0, 'Off'], [60, 'Every 60 s'], [300, 'Every 5 min']] as const;

const tabFromHash = (): Tab => (TABS.find(([id]) => `#${id}` === window.location.hash)?.[0] ?? 'presale');

export function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [tick, setTick] = useState(0);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  // Off by default, to spare RPC credits.
  const [auto, setAuto] = useState<number>(() => Number(localStorage.getItem(AUTO_KEY)) || 0);
  const health = useResource('health', rpcHealth, tick);

  const refresh = useCallback(() => {
    setTick((t) => t + 1);
    setRefreshedAt(Date.now());
  }, []);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    localStorage.setItem(AUTO_KEY, String(auto));
    if (!auto) return;
    const id = setInterval(refresh, auto * 1000);
    return () => clearInterval(id);
  }, [auto, refresh]);

  const h = health.data;
  const rpcTone = health.loading && !h ? 'muted' : h?.ok && h.mainnet ? 'ok' : 'bad';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/logo-mark.svg" alt="" width={22} height={22} />
          <b>Lantern</b> <span className="muted">Admin</span>
        </div>
        <span className="pill pill-local" title="Served on 127.0.0.1 only. Reads Solana; can't sign or send.">LOCAL ONLY (127.0.0.1) • READ-ONLY</span>
        <div className="rpc" title={h?.error ?? undefined}>
          <span className={`dot dot-${rpcTone}`} aria-hidden />
          <span>RPC {ENV.rpcHost}</span>
          <span className="muted">
            {h ? (h.ok ? `${h.ms} ms · slot ${h.slot?.toLocaleString('en-US')}${h.mainnet ? ' · mainnet' : ' · NOT mainnet'}` : 'unreachable') : 'checking…'}
          </span>
        </div>
        <div className="refresh">
          <span className="muted">Last refresh {clock(refreshedAt)}</span>
          <button type="button" className="btn btn-primary" onClick={refresh}><RefreshCw size={14} /> Refresh now</button>
          <label className="auto">
            <span className="muted">Auto</span>
            <select value={auto} onChange={(e) => setAuto(Number(e.target.value))} aria-label="Auto-refresh">
              {AUTO_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
      </header>

      {(!ENV.rpcConfigured || ENV.problems.length > 0 || h?.mainnet === false) && (
        <div className="banners">
          {!ENV.rpcConfigured && (
            <div className="banner banner-warn">
              <b>Using the public mainnet RPC.</b> {ENV.rpcProblem ?? 'No VITE_ADMIN_RPC_URL in .env.local.'} It’s rate-limited and may refuse large reads
              (the markets list, long histories). Copy <code>.env.local.example</code> to <code>.env.local</code>, add a Helius mainnet URL, then restart <code>npm run admin</code>.
            </div>
          )}
          {ENV.problems.map((p) => <div key={p} className="banner banner-warn">{p}</div>)}
          {h?.mainnet === false && <div className="banner banner-bad"><b>This RPC isn’t Solana mainnet.</b> Every figure below would be wrong: fix VITE_ADMIN_RPC_URL.</div>}
        </div>
      )}

      <nav className="tabs" role="tablist" aria-label="Admin sections">
        {TABS.map(([id, label]) => (
          <a key={id} href={`#${id}`} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''}>{label}</a>
        ))}
      </nav>

      <main className="content">
        {tab === 'presale' && <PresaleTab tick={tick} />}
        {tab === 'wallets' && <WalletsTab tick={tick} />}
        {tab === 'markets' && <MarketsTab tick={tick} />}
        {tab === 'readiness' && <ReadinessTab tick={tick} />}
      </main>
      <footer className="foot muted">Read-only: nothing here holds a key or can sign. Multisig actions happen in app.squads.so on your own device.</footer>
    </div>
  );
}
