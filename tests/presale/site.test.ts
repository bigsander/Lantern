// What the site shows: the 100 → 600 SOL stages, the live multisig read, the roadmap and where market
// data comes from (live, devnet or demo). Run: npm run test:presale
import test from 'node:test';
import assert from 'node:assert/strict';
import { HARD_CAP_SOL, SOFT_CAP_SOL } from '../../src/config/presale.ts';
import { HARD_CAP_LAMPORTS, milestonePercentText, presaleMilestone, raisedInStage, SOFT_CAP_LAMPORTS } from '../../src/lib/presale.ts';
import { decodeMultisigFacts } from '../../src/lib/squadsFacts.ts';

const SOL = 1_000_000_000n;

test('the stages come from the config: initial target = soft cap, extended target = hard cap', () => {
  assert.equal(SOFT_CAP_SOL, 100);
  assert.equal(HARD_CAP_SOL, 600);
  assert.equal(SOFT_CAP_LAMPORTS, 100n * SOL);
  assert.equal(HARD_CAP_LAMPORTS, 600n * SOL);
});

test('before 100 SOL: progress toward 100 SOL, from zero', () => {
  assert.deepEqual(presaleMilestone(0n), { stage: 'initial', from: 0n, to: 100n * SOL, pct: 0, remaining: 100n * SOL });
  const v = presaleMilestone(25n * SOL);
  assert.deepEqual([v.stage, v.pct, v.remaining], ['initial', 25, 75n * SOL]);
  assert.equal(presaleMilestone(1_000_000n).pct, 0, '0.001 SOL rounds down to 0.00%');
  assert.equal(presaleMilestone(SOL / 2n).pct, 0.5);
  const just = presaleMilestone(100n * SOL - 1n);
  assert.deepEqual([just.stage, just.remaining], ['initial', 1n]);
});

test('from 100 SOL: the extended bar starts at 100 SOL, not zero, and runs to 600', () => {
  const at = presaleMilestone(100n * SOL);
  assert.deepEqual(at, { stage: 'extended', from: 100n * SOL, to: 600n * SOL, pct: 0, remaining: 500n * SOL });
  const mid = presaleMilestone(350n * SOL);
  assert.deepEqual([mid.stage, mid.pct, mid.remaining], ['extended', 50, 250n * SOL]);
  assert.equal(presaleMilestone(225n * SOL).pct, 25);
});

test('at or past the hard cap: full, nothing remaining, never over 100%', () => {
  assert.deepEqual(presaleMilestone(600n * SOL), { stage: 'full', from: 100n * SOL, to: 600n * SOL, pct: 100, remaining: 0n });
  assert.equal(presaleMilestone(700n * SOL).pct, 100);
  assert.equal(presaleMilestone(-5n).stage, 'initial', 'a negative read is treated as zero');
});

/** A Squads v4 Multisig account, byte by byte. */
function multisig(threshold: number, perms: number[], rentCollector = false) {
  const b: number[] = [0xe0, 0x74, 0x79, 0xba, 0x44, 0xa1, 0x4f, 0xec, ...Array(64).fill(1)];
  b.push(threshold & 0xff, threshold >> 8, ...Array(4 + 8 + 8).fill(0));
  b.push(rentCollector ? 1 : 0, ...(rentCollector ? Array(32).fill(2) : []), 255);
  b.push(perms.length, 0, 0, 0);
  for (const p of perms) b.push(...Array(32).fill(3), p);
  return Uint8Array.from(b);
}

test('stage progress as text: "<1%" once SOL is in the stage, never a bare "0%" beside it', () => {
  const SOL = 1_000_000_000n;
  const text = (raised: bigint) => milestonePercentText(presaleMilestone(raised, 100n * SOL, 600n * SOL));
  assert.equal(text(0n), '0%', 'nothing raised: 0% is the truth');
  assert.equal(text(1n), '<1%', 'one lamport');
  assert.equal(text(SOL / 1000n), '<1%', '0.001 SOL, the vault today');
  assert.equal(text(SOL / 2n), '<1%');
  assert.equal(text(SOL), '1.0%');
  assert.equal(text((25n * SOL) / 2n), '12%');
  assert.equal(text(99n * SOL), '99%');
  assert.equal(text(100n * SOL), '0%', 'at the soft cap the extended stage starts from zero (the page says the milestone was achieved)');
  assert.equal(text(100n * SOL + SOL / 10n), '<1%');
  assert.equal(text(600n * SOL), '100%');
  assert.equal(raisedInStage(presaleMilestone(150n * SOL, 100n * SOL, 600n * SOL)), 50n * SOL);
});

test('multisig facts: threshold, members and voters from the account bytes', () => {
  assert.deepEqual(decodeMultisigFacts(multisig(2, [7, 7, 7])), { threshold: 2, members: 3, voters: 3 });
  assert.deepEqual(decodeMultisigFacts(multisig(2, [7, 1, 7], true)), { threshold: 2, members: 3, voters: 2 }, 'Initiate-only member, rent collector set');
  assert.throws(() => decodeMultisigFacts(Uint8Array.from([0, ...multisig(2, [7]).subarray(1)])), /Not a Squads v4 multisig/);
  assert.throws(() => decodeMultisigFacts(multisig(2, [7, 7]).subarray(0, 120)), /Unexpected Squads member list/);
});

