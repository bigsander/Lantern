import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, Copy, Lock, ShieldCheck, Trophy, Users } from 'lucide-react';
import { copyWithToast } from '../lib/clipboard';
import { fmtUsdc, shortAddress } from '../lib/format';
import { BrandLogo, Icon } from '../components/Icon';
import { WalletButton } from '../components/shell';
import { Skeleton } from '../components/ui';
import { useLanternWallet } from '../wallet/WalletContext';

interface ReferralConfig {
  feeSharePct: number;
  minClaimUsdc: number;
  minQualifiedReferrals: number;
  minPresaleSol: number;
  minRefereeVolumeUsdc: number;
}

interface ReferralMe {
  address: string;
  invited: number;
  qualifiedReferrals: number;
  volume: number;
  earnedUsdc: number;
  points: number;
  claimStatus: string | null;
}

interface ReferrerRow {
  rank: number;
  address: string;
  invited: number;
  qualifiedReferrals: number;
  volume: number;
  earnedUsdc: number;
  points: number;
}

interface ReferralPayload {
  ok: boolean;
  config: ReferralConfig;
  me: ReferralMe | null;
  topReferrers: ReferrerRow[];
}

const DEFAULT_CFG: ReferralConfig = {
  feeSharePct: 20,
  minClaimUsdc: 100,
  minQualifiedReferrals: 5,
  minPresaleSol: 0.1,
  minRefereeVolumeUsdc: 50,
};

