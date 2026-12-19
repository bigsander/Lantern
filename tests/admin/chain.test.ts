// Read-only chain helpers: Squads v4 decoding, vault safety, wallet activity, readiness checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicKey } from '@solana/web3.js';
import {
  decodeMultisig, decodeProposal, isOpen, MULTISIG_DISCRIMINATOR, permissionLabels, PROPOSAL_DISCRIMINATOR, proposalPda, vaultPda, voters,
} from '../../admin/lib/squads.ts';
import { MAINNET_USDC, onCurve, vaultSafety, walletActivity, type ActivityTx } from '../../admin/lib/accounts.ts';
import { readinessChecks, type ReadinessInput } from '../../admin/lib/readiness.ts';
import { CS63, MULTISIG, SOL, VAULT } from './fixtures.ts';

const M1 = '3pjqXvAHtkNsk2QPZpTJtS2YYnzAigbutMW437GCpfgc';
const M2 = '6E7hSjpb1j2YRpHuhvHnHuYHHMzBvwUoopx1x5rBC29F';
const SYSTEM = '11111111111111111111111111111111';

/* ── Squads v4 accounts, built byte by byte ── */

class W {
  parts: number[] = [];
  hex(h: string) { for (let i = 0; i < h.length; i += 2) this.parts.push(parseInt(h.slice(i, i + 2), 16)); return this; }
  key(k: string) { this.parts.push(...new PublicKey(k).toBytes()); return this; }
  int(n: bigint, bytes: number) { for (let i = 0; i < bytes; i++) this.parts.push(Number((n >> BigInt(8 * i)) & 0xffn)); return this; }
  u8(n: number) { return this.int(BigInt(n), 1); }
  bytes() { return Uint8Array.from(this.parts); }
}

function multisigAccount(threshold: number, members: [string, number][], rentCollector: string | null = null) {
  const w = new W().hex(MULTISIG_DISCRIMINATOR).key(M1).key(SYSTEM).int(BigInt(threshold), 2).int(0n, 4).int(7n, 8).int(3n, 8);
  if (rentCollector) w.u8(1).key(rentCollector);
  else w.u8(0);
  w.u8(255).int(BigInt(members.length), 4);
  for (const [k, p] of members) w.key(k).u8(p);
  return w.bytes();
}

test('Squads multisig: threshold, members and permissions decoded from the account bytes', () => {
  const m = decodeMultisig(multisigAccount(2, [[M1, 7], [M2, 7]]));
  assert.equal(m.threshold, 2);
  assert.equal(m.transactionIndex, 7n);
  assert.equal(m.staleTransactionIndex, 3n);
  assert.equal(m.configAuthority, SYSTEM);
  assert.equal(m.rentCollector, null);
  assert.deepEqual(m.members, [{ key: M1, permissions: 7 }, { key: M2, permissions: 7 }]);
  assert.deepEqual(permissionLabels(7), ['Initiate', 'Vote', 'Execute']);
  // With a rent collector the members start 32 bytes later; a member without Vote doesn't count.
  const n = decodeMultisig(multisigAccount(1, [[M1, 7], [M2, 1]], CS63));
  assert.equal(n.rentCollector, CS63);
  assert.deepEqual(n.members.map((x) => x.key), [M1, M2]);
  assert.equal(voters(n).length, 1);
});

test('Squads decoding refuses other accounts and truncated data', () => {
  const bytes = multisigAccount(2, [[M1, 7]]);
  assert.throws(() => decodeMultisig(Uint8Array.from([0, ...bytes.subarray(1)])), /Not a Squads v4 multisig/);
  assert.throws(() => decodeMultisig(bytes.subarray(0, 80)), /shorter than the Squads v4 layout/);
});

test('Squads proposals: status, timestamp and approvals (Executing has no timestamp)', () => {
  const proposal = (tag: number, ts: bigint | null, approved: string[]) => {
    const w = new W().hex(PROPOSAL_DISCRIMINATOR).key(MULTISIG).int(5n, 8).u8(tag);
    if (ts != null) w.int(ts, 8);
    w.u8(254).int(BigInt(approved.length), 4);
    for (const a of approved) w.key(a);
    return w.int(0n, 4).int(0n, 4).bytes();
  };
  const active = decodeProposal(proposal(1, 1_800_000_000n, [M1]));
  assert.deepEqual([active.status, active.timestamp, active.approved, active.transactionIndex], ['Active', 1_800_000_000, [M1], 5n]);
  assert.equal(isOpen(active.status), true);
  const executing = decodeProposal(proposal(4, null, [M1, M2]));
  assert.deepEqual([executing.status, executing.timestamp, executing.approved.length], ['Executing', null, 2]);
  assert.equal(isOpen(decodeProposal(proposal(5, 1n, [])).status), false, 'Executed is closed');
  assert.throws(() => decodeProposal(proposal(9, 1n, [])), /Unknown proposal status/);
});

