/** Tab 2: the existing protocol wallet, the fee treasury, an optional treasury vault, and the Squads multisigs. Read-only. */
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import type { WalletReport } from '../lib/accounts.ts';
import { DEPLOYMENT, ENV, loadMultisig, loadWallet, type WalletCard } from '../lib/data.ts';
import { permissionLabels, vaultPda, voters, type MultisigReport } from '../lib/squads.ts';
import { useResource, type Resource } from '../lib/useResource.ts';
import { Addr, Card, dateTime, ExtLink, LoadState, num, Pill, signedSol, signedUsdc, sol, TxLink, usdc } from '../ui.tsx';

const KIND: Record<WalletReport['kind'], string> = {
  wallet: 'System wallet', token_account: 'USDC token account', other: 'Program-owned account', missing: 'No account yet',
};

export function WalletsTab({ tick }: { tick: number }) {
  const legacy = useResource('wallet:legacy', () => loadWallet(
    'Existing protocol wallet', 'Program upgrade authority, arbitrator and resolver council. Watched only: never touched or migrated.', ENV.legacyWallet,
  ), tick);
  const fees = useResource('wallet:fees', () => loadWallet(
    'Protocol fee treasury', 'Where the program sends the protocol’s share of trading fees (the treasury in its on-chain config).', DEPLOYMENT.treasury,
  ), tick);
  const treasury = useResource(ENV.treasuryVault ? 'wallet:treasury' : null, () => loadWallet(
    'Treasury Squads vault', 'Optional separate treasury (VITE_TREASURY_SQUADS_VAULT).', ENV.treasuryVault!,
  ), tick);
  const presaleMs = useResource('multisig:presale', () => loadMultisig(ENV.presaleMultisig), tick);
  const treasuryMs = useResource(ENV.treasuryMultisig ? 'multisig:treasury' : null, () => loadMultisig(ENV.treasuryMultisig!), tick);

  return (
    <div className="stack">
      <div className="grid-2">
        <MultisigCard title="Presale multisig" res={presaleMs} url={ENV.presaleSquadsUrl} expectedVault={ENV.presaleVault} />
        {ENV.treasuryMultisig
          ? <MultisigCard title="Treasury multisig" res={treasuryMs} url={ENV.treasuryUrl} expectedVault={ENV.treasuryVault} />
          : <NotConfigured title="Treasury multisig" keys="VITE_TREASURY_SQUADS_MULTISIG and VITE_TREASURY_SQUADS_URL" />}
      </div>
      <WalletPanel res={legacy} />
      <WalletPanel res={fees} />
      {ENV.treasuryVault ? <WalletPanel res={treasury} /> : <NotConfigured title="Treasury Squads vault" keys="VITE_TREASURY_SQUADS_VAULT" />}
    </div>
  );
}

function NotConfigured({ title, keys }: { title: string; keys: string }) {
  return (
    <Card title={title} aside={<Pill tone="muted">Not configured</Pill>} className="card-dim">
      <p className="muted">Set {keys} in .env.local and restart <code>npm run admin</code> to watch it here.</p>
    </Card>
  );
}