export default function ReferralsPage() {
  const w = useLanternWallet();
  const [data, setData] = useState<ReferralPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [claimMsg, setClaimMsg] = useState<string | null>(null);
  const [claimErr, setClaimErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = w.address ? `?wallet=${encodeURIComponent(w.address)}` : '';
      const res = await fetch(`/api/referrals${qs}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as ReferralPayload;
        setData(json);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [w.address]);

  useEffect(() => {
    void load();
  }, [load]);

  const cfg = data?.config ?? DEFAULT_CFG;
  const me = data?.me ?? null;
  const top = data?.topReferrers ?? [];

  const refUrl = w.address ? `${window.location.origin}/?ref=${w.address}` : '';
  const shareText = `Trade Solana prediction markets on Lantern and join the $LANTERN presale with my invite link:`;

  const earned = Number(me?.earnedUsdc ?? 0);
  const qualified = Number(me?.qualifiedReferrals ?? 0);
  const earnedPct = Math.min(100, Math.round((earned / cfg.minClaimUsdc) * 100));
  const qualifiedPct = Math.min(100, Math.round((qualified / cfg.minQualifiedReferrals) * 100));
  const eligible = earned >= cfg.minClaimUsdc && qualified >= cfg.minQualifiedReferrals;
  const isPendingReview = me?.claimStatus === 'pending_review';

  async function handleClaim() {
    if (!w.address || !eligible || claiming) return;
    setClaiming(true);
    setClaimErr(null);
    setClaimMsg(null);
    try {
      const res = await fetch('/api/referrals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', wallet: w.address }),
      });
      const json = await res.json();
      if (!res.ok) {
        setClaimErr(json.error || 'Could not submit claim.');
      } else {
        setClaimMsg(json.message || 'Claim submitted for Anti-Sybil verification (up to 14 days).');
        await load();
      }
    } catch {
      setClaimErr('Network error while submitting claim.');
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="container page">
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ marginBottom: '6px' }}>Referral Program</h1>
        <p style={{ opacity: 0.8, maxWidth: '680px' }}>
          Invite traders to Lantern Markets and earn <b>{cfg.feeSharePct}% of their trading fees in USDC</b> plus
          Season 1 Points. Share your link below to track invites in real time.
        </p>
      </div>

      {/* Rules banner */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '12px',
          padding: '16px 18px',
          marginBottom: '20px',
          borderRadius: '12px',
          border: '1px solid rgba(245, 158, 11, 0.35)',
          background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(245, 158, 11, 0.03))',
        }}
      >
        <div>
          <div style={{ fontSize: '0.8rem', opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            1. Qualification Rule
          </div>
          <div style={{ fontWeight: 700, marginTop: '4px' }}>
            ≥ {cfg.minPresaleSol} SOL Presale + ≥ ${cfg.minRefereeVolumeUsdc} Volume
          </div>
          <div style={{ fontSize: '0.82rem', opacity: 0.8, marginTop: '2px' }}>
            Each invited wallet qualifies after buying at least {cfg.minPresaleSol} SOL in the $LANTERN presale and
            trading at least ${cfg.minRefereeVolumeUsdc} USDC.
          </div>
        </div>

        <div>
          <div style={{ fontSize: '0.8rem', opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            2. Fee Share & Points
          </div>
          <div style={{ fontWeight: 700, marginTop: '4px' }}>
            {cfg.feeSharePct}% USDC Fee Share + 250 Pts
          </div>
          <div style={{ fontSize: '0.82rem', opacity: 0.8, marginTop: '2px' }}>
            Instant +250 Season 1 Points on wallet connection, plus ongoing USDC fee share from qualified traders.
          </div>
        </div>

        <div>
          <div style={{ fontSize: '0.8rem', opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            3. Payout Unlock
          </div>
          <div style={{ fontWeight: 700, marginTop: '4px' }}>
            ${cfg.minClaimUsdc} USDC & {cfg.minQualifiedReferrals} Qualified
          </div>
          <div style={{ fontSize: '0.82rem', opacity: 0.8, marginTop: '2px' }}>
            Unlocks USDC claim directly to your Solana wallet following Anti-Sybil verification.
          </div>
        </div>
      </div>

      {/* Personal invite card */}
      <div
        style={{
          padding: '18px',
          marginBottom: '20px',
          borderRadius: '12px',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          background: 'rgba(255, 255, 255, 0.03)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, marginBottom: '10px' }}>
          <Icon as={Users} /> Your Invite Link
        </div>

        {w.address ? (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
              <input
                type="text"
                readOnly
                value={refUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="mono"
                style={{
                  flex: '1 1 280px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  background: 'rgba(0, 0, 0, 0.25)',
                  color: 'inherit',
                  fontSize: '0.88rem',
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => copyWithToast(refUrl, 'Referral link')}
              >
                <Icon as={Copy} /> Copy link
              </button>
              <a
                className="btn btn-secondary btn-sm"
                href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(refUrl)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <BrandLogo brand="x" /> Share on X
              </a>
            </div>

            {/* Stats grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                gap: '12px',
                marginTop: '16px',
              }}
            >
              <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: '0.78rem', opacity: 0.7 }}>Invited Wallets</div>
                <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: '4px' }}>
                  {me?.invited ?? 0}
                </div>
              </div>

              <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: '0.78rem', opacity: 0.7 }}>Qualified Referrals</div>
                <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: '4px' }}>
                  {qualified} <span style={{ fontSize: '0.85rem', opacity: 0.6 }}>/ {cfg.minQualifiedReferrals}</span>
                </div>
              </div>

              <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: '0.78rem', opacity: 0.7 }}>Pending USDC</div>
                <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: '4px', color: '#fbbf24' }}>
                  {fmtUsdc(earned)}
                </div>
              </div>

              <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: '0.78rem', opacity: 0.7 }}>Season 1 Points</div>
                <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: '4px' }}>
                  {(me?.points ?? 0).toLocaleString()}
                </div>
              </div>
            </div>

            {/* Claim progress */}
            <div
              style={{
                marginTop: '16px',
                padding: '14px',
                borderRadius: '10px',
                border: '1px solid rgba(255,255,255,0.08)',
                background: 'rgba(0,0,0,0.18)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '14px',
              }}
            >
              <div style={{ flex: '1 1 280px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '4px' }}>
                  <span>Payout threshold: {fmtUsdc(earned)} / {fmtUsdc(cfg.minClaimUsdc)}</span>
                  <span className="mono">{earnedPct}%</span>
                </div>
                <div style={{ height: '6px', borderRadius: '999px', background: 'rgba(255,255,255,0.1)', overflow: 'hidden', marginBottom: '10px' }}>
                  <div style={{ width: `${earnedPct}%`, height: '100%', background: '#f59e0b' }} />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '4px' }}>
                  <span>Qualified traders (≥ {cfg.minPresaleSol} SOL presale & ≥ ${cfg.minRefereeVolumeUsdc} vol): {qualified} / {cfg.minQualifiedReferrals}</span>
                  <span className="mono">{qualifiedPct}%</span>
                </div>
                <div style={{ height: '6px', borderRadius: '999px', background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                  <div style={{ width: `${qualifiedPct}%`, height: '100%', background: '#22c55e' }} />
                </div>
              </div>

              <div>
                {isPendingReview ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      background: 'rgba(245, 158, 11, 0.16)',
                      color: '#fbbf24',
                      fontSize: '0.85rem',
                      fontWeight: 600,
                    }}
                  >
                    <Icon as={ShieldCheck} /> Anti-Sybil Review (up to 14d)
                  </span>
                ) : (
                  <button
                    type="button"
                    className={eligible ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                    disabled={!eligible || claiming}
                    onClick={handleClaim}
                  >
                    <Icon as={eligible ? CheckCircle2 : Lock} />
                    {claiming ? 'Submitting...' : eligible ? 'Claim USDC' : 'Claim Locked'}
                  </button>
                )}
              </div>
            </div>

            {claimMsg && (
              <p style={{ marginTop: '10px', fontSize: '0.85rem', color: '#4ade80' }}>{claimMsg}</p>
            )}
            {claimErr && (
              <p style={{ marginTop: '10px', fontSize: '0.85rem', color: '#f87171' }}>{claimErr}</p>
            )}
          </>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <span style={{ opacity: 0.8, fontSize: '0.9rem' }}>
              Connect your Solana wallet to generate your personal referral link and track rewards.
            </span>
            <WalletButton />
          </div>
        )}
      </div>

      {/* Top Referrers Leaderboard */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <Icon as={Trophy} />
        <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Top Referrers</h2>
      </div>

      <div className="table-wrap">
        <table className="data-table leaderboard" aria-busy={loading}>
          <thead>
            <tr>
              <th scope="col" className="rank">#</th>
              <th scope="col">Wallet</th>
              <th scope="col" className="num">Invited</th>
              <th scope="col" className="num">Qualified</th>
              <th scope="col" className="num">Referred Volume</th>
              <th scope="col" className="num">Earned (USDC)</th>
              <th scope="col" className="num">Points</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} aria-hidden>
                    <td className="rank"><Skeleton w={16} /></td>
                    <td><Skeleton w={110} /></td>
                    <td className="num"><Skeleton w={36} /></td>
                    <td className="num"><Skeleton w={36} /></td>
                    <td className="num"><Skeleton w={70} /></td>
                    <td className="num"><Skeleton w={64} /></td>
                    <td className="num"><Skeleton w={56} /></td>
                  </tr>
                ))
              : top.map((r) => (
                  <tr key={r.address}>
                    <td className="rank mono">{r.rank}</td>
                    <td className="mono">
                      <Link to={`/wallet/${r.address}`}>{shortAddress(r.address)}</Link>
                    </td>
                    <td className="num mono">{r.invited}</td>
                    <td className="num mono">{r.qualifiedReferrals}</td>
                    <td className="num mono">{fmtUsdc(r.volume)}</td>
                    <td className="num mono" style={{ color: '#4ade80', fontWeight: 600 }}>
                      {fmtUsdc(r.earnedUsdc)}
                    </td>
                    <td className="num mono">{r.points.toLocaleString()}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>

      <details className="method-note" style={{ marginTop: '18px' }}>
        <summary>Qualification & anti-sybil policy</summary>
        <p className="footnote">
          Referrals are attributed automatically when a new wallet visits via your invite link and connects for the
          first time. A referral counts as qualified once that wallet purchases at least {cfg.minPresaleSol} SOL in the
          $LANTERN presale and generates at least ${cfg.minRefereeVolumeUsdc} USDC in settled or active market volume.
          Self-referrals, wash trading, and sybil clusters are filtered during payout review. Payouts unlock at $
          {cfg.minClaimUsdc} USDC earned and {cfg.minQualifiedReferrals} qualified referrals.
        </p>
      </details>
    </div>
  );
}