test('Squads PDAs: the presale vault is vault #0 of its multisig, off the curve', () => {
  assert.equal(vaultPda(MULTISIG, 0), VAULT);
  assert.notEqual(vaultPda(MULTISIG, 1), VAULT);
  assert.equal(onCurve(VAULT), false);
  assert.equal(onCurve(CS63), true, 'an ordinary keypair wallet is on the curve');
  assert.notEqual(proposalPda(MULTISIG, 1n), proposalPda(MULTISIG, 2n));
});

/* ── Vault safety ── */

const facts = (over: Partial<{ owner: string; executable: boolean; dataLength: number }> = {}) =>
  ({ owner: SYSTEM, executable: false, dataLength: 0, lamports: 1_000_000n, ...over });

test('vault safety: the Squads vault passes; a wallet, a program account or the wrong vault do not', () => {
  const ok = vaultSafety(VAULT, facts(), MULTISIG);
  assert.deepEqual([ok.verdict, ok.systemOwned, ok.noData, ok.notExecutable, ok.onCurve, ok.derivedFromMultisig], ['squads_vault', true, true, true, false, true]);
  assert.equal(vaultSafety(CS63, facts(), MULTISIG).verdict, 'wallet', 'on curve: one private key controls it');
  assert.equal(vaultSafety(VAULT, facts({ owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf' }), MULTISIG).verdict, 'unsafe');
  assert.equal(vaultSafety(VAULT, facts({ dataLength: 8 }), MULTISIG).verdict, 'unsafe');
  assert.equal(vaultSafety(VAULT, facts({ executable: true }), MULTISIG).verdict, 'unsafe');
  assert.equal(vaultSafety(vaultPda(MULTISIG, 1), facts(), MULTISIG).verdict, 'wallet', 'a PDA, but not this multisig’s vault #0');
  assert.equal(vaultSafety(VAULT, null, MULTISIG).verdict, 'missing');
});

/* ── Wallet activity ── */

const activityTx = (keys: string[], pre: number[], post: number[], preTok: object[], postTok: object[], err: unknown = null): ActivityTx => ({
  blockTime: 1, meta: { err, fee: 5000, preBalances: pre, postBalances: post, preTokenBalances: preTok as never, postTokenBalances: postTok as never },
  transaction: { message: { accountKeys: keys.map((pubkey) => ({ pubkey })) } },
});
const tok = (accountIndex: number, owner: string, amount: bigint, mint = MAINNET_USDC) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: amount.toString() } });

test('wallet activity: USDC in by owner or by token account, SOL with the fee, other mints ignored', () => {
  const ATA = 'ATAx1111111111111111111111111111111111111111';
  // A fee payment into the wallet's USDC account: the wallet itself isn't in the transaction.
  const S = 1e9;
  const fee = walletActivity(activityTx(['Payer111111111111111111111111111111111111111', ATA], [S, 2_039_280], [S - 5000, 2_039_280], [tok(1, CS63, 1_000_000n)], [tok(1, CS63, 1_150_000n)]), CS63, new Set([ATA]));
  assert.deepEqual(fee, { sol: null, usdc: 150_000n, failed: false });
  // Matched by token account even without an owner field.
  const noOwner = walletActivity(activityTx([ATA], [0], [0], [{ accountIndex: 0, mint: MAINNET_USDC, uiTokenAmount: { amount: '5' } }], [{ accountIndex: 0, mint: MAINNET_USDC, uiTokenAmount: { amount: '9' } }]), CS63, new Set([ATA]));
  assert.equal(noOwner.usdc, 4n);
  // The wallet pays SOL and its fee; a different mint isn't USDC.
  const out = walletActivity(activityTx([CS63, 'Dest111111111111111111111111111111111111111'], [S, 0], [S / 2 - 5000, S / 2], [tok(2, CS63, 7n, 'Other1111111111111111111111111111111111111')], []), CS63, new Set());
  assert.deepEqual(out, { sol: -(SOL / 2n) - 5000n, usdc: 0n, failed: false });
  assert.equal(walletActivity(activityTx([CS63], [S], [S - 5000], [], [], { err: 1 }), CS63, new Set()).failed, true);
});

/* ── Readiness ── */

const base = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  now: Date.parse('2026-12-18T12:00:00Z'), configAddress: VAULT, monitoredVault: VAULT, multisigAddress: MULTISIG,
  squadsUrl: `https://app.squads.so/squads/${VAULT}`, status: 'upcoming', configProblems: [],
  startIso: '2026-12-20T18:00:00Z', endIso: '2027-01-01T18:00:00Z', hardCapSol: 600, tokensPerSol: 100_000, totalTokens: 60_000_000,
  multisigLabel: '2-of-2 Squads Multisig',
  vault: { value: { safety: vaultSafety(VAULT, facts(), MULTISIG), lamports: 0n } },
  multisig: { value: { threshold: 2, voters: 2, members: 2 } },
  reconciliation: {},
  isolation: { value: { ok: true, distChecked: true, findings: [{ status: 'pass', text: 'dist/ has no admin files.' }] } },
  ...over,
});
const statuses = (i: ReadinessInput) => readinessChecks(i).map((c) => c.status);

