/**
 * Squads v4 multisig, read straight from its accounts (no @sqds/multisig dependency, no web3.js
 * upgrade). Layouts follow the Squads v4 program (Anchor accounts, 8-byte discriminator first):
 *   Multisig: create_key, config_authority, threshold u16, time_lock u32, transaction_index u64,
 *             stale_transaction_index u64, rent_collector Option<Pubkey>, bump u8, members Vec<{key, permissions u8}>
 *   Proposal: multisig, transaction_index u64, status (enum, most variants carry an i64 timestamp), bump u8,
 *             approved Vec<Pubkey>, rejected Vec<Pubkey>, cancelled Vec<Pubkey>
 * Read-only: approving and executing happen in the Squads app, signed on your own device.
 */
import { PublicKey, type Connection } from '@solana/web3.js';

export const SQUADS_V4_PROGRAM = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';
const PROGRAM = new PublicKey(SQUADS_V4_PROGRAM);
/** sha256("account:Multisig")[0..8] and sha256("account:Proposal")[0..8]. */
export const MULTISIG_DISCRIMINATOR = 'e07479ba44a14fec';
export const PROPOSAL_DISCRIMINATOR = '1a5ebdbb74883521';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const enc = (s: string) => new TextEncoder().encode(s);
const u64le = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};

class Reader {
  private o: number;
  private readonly b: Uint8Array;
  private readonly v: DataView;
  constructor(b: Uint8Array, offset = 0) {
    this.b = b;
    this.o = offset;
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  need(n: number) {
    if (this.o + n > this.b.length) throw new Error('Account data is shorter than the Squads v4 layout.');
  }
  key() {
    this.need(32);
    const k = new PublicKey(this.b.subarray(this.o, this.o + 32)).toBase58();
    this.o += 32;
    return k;
  }
  u8() { this.need(1); return this.v.getUint8(this.o++); }
  u16() { this.need(2); const x = this.v.getUint16(this.o, true); this.o += 2; return x; }
  u32() { this.need(4); const x = this.v.getUint32(this.o, true); this.o += 4; return x; }
  u64() { this.need(8); const x = this.v.getBigUint64(this.o, true); this.o += 8; return x; }
  i64() { this.need(8); const x = this.v.getBigInt64(this.o, true); this.o += 8; return x; }
  keys() {
    const n = this.u32();
    if (n > 1000) throw new Error('Unexpected list length in Squads account.');
    return Array.from({ length: n }, () => this.key());
  }
}

export interface Member { key: string; permissions: number }
export interface MultisigState {
  createKey: string;
  configAuthority: string;
  threshold: number;
  timeLock: number;
  transactionIndex: bigint;
  staleTransactionIndex: bigint;
  rentCollector: string | null;
  members: Member[];
}

/** Permission bits of a member: 1 Initiate, 2 Vote, 4 Execute. */
export const permissionLabels = (mask: number) =>
  [[1, 'Initiate'], [2, 'Vote'], [4, 'Execute']].filter(([bit]) => mask & (bit as number)).map(([, l]) => l as string);
/** Members who can approve (Vote permission): only they count toward the threshold. */
export const voters = (m: MultisigState) => m.members.filter((x) => x.permissions & 2);

export function decodeMultisig(data: Uint8Array): MultisigState {
  if (hex(data.subarray(0, 8)) !== MULTISIG_DISCRIMINATOR) throw new Error('Not a Squads v4 multisig account.');
  const r = new Reader(data, 8);
  const createKey = r.key();
  const configAuthority = r.key();
  const threshold = r.u16();
  const timeLock = r.u32();
  const transactionIndex = r.u64();
  const staleTransactionIndex = r.u64();
  const rentCollector = r.u8() === 1 ? r.key() : null;
  r.u8(); // bump
  const n = r.u32();
  if (n > 65_535) throw new Error('Unexpected member count.');
  const members = Array.from({ length: n }, () => ({ key: r.key(), permissions: r.u8() }));
  return { createKey, configAuthority, threshold, timeLock, transactionIndex, staleTransactionIndex, rentCollector, members };
}

export const PROPOSAL_STATUSES = ['Draft', 'Active', 'Rejected', 'Approved', 'Executing', 'Executed', 'Cancelled'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
/** Proposals still waiting on someone: being voted on, or approved but not executed yet. */
export const isOpen = (s: ProposalStatus) => s === 'Draft' || s === 'Active' || s === 'Approved' || s === 'Executing';

export interface Proposal {
  multisig: string;
  transactionIndex: bigint;
  status: ProposalStatus;
  /** When the status was set (unix seconds); null for Executing, which has none. */
  timestamp: number | null;
  approved: string[];
  rejected: string[];
  cancelled: string[];
}

export function decodeProposal(data: Uint8Array): Proposal {
  if (hex(data.subarray(0, 8)) !== PROPOSAL_DISCRIMINATOR) throw new Error('Not a Squads v4 proposal account.');
  const r = new Reader(data, 8);
  const multisig = r.key();
  const transactionIndex = r.u64();
  const tag = r.u8();
  const status = PROPOSAL_STATUSES[tag];
  if (!status) throw new Error(`Unknown proposal status ${tag}.`);
  const timestamp = status === 'Executing' ? null : Number(r.i64());
  r.u8(); // bump
  return { multisig, transactionIndex, status, timestamp, approved: r.keys(), rejected: r.keys(), cancelled: r.keys() };
}

/** Squads vault #index of a multisig: where its SOL and tokens live (a PDA, so not on the ed25519 curve). */
export const vaultPda = (multisig: string, index = 0) =>
  PublicKey.findProgramAddressSync([enc('multisig'), new PublicKey(multisig).toBytes(), enc('vault'), Uint8Array.of(index)], PROGRAM)[0].toBase58();

export const proposalPda = (multisig: string, transactionIndex: bigint) =>
  PublicKey.findProgramAddressSync(
    [enc('multisig'), new PublicKey(multisig).toBytes(), enc('transaction'), u64le(transactionIndex), enc('proposal')], PROGRAM,
  )[0].toBase58();

export interface MultisigReport {
  address: string;
  state: MultisigState;
  /** Proposals read: the newest ones not made stale by a config change (at most `scan`). */
  proposals: Proposal[];
  open: Proposal[];
  scanned: { from: bigint; to: bigint };
}

/** Reads a multisig and its recent, non-stale proposals. Throws if the account isn't a Squads v4 multisig. */
export async function readMultisig(conn: Connection, address: string, scan = 50): Promise<MultisigReport> {
  const info = await conn.getAccountInfo(new PublicKey(address), 'confirmed');
  if (!info) throw new Error('No account at this address.');
  if (info.owner.toBase58() !== SQUADS_V4_PROGRAM) throw new Error(`Owned by ${info.owner.toBase58()}, not the Squads v4 program.`);
  const state = decodeMultisig(info.data);
  const last = state.transactionIndex;
  const firstLive = state.staleTransactionIndex + 1n;
  const from = last - BigInt(scan) + 1n > firstLive ? last - BigInt(scan) + 1n : firstLive;
  const indices: bigint[] = [];
  for (let i = from; i <= last; i++) indices.push(i);
  const keys = indices.map((i) => new PublicKey(proposalPda(address, i)));
  const infos = keys.length ? await conn.getMultipleAccountsInfo(keys, 'confirmed') : [];
  const proposals = infos.flatMap((a) => {
    if (!a) return [];
    try {
      return [decodeProposal(a.data)];
    } catch {
      return [];
    }
  });
  return { address, state, proposals, open: proposals.filter((p) => isOpen(p.status)), scanned: { from, to: last } };
}
