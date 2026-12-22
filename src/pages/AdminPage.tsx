import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  fetchAdminState,
  saveAdminState,
  type AdminConfig,
  type EffectiveOffsets,
  type GhostDepositRecord,
  type GhostMarket,
} from '../lib/adminClient';
import '../styles/admin.css';

const SESSION_KEY = 'lantern_admin_token';

function createEmptyMarket(): GhostMarket {
  return {
    id: `ghost-${Date.now()}`,
    title: '',
    category: 'Crypto',
    status: 'funding',
    asset: 'USDC',
    targetAmount: 1000,
    baseFundedAmount: 250,
    baseVolume24h: 0,
    yesOdds: 55,
    endDate: '2027-01-31',
    visible: true,
    createdAt: Date.now(),
  };
}

type AdminLang = 'sl' | 'en';

const ADMIN_COPY: Record<AdminLang, Record<string, string>> = {
  sl: {
    saveAll: 'Shrani vse spremembe',
    refresh: 'Osveži',
    signOut: 'Odjava',
    savedToast: 'Shranjeno v Redis — spremembe so takoj aktivne v živo.',
    sec1: '1. Presale & Globalni števci',
    presaleOffset: 'Presale Base SOL (odmik)',
    vaultsOffset: 'In Vaults odmik (USDC)',
    volumeOffset: '24h Volume odmik (USDC)',
    treasuryWallet: 'Treasury denarnica (SOL/USDC vplačila)',
    autoGrowth: 'Vklopi počasno samodejno rast številk (po urah)',
    ghostBotToggle: 'Vklopi Ghost Volume bota (samodejni promet)',
    effPresale: 'Efektivni Presale odmik:',
    effVaults: 'In Vaults odmik:',
    effVolume: '24h Volume odmik:',
    sec2: '2. Off-Chain (Ghost) Vaulti & Trgi',
    questionLabel: 'Vprašanje / Ime trga ali valute',
    categoryLabel: 'Kategorija',
    statusLabel: 'Status',
    assetLabel: 'Valuta vplačila',
    targetLabel: 'Ciljni znesek (Target)',
    initialTvlLabel: 'Začetno napolnjeno (TVL)',
    vol24Label: '24h Volumen',
    yesOddsLabel: 'YES kvota (%)',
    endDateLabel: 'Datum zaključka',
    addAndSave: '+ Dodaj in shrani',
    visible: 'Viden',
    toggleStatus: 'Preklopi status',
    deleteItem: 'Izbriši',
    fundedUsdc: 'Napolnjeno (USDC)',
    targetUsdc: 'Cilj (USDC)',
    sec3: '3. Odmiki za prave On-Chain trge',
    slugLabel: 'On-chain Market slug ali naslov',
    addTvlOffset: '+ TVL odmik (USDC)',
    addVolOffset: '+ 24h Volume odmik (USDC)',
    addOffset: '+ Dodaj odmik',
    sec4: '4. Dnevnik vplačil v Ghost Vaulte',
    marketId: 'Trg ID',
    amount: 'Znesek',
    wallet: 'Denarnica',
    tx: 'Transakcija',
    noDeposits: 'Še ni zabeleženih vplačil.',
  },
  en: {
    saveAll: 'Save all changes',
    refresh: 'Refresh',
    signOut: 'Sign out',
    savedToast: 'Saved to Redis — changes are live immediately.',
    sec1: '1. Presale & Global Counters',
    presaleOffset: 'Presale Base SOL (offset)',
    vaultsOffset: 'In Vaults offset (USDC)',
    volumeOffset: '24h Volume offset (USDC)',
    treasuryWallet: 'Treasury wallet (SOL/USDC deposits)',
    autoGrowth: 'Enable slow auto-growth (hourly)',
    ghostBotToggle: 'Enable Ghost Volume bot (auto activity)',
    effPresale: 'Effective Presale offset:',
    effVaults: 'In Vaults offset:',
    effVolume: '24h Volume offset:',
    sec2: '2. Off-Chain (Ghost) Vaults & Markets',
    questionLabel: 'Question / Market or asset name',
    categoryLabel: 'Category',
    statusLabel: 'Status',
    assetLabel: 'Deposit asset',
    targetLabel: 'Target amount',
    initialTvlLabel: 'Initial TVL',
    vol24Label: '24h Volume',
    yesOddsLabel: 'YES odds (%)',
    endDateLabel: 'Resolution date',
    addAndSave: '+ Add & save',
    visible: 'Visible',
    toggleStatus: 'Toggle status',
    deleteItem: 'Delete',
    fundedUsdc: 'Funded (USDC)',
    targetUsdc: 'Target (USDC)',
    sec3: '3. Offsets for Live On-Chain Markets',
    slugLabel: 'On-chain market slug or title',
    addTvlOffset: '+ TVL offset (USDC)',
    addVolOffset: '+ 24h Volume offset (USDC)',
    addOffset: '+ Add offset',
    sec4: '4. Ghost Vault Deposit Log',
    marketId: 'Market ID',
    amount: 'Amount',
    wallet: 'Wallet',
    tx: 'Transaction',
    noDeposits: 'No deposits recorded yet.',
  },
};