test('readiness: a launch-ready setup passes all eight checks', () => {
  const checks = readinessChecks(base());
  assert.equal(checks.length, 8);
  assert.deepEqual(checks.map((c) => c.status), Array(8).fill('pass'), checks.map((c) => `${c.id} ${c.detail}`).join('\n'));
  assert.match(checks[4].detail, /600 × 100,000 = 60,000,000 = 60,000,000/);
});

test('readiness: each problem shows up on its own check', () => {
  const at = (i: ReadinessInput, n: number) => statuses(i)[n - 1];
  assert.equal(at(base({ configAddress: 'PASTE_YOUR_PRESALE_SOL_ADDRESS_HERE' }), 1), 'fail');
  assert.equal(at(base({ configAddress: CS63, monitoredVault: CS63 }), 1), 'fail', 'the protocol wallet is never the presale wallet');
  assert.equal(at(base({ vault: { value: { safety: vaultSafety(CS63, facts(), MULTISIG), lamports: 0n } } }), 2), 'warn');
  assert.equal(at(base({ vault: { value: { safety: vaultSafety(VAULT, facts({ dataLength: 3 }), MULTISIG), lamports: 0n } } }), 2), 'fail');
  assert.equal(at(base({ multisig: { value: { threshold: 1, voters: 3, members: 3 } } }), 3), 'warn', '1/X');
  assert.equal(at(base({ multisig: { value: { threshold: 3, voters: 2, members: 2 } } }), 3), 'fail', 'can never approve');
  assert.equal(at(base({ multisig: { error: 'Not a Squads v4 multisig account.' } }), 3), 'fail');
  // The page's custody label must be what's on-chain: "2-of-3" on a 2-of-2 multisig fails.
  const said = readinessChecks(base({ multisigLabel: '2-of-3 Squads Multisig' }))[2];
  assert.equal(said.status, 'fail');
  assert.match(said.detail, /2\/2 .*the site says “2-of-3 Squads Multisig”/);
  assert.equal(at(base({ multisigLabel: '2-of-3 Squads Multisig', multisig: { value: { threshold: 2, voters: 3, members: 3 } } }), 3), 'pass');
  assert.equal(at(base({ multisigLabel: undefined }), 3), 'pass', 'no label: nothing to compare');
  assert.equal(at(base({ vault: { value: { safety: vaultSafety(VAULT, facts(), MULTISIG), lamports: 1_000_000n } } }), 4), 'warn', 'dust before opening');
  assert.equal(at(base({ status: 'live', reconciliation: { value: { ok: false, live: SOL, refundOwed: 0n } } }), 4), 'fail');
  assert.equal(at(base({ status: 'live', reconciliation: { value: { ok: true, live: SOL, refundOwed: 0n } } }), 4), 'pass');
  assert.equal(at(base({ configProblems: ['HARD_CAP_SOL × TOKENS_PER_SOL is more than TOTAL_PRESALE_TOKENS.'] }), 5), 'fail');
  assert.equal(at(base({ endIso: '2026-12-01T00:00:00Z' }), 6), 'fail', 'end has passed');
  assert.equal(at(base({ endIso: 'soon' }), 6), 'fail');
  assert.equal(at(base({ endIso: '2027-06-01T00:00:00Z' }), 6), 'warn', 'months away');
  assert.equal(at(base({ startIso: '' }), 6), 'warn', 'no start time');
  assert.equal(at(base({ squadsUrl: '' }), 7), 'fail');
  assert.equal(at(base({ squadsUrl: 'https://app.squads.so/squads/somethingelse' }), 7), 'warn');
  assert.equal(at(base({ isolation: { value: { ok: false, distChecked: true, findings: [{ status: 'fail', text: 'dist/ has admin files.' }] } } }), 8), 'fail');
  assert.equal(at(base({ isolation: { value: { ok: true, distChecked: false, findings: [] } } }), 8), 'warn', 'nothing built to inspect');
  assert.equal(at(base({ vault: {} }), 2), 'pending');
});