function WalletPanel({ res }: { res: Resource<WalletCard> }) {
  const w = res.data;
  if (!w) return <Card title="Wallet"><LoadState res={res} what="the wallet" /></Card>;
  const r = w.report;
  return (
    <Card title={<>{w.title} <Pill tone="muted">{KIND[r.kind]}</Pill></>} aside={<Pill tone="muted">Read-only</Pill>}>
      <p className="muted">{w.note}</p>
      <div className="wallet-head">
        <Addr address={w.address} label="wallet address" full />
        {r.tokenAuthority && <span className="muted">controlled by <Addr address={r.tokenAuthority} label="token account owner" /></span>}
      </div>
      <div className="kpis kpis-2">
        <div className="kpi"><div className="kpi-label">SOL</div><div className="kpi-value"><span className="mono">{sol(r.lamports, 6)}</span></div></div>
        <div className="kpi"><div className="kpi-label">USDC</div><div className="kpi-value"><span className="mono">{usdc(r.usdc)}</span></div>
          <div className="kpi-sub">{r.kind === 'wallet' ? (r.tokenAccounts.length ? `${r.tokenAccounts.length} USDC token account${r.tokenAccounts.length === 1 ? '' : 's'}` : 'No USDC token account') : ''}</div></div>
      </div>
      {res.error && <p className="state state-error">Refresh failed: {res.error}</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Direction</th><th className="num">USDC</th><th className="num">SOL</th><th>Transaction</th></tr></thead>
          <tbody>
            {r.activity.map((a) => {
              const main = a.usdc !== 0n ? a.usdc : a.sol ?? 0n;
              const dir = a.failed ? 'Failed' : main > 0n ? 'In' : main < 0n ? 'Out' : 'No change';
              return (
                <tr key={a.signature}>
                  <td className="nowrap">{dateTime(a.blockTime)}</td>
                  <td>{dir === 'In' ? <Pill tone="ok"><ArrowDownLeft size={12} /> In</Pill> : dir === 'Out' ? <Pill tone="warn"><ArrowUpRight size={12} /> Out</Pill> : <Pill tone="muted">{dir}</Pill>}</td>
                  <td className="num mono">{a.usdc ? signedUsdc(a.usdc) : '–'}</td>
                  <td className="num mono">{a.sol ? signedSol(a.sol, 9) : '–'}</td>
                  <td><TxLink signature={a.signature} /></td>
                </tr>
              );
            })}
            {!r.activity.length && <tr><td colSpan={5} className="empty">No transactions yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="hint">Latest {r.activity.length} transactions of the wallet{r.tokenAccounts.length ? ' and its USDC token accounts' : ''}. SOL includes network fees it paid.</p>
    </Card>
  );
}

function MultisigCard({ title, res, url, expectedVault }: { title: string; res: Resource<MultisigReport>; url: string | null; expectedVault: string | null }) {
  const m = res.data;
  const vault0 = m ? vaultPda(m.address, 0) : null;
  return (
    <Card title={title} aside={url ? <ExtLink href={url}>Open in Squads</ExtLink> : undefined}>
      <LoadState res={res} what="the multisig" />
      {m && (() => {
        const v = voters(m.state).length;
        const tone = m.state.threshold > v ? 'bad' : m.state.threshold >= 2 && v >= 2 ? 'ok' : 'warn';
        return (
          <>
            <div className="ms-head">
              <Addr address={m.address} label="multisig address" />
              <Pill tone={tone}>Threshold {m.state.threshold}/{v}</Pill>
              <Pill tone={m.open.length ? 'accent' : 'muted'}>{m.open.length} open proposal{m.open.length === 1 ? '' : 's'}</Pill>
            </div>
            <dl className="facts">
              <div><dt>Members</dt><dd>{m.state.members.length} ({v} can vote)</dd></div>
              <div><dt>Time lock</dt><dd>{m.state.timeLock ? `${num(m.state.timeLock)} s` : 'None'}</dd></div>
              <div><dt>Config authority</dt><dd>{m.state.configAuthority === '11111111111111111111111111111111' ? 'None: changes need the members’ votes' : <Addr address={m.state.configAuthority} />}</dd></div>
              <div><dt>Transactions</dt><dd className="mono">{m.state.transactionIndex.toString()} (stale ≤ {m.state.staleTransactionIndex.toString()})</dd></div>
              <div><dt>Vault #0</dt><dd><Addr address={vault0!} label="vault address" /> {expectedVault ? (vault0 === expectedVault ? <Pill tone="ok">matches</Pill> : <Pill tone="bad">≠ configured vault</Pill>) : null}</dd></div>
            </dl>
            <ul className="members">
              {m.state.members.map((x) => (
                <li key={x.key}><Addr address={x.key} label="member address" /> <span className="muted">{permissionLabels(x.permissions).join(' · ') || 'no permissions'}</span></li>
              ))}
            </ul>
            {m.proposals.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>#</th><th>Status</th><th>Approvals</th><th>Since</th></tr></thead>
                  <tbody>
                    {[...m.proposals].reverse().map((p) => (
                      <tr key={p.transactionIndex.toString()}>
                        <td className="mono">{p.transactionIndex.toString()}</td>
                        <td><Pill tone={p.status === 'Executed' ? 'ok' : p.status === 'Rejected' || p.status === 'Cancelled' ? 'muted' : 'accent'}>{p.status}</Pill></td>
                        <td className="mono">{p.approved.length}/{m.state.threshold}{p.rejected.length ? ` · ${p.rejected.length} rejected` : ''}</td>
                        <td className="nowrap">{dateTime(p.timestamp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="hint">Read from the Squads v4 accounts. Approve and execute in the Squads app, signed on your own device: nothing here can sign.</p>
          </>
        );
      })()}
    </Card>
  );
}