/* ── The roadmap ── */

import { COMMUNITY_RULES, devUpdateView, formatUpdateDay, NEXT_DEV_UPDATE_DAY, phaseStatus, ROADMAP_PHASES, STATUS_LABEL, statusCounts } from '../../src/content/roadmap.ts';

test('roadmap: the four phases, in order, each with items', () => {
  assert.deepEqual(ROADMAP_PHASES.map((p) => [p.n, p.title]), [
    ['01', 'Trust & transparency'], ['02', 'Product development'], ['03', 'Community & ecosystem'], ['04', 'Future growth'],
  ]);
  for (const p of ROADMAP_PHASES) assert.ok(p.items.length >= 4 && p.tagline.endsWith('.'), p.title);
  assert.deepEqual(STATUS_LABEL, { completed: 'Completed', in_progress: 'In progress', planned: 'Planned' });
});

test('roadmap: every status is valid, and every completed item says what was done', () => {
  for (const p of ROADMAP_PHASES) {
    for (const i of p.items) {
      assert.ok(['planned', 'in_progress', 'completed'].includes(i.status), i.text);
      if (i.status === 'completed') assert.ok(i.done && i.done.length > 20, `completed without a note: ${i.text}`);
    }
  }
});

test('the next development update: 22 December 2026, a date of its own, never a presale date or countdown', () => {
  assert.equal(NEXT_DEV_UPDATE_DAY, '2026-12-22');
  assert.equal(formatUpdateDay(NEXT_DEV_UPDATE_DAY), '22 December 2026');
  const before = devUpdateView(Date.parse('2026-12-20T12:00:00Z'))!;
  assert.deepEqual([before.label, before.date, before.upcoming], ['Next development update', '22 December 2026', true]);
  assert.match(before.text, /On 22 December, we’ll share an update on our development progress, product improvements, and the next steps for the ecosystem\./);
  assert.equal(devUpdateView(Date.parse('2026-12-22T23:59:59Z'))!.upcoming, true, 'the whole day, in UTC');
  const after = devUpdateView(Date.parse('2026-12-23T00:00:00Z'))!;
  assert.deepEqual([after.label, after.upcoming], ['Development update', false]);
  for (const v of [before, after]) {
    assert.doesNotMatch(v.text + v.label, /presale|reopen|paused|launch/i, 'nothing about the presale or launches');
    assert.doesNotMatch(v.text, /\d{1,2}:\d{2}/, 'no time of day');
  }
  assert.equal(devUpdateView(Date.now(), 'soon'), null);
});

test('roadmap: no invented dates or deadlines anywhere in it', () => {
  const text = JSON.stringify(ROADMAP_PHASES) + COMMUNITY_RULES.join(' ');
  assert.doesNotMatch(text, /\b(20\d\d|Q[1-4]|January|February|March|April|May|June|July|August|September|October|November|December)\b/);
});

test('roadmap: a phase is completed only when all its items are, planned until any has started', () => {
  const item = (status: 'planned' | 'in_progress' | 'completed') => ({ text: status, status });
  const phase = (...s: ('planned' | 'in_progress' | 'completed')[]) => ({ n: '0', title: '', tagline: '', items: s.map(item) });
  assert.equal(phaseStatus(phase('completed', 'completed')), 'completed');
  assert.equal(phaseStatus(phase('completed', 'planned')), 'in_progress');
  assert.equal(phaseStatus(phase('planned', 'in_progress')), 'in_progress');
  assert.equal(phaseStatus(phase('planned', 'planned')), 'planned');
  assert.deepEqual(ROADMAP_PHASES.map(phaseStatus), ['in_progress', 'in_progress', 'planned', 'in_progress']);
  const c = statusCounts();
  assert.equal(c.completed + c.in_progress + c.planned, ROADMAP_PHASES.reduce((a, p) => a + p.items.length, 0));
});

/* ── Live, devnet or demo ── */

import { marketsForView, marketSource, SOURCE_LABEL } from '../../src/data/marketSource.ts';

test('a demo market is labelled Demo on every network; on-chain ones are Live on mainnet, Devnet on devnet', () => {
  assert.equal(marketSource({ sample: true }, 'mainnet'), 'demo');
  assert.equal(marketSource({ sample: true }, 'devnet'), 'demo');
  assert.equal(marketSource({}, 'mainnet'), 'live');
  assert.equal(marketSource({ sample: false }, 'devnet'), 'devnet');
  assert.equal(marketSource({}, 'preview'), 'preview');
  assert.deepEqual([SOURCE_LABEL.live, SOURCE_LABEL.devnet, SOURCE_LABEL.demo], ['Live', 'Devnet', 'Demo']);
});

test('the live and demo views never mix: every market is in exactly one', () => {
  const all = [{ id: 1 }, { id: 2, sample: true }, { id: 3, sample: false }, { id: 4, sample: true }];
  const live = marketsForView(all, 'live');
  const demo = marketsForView(all, 'demo');
  assert.deepEqual(live.map((m) => m.id), [1, 3]);
  assert.deepEqual(demo.map((m) => m.id), [2, 4]);
  assert.equal(live.length + demo.length, all.length);
  assert.ok(live.every((m) => !m.sample) && demo.every((m) => m.sample));
});
