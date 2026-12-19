/** Tab 3: every Lantern market on mainnet and the program's on-chain config, read with the site's own client. */
import { MIN_FUNDING_TARGET, TRADE_FEE, LP_FEE_SHARE } from '../../src/config.ts';
import { stageOf } from '../../src/data/stage.ts';
import { STAGE_LABEL, type Stage } from '../../src/data/types.ts';
import { DEPLOYMENT, loadMarkets } from '../lib/data.ts';
import { useResource } from '../lib/useResource.ts';
import { Addr, Bar, Card, ExtLink, Kpi, LoadState, num, pctText, Pill, solscanAccount, usdc, type Tone } from '../ui.tsx';

const SITE = 'https://lanternmarkets.fun';
const STAGE_TONE: Record<Stage, Tone> = { funding: 'muted', trading: 'accent', resolving: 'warn', resolved: 'ok', cancelled: 'muted' };
const ACTIVE: Stage[] = ['funding', 'trading', 'resolving'];

export function MarketsTab({ tick }: { tick: number }) {
  const res = useResource('markets', loadMarkets, tick);
  const d = res.data;
  if (!d) return <Card title="Live markets"><LoadState res={res} what="the Lantern program on mainnet" /></Card>;
  const rows = d.markets.map((m) => ({ m, stage: stageOf(m, d.chainNow) })).sort((a, b) => b.m.id - a.m.id);
  const active = rows.filter((r) => ACTIVE.includes(r.stage)).length;
  const locked = d.markets.reduce((a, m) => a + m.vault, 0n);
  const volume = d.markets.reduce((a, m) => a + m.volume, 0n);
  const c = d.config;
  const minTargetUsdc = Number(c.minTarget) / 1e6;
  const protocolCut = (c.feeBps / 10_000) * (1 - c.lpFeeShareBps / 10_000);
  const feeMatches = Math.round(TRADE_FEE * 10_000) === c.feeBps && Math.round(LP_FEE_SHARE * 10_000) === c.lpFeeShareBps;

  return (
    <div className="stack">
      {res.error && <p className="state state-error">Refresh failed: {res.error}</p>}
      <div className="kpis">
        <Kpi label="Active markets" sub={`${num(d.markets.length)} on-chain in total · ${c.marketCount.toString()} ever created`}><span className="mono">{num(active)}</span></Kpi>
        <Kpi label="USDC locked in vaults" sub="Sum of every market vault"><span className="mono">{usdc(locked)}</span></Kpi>
        <Kpi label="Total volume" sub="Trades on every market, in USDC"><span className="mono">{usdc(volume)}</span></Kpi>
        <Kpi label="Minimum funding target" tone={minTargetUsdc === MIN_FUNDING_TARGET ? undefined : 'warn'}
          sub={minTargetUsdc === MIN_FUNDING_TARGET ? 'Matches MIN_FUNDING_TARGET in the app' : `App says ${num(MIN_FUNDING_TARGET)} USDC`}>
          <span className="mono">{num(minTargetUsdc)}</span> USDC
        </Kpi>
        <Kpi label="Trading fee" tone={feeMatches ? undefined : 'warn'} sub={<>{c.lpFeeShareBps / 100}% of it to LPs · protocol <b className="mono">{pctText(protocolCut * 100)}</b>{feeMatches ? '' : ' · differs from the app'}</>}>
          <span className="mono">{c.feeBps}</span> bps
        </Kpi>
      </div>

      <Card title="On-chain config" aside={<ExtLink href={solscanAccount(DEPLOYMENT.config)}>Config account</ExtLink>}>
        <dl className="facts facts-wide">
          <div><dt>Program ID</dt><dd><Addr address={DEPLOYMENT.programId} label="program ID" full /></dd></div>
          <div><dt>Admin authority</dt><dd><Addr address={c.authority} label="authority" full /></dd></div>
          <div><dt>Fee treasury</dt><dd><Addr address={c.treasury} label="treasury" full /> {c.treasury === DEPLOYMENT.treasury ? null : <Pill tone="warn">≠ deployments/mainnet.json</Pill>}</dd></div>
          <div><dt>Arbitrator</dt><dd><Addr address={c.arbitrator} label="arbitrator" full /></dd></div>
          <div><dt>Upgrade authority</dt><dd>{d.upgradeAuthority ? <Addr address={d.upgradeAuthority} label="upgrade authority" full /> : <Pill tone="ok">None: program is immutable</Pill>}</dd></div>
          <div><dt>USDC mint</dt><dd><Addr address={c.usdcMint} label="USDC mint" /></dd></div>
          <div><dt>Funding target range</dt><dd className="mono">{usdc(c.minTarget)} – {usdc(c.maxTarget)} USDC</dd></div>
          <div><dt>Bonds</dt><dd className="mono">proposal {usdc(c.proposalBond)} · challenge {usdc(c.challengeBond)} USDC</dd></div>
        </dl>
      </Card>

      <Card title="Markets" aside={<span className="muted">{num(rows.length)} on mainnet</span>}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>#</th><th>Question</th><th>Stage</th><th>Funded / target</th><th className="num">Volume</th><th className="num">Vault USDC</th><th>Links</th></tr></thead>
            <tbody>
              {rows.map(({ m, stage }) => {
                const pct = m.target > 0n ? Number((m.raised * 10_000n) / m.target) / 100 : 0;
                return (
                  <tr key={m.id}>
                    <td className="mono">{m.id}</td>
                    <td className="question">{m.question}</td>
                    <td><Pill tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</Pill></td>
                    <td className="funding">
                      <span className="mono">{usdc(m.raised)} / {usdc(m.target)}</span>
                      <Bar pct={pct} label={`Funding of market ${m.id}`} />
                    </td>
                    <td className="num mono">{usdc(m.volume)}</td>
                    <td className="num mono">{usdc(m.vault)}</td>
                    <td className="nowrap"><ExtLink href={`${SITE}/markets/${m.slug}`}>Site</ExtLink> {m.address && <ExtLink href={solscanAccount(m.address)}>Solscan</ExtLink>}</td>
                  </tr>
                );
              })}
              {!rows.length && <tr><td colSpan={7} className="empty">No markets on mainnet yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
