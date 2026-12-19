/**
 * The pre-launch checklist: eight checks, each PASS / WARN / FAIL (or PENDING while its data loads).
 * Pure: the Readiness tab feeds it what the other tabs already read, tests feed it fixtures.
 */
import { isPresaleAddressSet, PROTECTED_ADDRESSES, formatSol, type PresaleStatus } from '../../src/lib/presale.ts';
import type { VaultSafety } from './accounts.ts';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'pending';
export interface Check { id: number; title: string; status: CheckStatus; detail: string }

/** A value being loaded: undefined while loading, an error, or the value. */
export interface Loaded<T> { value?: T; error?: string }

export interface ReadinessInput {
  now: number;
  /** PRESALE_WALLET_ADDRESS from src/config/presale.ts (what the site shows). */
  configAddress: string;
  /** The vault the panel monitors (VITE_PRESALE_VAULT). */
  monitoredVault: string;
  multisigAddress: string;
  squadsUrl: string;
  /** PRESALE_MULTISIG_LABEL, e.g. "2-of-3 Squads Multisig": checked against the multisig on-chain. */
  multisigLabel?: string;
  status: PresaleStatus;
  configProblems: string[];
  startIso: string;
  endIso: string;
  hardCapSol: number;
  tokensPerSol: number;
  totalTokens: number;
  vault: Loaded<{ safety: VaultSafety; lamports: bigint }>;
  multisig: Loaded<{ threshold: number; voters: number; members: number }>;
  /** The snapshot's reconciliation (needed once the presale is live). */
  reconciliation: Loaded<{ ok: boolean; live: bigint; refundOwed: bigint }>;
  isolation: Loaded<{ ok: boolean; distChecked: boolean; findings: { status: 'pass' | 'warn' | 'fail'; text: string }[] }>;
}

const DAY = 86_400_000;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function loaded<T>(l: Loaded<T>, f: (v: T) => Omit<Check, 'id' | 'title'>): Omit<Check, 'id' | 'title'> {
  if (l.error) return { status: 'fail', detail: `Couldn’t read: ${l.error}` };
  if (l.value === undefined) return { status: 'pending', detail: 'Reading…' };
  return f(l.value);
}