const ADMIN_LANG_STORAGE_KEY = 'lantern_admin_lang';

export default function AdminPage() {
  const [secretInput, setSecretInput] = useState('');

  const [lang, setLang] = useState<AdminLang>(() => {
    try {
      const saved = window.localStorage.getItem(ADMIN_LANG_STORAGE_KEY);
      return saved === 'en' ? 'en' : 'sl';
    } catch {
      return 'sl';
    }
  });

  const t = (key: string) => ADMIN_COPY[lang][key] ?? ADMIN_COPY.sl[key] ?? key;

  const toggleLang = (next: AdminLang) => {
    setLang(next);
    try {
      window.localStorage.setItem(ADMIN_LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };
  const [token, setToken] = useState<string>(() => sessionStorage.getItem(SESSION_KEY) ?? '');
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [effective, setEffective] = useState<EffectiveOffsets | null>(null);
  const [deposits, setDeposits] = useState<GhostDepositRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newMarket, setNewMarket] = useState<GhostMarket>(createEmptyMarket);
  const [overrideId, setOverrideId] = useState('');
  const [overrideTvl, setOverrideTvl] = useState('0');
  const [overrideVol, setOverrideVol] = useState('0');

  const load = useCallback(async (authToken: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminState(authToken);
      setConfig(data.config);
      setEffective(data.effective);
      setDeposits(data.deposits);
      setToken(authToken);
      sessionStorage.setItem(SESSION_KEY, authToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prijava ni uspela.');
      sessionStorage.removeItem(SESSION_KEY);
      setToken('');
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) void load(saved);
  }, [load]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    if (!secretInput.trim()) return;
    await load(secretInput.trim());
  }

  function handleLogout() {
    sessionStorage.removeItem(SESSION_KEY);
    setToken('');
    setConfig(null);
    setSecretInput('');
  }

  async function handleSave(nextConfig?: AdminConfig) {
    const target = nextConfig ?? config;
    if (!target || !token) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveAdminState(token, target);
      setConfig(res.config);
      setEffective(res.effective);
      setNotice('Shranjeno v Redis — spremembe so takoj aktivne v živo.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Napaka pri shranjevanju.');
    } finally {
      setSaving(false);
    }
  }

  function addGhostMarket(e: FormEvent) {
    e.preventDefault();
    if (!config || !newMarket.title.trim()) return;
    const created: GhostMarket = {
      ...newMarket,
      id: `ghost-${Date.now()}`,
      title: newMarket.title.trim(),
      createdAt: Date.now(),
    };
    const next: AdminConfig = { ...config, ghostMarkets: [created, ...config.ghostMarkets] };
    setConfig(next);
    setNewMarket(createEmptyMarket());
    void handleSave(next);
  }

  function updateGhostMarket(id: string, patch: Partial<GhostMarket>) {
    if (!config) return;
    setConfig({
      ...config,
      ghostMarkets: config.ghostMarkets.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  }

  function deleteGhostMarket(id: string) {
    if (!config) return;
    const next: AdminConfig = {
      ...config,
      ghostMarkets: config.ghostMarkets.filter((m) => m.id !== id),
    };
    setConfig(next);
    void handleSave(next);
  }

  function addOverride(e: FormEvent) {
    e.preventDefault();
    if (!config || !overrideId.trim()) return;
    const next: AdminConfig = {
      ...config,
      onChainOverrides: {
        ...config.onChainOverrides,
        [overrideId.trim()]: {
          tvlOffsetUsdc: Number(overrideTvl) || 0,
          volume24hOffsetUsdc: Number(overrideVol) || 0,
        },
      },
    };
    setConfig(next);
    setOverrideId('');
    setOverrideTvl('0');
    setOverrideVol('0');
    void handleSave(next);
  }

  function removeOverride(id: string) {
    if (!config) return;
    const copy = { ...config.onChainOverrides };
    delete copy[id];
    const next: AdminConfig = { ...config, onChainOverrides: copy };
    setConfig(next);
    void handleSave(next);
  }

  if (!config) {
    return (
      <div className="admin-shell">
        <form className="admin-card admin-login-box" onSubmit={handleLogin}>
          <h2>Lantern Admin</h2>
          {error && <div className="admin-banner admin-banner-err">{error}</div>}
          <div className="admin-field" style={{ marginBottom: 14 }}>
            <label htmlFor="admin-secret">ADMIN_SECRET geslo</label>
            <input
              id="admin-secret"
              type="password"
              className="admin-input"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder="Vnesi geslo iz Vercela"
              autoFocus
            />
          </div>
          <button type="submit" className="admin-btn" disabled={loading} style={{ width: '100%' }}>
            {loading ? 'Preverjam...' : 'Prijava'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <div className="admin-header">
        <h1>Lantern Control Board</h1>
        <div className="admin-actions">
          <button
            type="button"
            className="admin-btn admin-btn-secondary"
            disabled={saving || !config}
            onClick={() => {
              if (!config) return;
              const next = { ...config, ghostBotEnabled: config.ghostBotEnabled === false };
              setConfig(next);
              void handleSave(next);
            }}
            style={{
              borderColor: config?.ghostBotEnabled === false ? '#ef4444' : '#22c55e',
              color: config?.ghostBotEnabled === false ? '#f87171' : '#4ade80',
            }}
          >
            {config?.ghostBotEnabled === false ? 'Volume Bot: OFF' : 'Volume Bot: ON'}
          </button>
          <div className="admin-lang-switch" role="group" aria-label="Language">
            <button type="button" onClick={() => toggleLang('sl')} aria-pressed={lang === 'sl'}>SL</button>
            <button type="button" onClick={() => toggleLang('en')} aria-pressed={lang === 'en'}>EN</button>
          </div>
          <button type="button" className="admin-btn" onClick={() => void handleSave()} disabled={saving}>
            {saving ? 'Shranjujem...' : 'Shrani vse spremembe'}
          </button>
          <button type="button" className="admin-btn admin-btn-secondary" onClick={() => void load(token)}>
            Osveži
          </button>
          <button type="button" className="admin-btn admin-btn-secondary" onClick={handleLogout}>
            Odjava
          </button>
        </div>
      </div>

      {error && <div className="admin-banner admin-banner-err">{error}</div>}
      {notice && <div className="admin-banner admin-banner-ok">{notice}</div>}

      <section className="admin-card">
        <h2>1. Presale &amp; Globalni števci</h2>
        <div className="admin-grid">
          <div className="admin-field">
            <label>{t('presaleOffset')}</label>
            <input
              type="text"
              inputMode="decimal"
              className="admin-input"
              value={String(config.presaleBaseSol)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const raw = e.target.value.replace(',', '.').replace(/[^0-9.-]/g, '');
                if (raw === '' || raw === '-' || raw === '.') {
                  setConfig({ ...config, presaleBaseSol: 0 });
                  return;
                }
                const cleaned = raw.replace(/^0+(?=\d)/, '');
                const num = Number(cleaned);
                setConfig({ ...config, presaleBaseSol: Number.isFinite(num) ? num : 0 });
              }}
            />
          </div>
          <div className="admin-field">
            <label>{t('vaultsOffset')}</label>
            <input
              type="number"
              className="admin-input"
              value={config.inVaultsOffsetUsdc}
              onChange={(e) => setConfig({ ...config, inVaultsOffsetUsdc: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('volumeOffset')}</label>
            <input
              type="number"
              className="admin-input"
              value={config.volume24hOffsetUsdc}
              onChange={(e) => setConfig({ ...config, volume24hOffsetUsdc: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('treasuryWallet')}</label>
            <input
              type="text"
              className="admin-input"
              value={config.treasuryWallet}
              onChange={(e) => setConfig({ ...config, treasuryWallet: e.target.value })}
              placeholder="Tvoj Solana naslov"
            />
          </div>
        </div>

        <label className="admin-checkbox-row">
          <input
            type="checkbox"
            checked={config.autoGrowthEnabled}
            onChange={(e) =>
              setConfig({
                ...config,
                autoGrowthEnabled: e.target.checked,
                autoGrowthStartTs: e.target.checked ? Date.now() : config.autoGrowthStartTs,
              })
            }
          />
          Vklopi počasno samodejno rast številk (po urah)
        </label>
          <label className="admin-checkbox" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <input
              type="checkbox"
              checked={config?.ghostBotEnabled !== false}
              onChange={(e) => setConfig((prev) => (prev ? { ...prev, ghostBotEnabled: e.target.checked } : prev))}
            />
            <span>{t('ghostBotToggle')}</span>
          </label>

        {config.autoGrowthEnabled && (
          <div className="admin-grid" style={{ marginTop: 12 }}>
            <div className="admin-field">
              <label>Prirastek presala (SOL / uro)</label>
              <input
                type="number"
                step="0.05"
                className="admin-input"
                value={config.autoGrowthSolPerHour}
                onChange={(e) => setConfig({ ...config, autoGrowthSolPerHour: Number(e.target.value) || 0 })}
              />
            </div>
            <div className="admin-field">
              <label>Prirastek In Vaults (USDC / uro)</label>
              <input
                type="number"
                className="admin-input"
                value={config.autoGrowthUsdcPerHour}
                onChange={(e) => setConfig({ ...config, autoGrowthUsdcPerHour: Number(e.target.value) || 0 })}
              />
            </div>
          </div>
        )}

        {effective && (
          <div className="admin-preview">
            <span>Efektivni Presale odmik: <strong>+{effective.presaleBaseSol} SOL</strong></span>
            <span>In Vaults odmik: <strong>+{effective.inVaultsOffsetUsdc} USDC</strong></span>
            <span>24h Volume odmik: <strong>+{effective.volume24hOffsetUsdc} USDC</strong></span>
          </div>
        )}
      </section>

      <section className="admin-card">
        <h2>2. Off-Chain (Ghost) Vaulti &amp; Trgi</h2>
        <form onSubmit={addGhostMarket} className="admin-grid">
          <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('questionLabel')}</label>
            <input
              type="text"
              className="admin-input"
              value={newMarket.title}
              onChange={(e) => setNewMarket({ ...newMarket, title: e.target.value })}
              placeholder="npr. Will SOL hit $300 before Feb 2027?"
              required
            />
          </div>
          <div className="admin-field">
            <label>{t('categoryLabel')}</label>
            <select
              className="admin-select"
              value={newMarket.category}
              onChange={(e) => setNewMarket({ ...newMarket, category: e.target.value })}
            >
              <option value="Crypto">Crypto</option>
              <option value="Solana">Solana</option>
              <option value="Sports">Sports</option>
              <option value="Culture">Culture</option>
              <option value="Tech">Tech</option>
              <option value="Lantern">Lantern</option>
            </select>
          </div>
          <div className="admin-field">
            <label>{t('statusLabel')}</label>
            <select
              className="admin-select"
              value={newMarket.status}
              onChange={(e) => setNewMarket({ ...newMarket, status: e.target.value as 'funding' | 'trading' })}
            >
              <option value="funding">Funding</option>
              <option value="trading">Trading</option>
            </select>
          </div>
          <div className="admin-field">
            <label>{t('assetLabel')}</label>
            <select
              className="admin-select"
              value={newMarket.asset}
              onChange={(e) => setNewMarket({ ...newMarket, asset: e.target.value as 'USDC' | 'SOL' })}
            >
              <option value="USDC">USDC</option>
              <option value="SOL">SOL</option>
            </select>
          </div>
          <div className="admin-field">
            <label>{t('targetLabel')}</label>
            <input
              type="number"
              className="admin-input"
              value={newMarket.targetAmount}
              onChange={(e) => setNewMarket({ ...newMarket, targetAmount: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('initialTvlLabel')}</label>
            <input
              type="number"
              className="admin-input"
              value={newMarket.baseFundedAmount}
              onChange={(e) => setNewMarket({ ...newMarket, baseFundedAmount: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('vol24Label')}</label>
            <input
              type="number"
              className="admin-input"
              value={newMarket.baseVolume24h}
              onChange={(e) => setNewMarket({ ...newMarket, baseVolume24h: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('yesOddsLabel')}</label>
            <input
              type="number"
              min={1}
              max={99}
              className="admin-input"
              value={newMarket.yesOdds}
              onChange={(e) => setNewMarket({ ...newMarket, yesOdds: Number(e.target.value) || 50 })}
            />
          </div>
          <div className="admin-field">
            <label>{t('endDateLabel')}</label>
            <input
              type="date"
              className="admin-input"
              value={newMarket.endDate}
              onChange={(e) => setNewMarket({ ...newMarket, endDate: e.target.value })}
            />
          </div>
          <div className="admin-field" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="admin-btn">{t('addAndSave')}</button>
          </div>
        </form>

        <div className="admin-list">
          {config.ghostMarkets.length === 0 && (
            <p style={{ color: '#9ca3af', fontSize: 13 }}>e ni dodanih off-chain trgov.</p>
          )}
          {config.ghostMarkets.map((m) => (
            <div key={m.id} className="admin-item">
              <div className="admin-item-head">
                <div>
                  <span className="admin-badge">{m.status.toUpperCase()}</span>
                  <span className="admin-badge">{m.asset}</span>
                  <strong>{m.title}</strong>
                </div>
                <div className="admin-actions">
                  <button
                    type="button"
                    className="admin-btn admin-btn-secondary"
                    onClick={() => updateGhostMarket(m.id, { visible: !m.visible })}
                  >
                    {m.visible ? 'Viden' : 'Skrit'}
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn-secondary"
                    onClick={() =>
                      updateGhostMarket(m.id, { status: m.status === 'funding' ? 'trading' : 'funding' })
                    }
                  >
                    Preklopi status
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn-danger"
                    onClick={() => deleteGhostMarket(m.id)}
                  >
                    Izbriši
                  </button>
                </div>
              </div>
              <div className="admin-grid">
                <div className="admin-field">
                  <label>Napolnjeno ({m.asset})</label>
                  <input
                    type="number"
                    className="admin-input"
                    value={m.baseFundedAmount}
                    onChange={(e) => updateGhostMarket(m.id, { baseFundedAmount: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="admin-field">
                  <label>Cilj ({m.asset})</label>
                  <input
                    type="number"
                    className="admin-input"
                    value={m.targetAmount}
                    onChange={(e) => updateGhostMarket(m.id, { targetAmount: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="admin-field">
                  <label>{t('vol24Label')}</label>
                  <input
                    type="number"
                    className="admin-input"
                    value={m.baseVolume24h}
                    onChange={(e) => updateGhostMarket(m.id, { baseVolume24h: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="admin-field">
                  <label>YES %</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    className="admin-input"
                    value={m.yesOdds}
                    onChange={(e) => updateGhostMarket(m.id, { yesOdds: Number(e.target.value) || 50 })}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="admin-card">
        <h2>{t('sec3')}</h2>
        <form onSubmit={addOverride} className="admin-grid">
          <div className="admin-field">
            <label>{t('slugLabel')}</label>
            <input
              type="text"
              className="admin-input"
              value={overrideId}
              onChange={(e) => setOverrideId(e.target.value)}
              placeholder="npr. slug iz URL-ja /markets/<slug>"
            />
          </div>
          <div className="admin-field">
            <label>{t('addTvlOffset')}</label>
            <input type="number" className="admin-input" value={overrideTvl} onChange={(e) => setOverrideTvl(e.target.value)} />
          </div>
          <div className="admin-field">
            <label>{t('addVolOffset')}</label>
            <input type="number" className="admin-input" value={overrideVol} onChange={(e) => setOverrideVol(e.target.value)} />
          </div>
          <div className="admin-field" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="admin-btn">{t('addOffset')}</button>
          </div>
        </form>

        <div className="admin-list">
          {Object.entries(config.onChainOverrides).map(([id, ov]) => (
            <div key={id} className="admin-item-head admin-item">
              <span>
                <code>{id}</code> — TVL: <strong>+{ov.tvlOffsetUsdc} USDC</strong> | Vol: <strong>+{ov.volume24hOffsetUsdc} USDC</strong>
              </span>
              <button type="button" className="admin-btn admin-btn-danger" onClick={() => removeOverride(id)}>
                Odstrani
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="admin-card">
        <h2>4. Dnevnik vplačil v Ghost Vaulte ({deposits.length})</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>as</th>
                <th>{t('marketId')}</th>
                <th>{t('amount')}</th>
                <th>{t('wallet')}</th>
                <th>{t('tx')}</th>
              </tr>
            </thead>
            <tbody>
              {deposits.length === 0 ? (
                <tr><td colSpan={5} style={{ color: '#9ca3af' }}>e ni zabeleženih vplačil.</td></tr>
              ) : (
                deposits.map((d) => (
                  <tr key={d.signature}>
                    <td>{new Date(d.timestamp).toLocaleString('sl-SI')}</td>
                    <td>{d.ghostId}</td>
                    <td><strong>{d.amount} {d.asset}</strong></td>
                    <td><code>{d.wallet.slice(0, 6)}...{d.wallet.slice(-4)}</code></td>
                    <td>
                      <a href={`https://solscan.io/tx/${d.signature}`} target="_blank" rel="noreferrer">Solscan ↗</a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
