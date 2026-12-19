/**
 * Everything the panel reads, through the local read-only proxy (/__rpc on 127.0.0.1). Mainnet only.
 * Reuses the site's own readers: the presale snapshot pipeline (src/lib/presaleReport.ts) and the
 * Lantern program client (src/protocol/devnet/lantern.ts) with the mainnet deployment.
 */
import { PublicKey } from '@solana/web3.js';
import idl from '../../idl/lantern.json';
import mainnet from '../../deployments/mainnet.json';
import { presaleRules, presaleStatus } from '../../src/lib/presale.ts';
import { presaleReport, readVaultHistory, type HistoryRpc, type HistoryTx, type PresaleReport } from '../../src/lib/presaleReport.ts';
import { LanternClient } from '../../src/protocol/devnet/lantern.ts';
import { connect } from '../../src/protocol/devnet/rpc.ts';
import type { MarketAcct } from '../../src/protocol/ledger.ts';
import { accountFacts, MAINNET_USDC, readWallet, vaultSafety, type AccountFacts, type VaultSafety, type WalletReport } from './accounts.ts';
import { readMultisig, type MultisigReport } from './squads.ts';
import { MAINNET_GENESIS_HASH } from '../server/rpcProxy.ts';

export const ENV = __ADMIN_ENV__;
/** The $LANTERN mint's decimals for raw units (the snapshot script's default too). */
export const TOKEN_DECIMALS = 6;
/** The site's mainnet deployment: program, config, treasury (public addresses). */
export const DEPLOYMENT = mainnet;

const proxy = new URL('/__rpc', window.location.origin).href;
export const conn = connect(proxy, 'confirmed', 4);

/* ── RPC health ── */

export interface Health { ok: boolean; ms: number; slot: number | null; mainnet: boolean | null; error: string | null; at: number }

export async function rpcHealth(): Promise<Health> {
  const t0 = performance.now();
  try {
    const [slot, genesis] = await Promise.all([conn.getSlot('confirmed'), conn.getGenesisHash()]);
    return { ok: true, ms: Math.round(performance.now() - t0), slot, mainnet: genesis === MAINNET_GENESIS_HASH, error: null, at: Date.now() };
  } catch (e) {
    return { ok: false, ms: Math.round(performance.now() - t0), slot: null, mainnet: null, error: (e as Error).message, at: Date.now() };
  }
}

/* ── Presale ── */

/** Finalized transactions already read: they never change, so a refresh only reads new ones. */
const known = new Map<string, HistoryTx>();

export async function loadPresale(onProgress?: (read: number, total: number) => void): Promise<PresaleReport> {
  const vault = new PublicKey(ENV.presaleVault);
  const rpc = conn as unknown as HistoryRpc<PublicKey>;
  const history = await readVaultHistory(rpc, vault, { known, concurrency: 4, onProgress });
  const live = BigInt(await conn.getBalance(vault, 'finalized'));
  // Once the presale has ended the soft cap is judged, as in the snapshot script.
  return presaleReport(history, ENV.presaleVault, live, presaleRules(), TOKEN_DECIMALS, { closed: presaleStatus() === 'ended' });
}

export interface VaultData { facts: AccountFacts | null; safety: VaultSafety; lamports: bigint }

export async function loadVault(): Promise<VaultData> {
  const facts = await accountFacts(conn, ENV.presaleVault);
  return { facts, safety: vaultSafety(ENV.presaleVault, facts, ENV.presaleMultisig), lamports: facts?.lamports ?? 0n };
}

export const loadMultisig = (address: string): Promise<MultisigReport> => readMultisig(conn, address);

/* ── Wallets ── */

export interface WalletCard { title: string; note: string; address: string; report: WalletReport }

export async function loadWallet(title: string, note: string, address: string): Promise<WalletCard> {
  return { title, note, address, report: await readWallet(conn, address, MAINNET_USDC, 15) };
}

/* ── Markets and program config ── */

export interface ProgramConfig {
  authority: string;
  arbitrator: string;
  treasury: string;
  usdcMint: string;
  feeBps: number;
  lpFeeShareBps: number;
  minTarget: bigint;
  maxTarget: bigint;
  proposalBond: bigint;
  challengeBond: bigint;
  marketCount: bigint;
}

export interface MarketsData { config: ProgramConfig; upgradeAuthority: string | null; markets: MarketAcct[]; chainNow: number }

const big = (v: { toString(): string }) => BigInt(v.toString());

export async function loadMarkets(): Promise<MarketsData> {
  const client = new LanternClient(conn, idl, mainnet);
  const [snap, cfg, programData] = await Promise.all([
    client.snapshot({ events: false }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (client.program.account as any).config.fetch(client.config),
    conn.getAccountInfo(new PublicKey(mainnet.programData), 'confirmed'),
  ]);
  // ProgramData: u32 tag (3), u64 slot, Option<Pubkey> upgrade authority.
  const d = programData?.data;
  const upgradeAuthority = d && d.length >= 45 && d[12] === 1 ? new PublicKey(d.subarray(13, 45)).toBase58() : null;
  const p = cfg.params;
  return {
    config: {
      authority: cfg.authority.toBase58(), arbitrator: cfg.arbitrator.toBase58(), treasury: cfg.treasury.toBase58(), usdcMint: cfg.usdcMint.toBase58(),
      feeBps: Number(p.feeBps), lpFeeShareBps: Number(p.lpFeeShareBps), minTarget: big(p.minTarget), maxTarget: big(p.maxTarget),
      proposalBond: big(p.proposalBond), challengeBond: big(p.challengeBond), marketCount: big(cfg.marketCount),
    },
    upgradeAuthority,
    markets: snap.data.markets,
    chainNow: Math.floor(Date.now() / 1000) + snap.data.clockOffset,
  };
}

/* ── Build isolation (asked of the local server) ── */

export interface IsolationReport { ok: boolean; distChecked: boolean; findings: { status: 'pass' | 'warn' | 'fail'; text: string }[] }

export async function loadIsolation(): Promise<IsolationReport> {
  const res = await fetch('/__admin/isolation', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Local server answered ${res.status}.`);
  return res.json();
}