export function readinessChecks(i: ReadinessInput): Check[] {
  const checks: Check[] = [];
  const add = (title: string, c: Omit<Check, 'id' | 'title'>) => checks.push({ id: checks.length + 1, title, ...c });

  // 1. The address the site shows.
  add('Presale wallet address is set', (() => {
    if (!isPresaleAddressSet(i.configAddress)) return { status: 'fail' as const, detail: 'PRESALE_WALLET_ADDRESS is the placeholder or not a valid base58 address.' };
    if (PROTECTED_ADDRESSES[i.configAddress]) return { status: 'fail' as const, detail: `PRESALE_WALLET_ADDRESS is ${PROTECTED_ADDRESSES[i.configAddress]}.` };
    if (i.monitoredVault !== i.configAddress) return { status: 'warn' as const, detail: `The site uses ${short(i.configAddress)} but this panel monitors ${short(i.monitoredVault)} (VITE_PRESALE_VAULT).` };
    return { status: 'pass' as const, detail: `${i.configAddress} (valid base58, not a protocol address).` };
  })());

  // 2. The vault is a Squads vault, not a wallet with one key or a program account.
  add('Presale vault is a Squads vault (PDA)', loaded(i.vault, ({ safety: s }) => {
    const facts = `System-owned ${s.systemOwned ? '✓' : '✗'} · 0 data bytes ${s.noData ? '✓' : '✗'} · not executable ${s.notExecutable ? '✓' : '✗'} · on curve: ${s.onCurve}`;
    const derived = s.derivedFromMultisig == null ? '' : s.derivedFromMultisig ? ` · vault #0 of ${short(i.multisigAddress)} ✓` : ` · NOT vault #0 of ${short(i.multisigAddress)}`;
    if (s.verdict === 'squads_vault') return { status: 'pass', detail: facts + derived };
    if (s.verdict === 'missing') return { status: 'warn', detail: `No account yet (never funded). It becomes System-owned with its first deposit.${derived}` };
    if (s.verdict === 'wallet') return { status: 'warn', detail: `${facts}${derived}. ${s.onCurve ? 'On the curve: an ordinary wallet one private key controls, not a multisig vault.' : 'Doesn’t derive from the configured multisig.'}` };
    return { status: 'fail', detail: `${facts}. SOL sent here isn’t held by the multisig.` };
  }));

  // 3. Threshold.
  add('Multisig threshold', loaded(i.multisig, (m) => {
    const ratio = `${m.threshold}/${m.voters} (${m.members} member${m.members === 1 ? '' : 's'})`;
    if (m.threshold > m.voters) return { status: 'fail', detail: `${ratio}: the threshold is higher than the members who can vote, so nothing can ever be approved.` };
    if (m.threshold <= 1) return { status: 'warn', detail: `${ratio}: one signature moves the funds.` };
    if (m.voters < 2) return { status: 'warn', detail: `${ratio}: fewer than two voting members.` };
    // The page tells contributors how the vault is controlled: that must be what's on-chain.
    const said = /(\d+)\s*-?\s*of\s*-?\s*(\d+)/i.exec(i.multisigLabel ?? '');
    if (said && (Number(said[1]) !== m.threshold || Number(said[2]) !== m.voters))
      return { status: 'fail', detail: `${ratio}, but the site says “${i.multisigLabel}”. Change the multisig in Squads (or PRESALE_MULTISIG_LABEL) so they match.` };
    return { status: 'pass', detail: `${ratio}: every transfer out needs ${m.threshold} approvals.` };
  }));

  // 4. Balance before opening / reconciliation once open.
  add(i.status === 'upcoming' ? 'Vault is empty before opening' : 'Vault reconciles', i.status === 'upcoming'
    ? loaded(i.vault, ({ lamports }) => lamports === 0n
      ? { status: 'pass', detail: '0 SOL in the vault.' }
      : { status: 'warn', detail: `${formatSol(lamports, 9)} SOL already in the vault before opening. The snapshot lists it as a refund (under the minimum or before the start); move it out with the multisig or leave it and refund it with the others.` })
    : loaded(i.reconciliation, (r) => r.ok
      ? { status: 'pass', detail: `Balance ${formatSol(r.live, 9)} SOL matches the vault’s history; ${formatSol(r.refundOwed, 9)} SOL of it is owed back.` }
      : { status: 'fail', detail: 'The vault’s balance doesn’t match its history, or SOL left it. See the alerts on the Presale tab.' }));

  // 5. Tokenomics.
  const sold = Math.round(i.hardCapSol * i.tokensPerSol);
  add('Tokenomics pass configProblems()', i.configProblems.length
    ? { status: 'fail', detail: i.configProblems.join(' ') }
    : { status: 'pass', detail: `0 problems. Hard cap × rate = ${i.hardCapSol.toLocaleString('en-US')} × ${i.tokensPerSol.toLocaleString('en-US')} = ${sold.toLocaleString('en-US')} = ${i.totalTokens.toLocaleString('en-US')} $LANTERN.` });

  // 6. End time.
  add('PRESALE_END_ISO is in the future and reasonable', (() => {
    const end = Date.parse(i.endIso);
    const start = i.startIso ? Date.parse(i.startIso) : NaN;
    if (!Number.isFinite(end)) return { status: 'fail' as const, detail: `PRESALE_END_ISO (${i.endIso || 'empty'}) isn’t a valid date.` };
    const when = new Date(end).toISOString().replace('.000Z', 'Z');
    const noStart = Number.isFinite(start) ? '' : ' No PRESALE_START_ISO: set one when opening so deposits made before then are listed as refunds.';
    if (end <= i.now) return i.status === 'ended'
      ? { status: 'pass' as const, detail: `Ended ${when}.` }
      : { status: 'fail' as const, detail: `${when} has passed.` };
    const from = Number.isFinite(start) && start > i.now ? start : i.now;
    const days = (end - from) / DAY;
    if (days < 1) return { status: 'warn' as const, detail: `${when}: less than a day of presale.${noStart}` };
    if (days > 90) return { status: 'warn' as const, detail: `${when}: ${Math.round(days)} days away, longer than usual.${noStart}` };
    return { status: noStart ? 'warn' as const : 'pass' as const, detail: `${when}, in ${days.toFixed(1)} days.${noStart}` };
  })());

  // 7. Public verification link.
  add('PRESALE_SQUADS_URL is set for public verification', (() => {
    if (!i.squadsUrl) return { status: 'fail' as const, detail: 'No Squads link: contributors can’t check who controls the vault.' };
    if (!/^https:\/\/app\.squads\.so\//.test(i.squadsUrl)) return { status: 'fail' as const, detail: `${i.squadsUrl} isn’t an https://app.squads.so/ link.` };
    if (!i.squadsUrl.includes(i.multisigAddress) && !i.squadsUrl.includes(i.monitoredVault)) return { status: 'warn' as const, detail: `${i.squadsUrl} names neither the multisig nor the vault.` };
    return { status: 'pass' as const, detail: i.squadsUrl };
  })());

  // 8. Build isolation.
  add('Admin panel is excluded from the production build', loaded(i.isolation, (r) => {
    const fails = r.findings.filter((f) => f.status === 'fail');
    if (!r.ok) return { status: 'fail', detail: fails.map((f) => f.text).join(' ') };
    if (!r.distChecked) return { status: 'warn', detail: 'Settings exclude admin/, but there’s no dist/ to inspect yet: run npm run build:devnet, then refresh.' };
    return { status: 'pass', detail: r.findings.filter((f) => f.status === 'pass').map((f) => f.text).join(' ') };
  }));
  return checks;
}
