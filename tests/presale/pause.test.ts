// The emergency pause switch (PRESALE_STATUS 'paused', not in use: the presale is live) and the
// snapshot's refund of SOL sent inside a pause (PRESALE_PAUSES, empty: there has been no pause).
// Run: npm run test:presale
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESALE_END_ISO, PRESALE_PAUSES, PRESALE_REOPENS_ON, PRESALE_START_ISO, PRESALE_STATUS } from '../../src/config/presale.ts';
import {
  classifyContributions, configProblems, configProblemsFor, CURRENT_CONFIG, formatDay, inPause, overridePresaleStatus, PRESALE_END_MS,
  PRESALE_PAUSE_WINDOWS, PRESALE_START_MS, presaleRules, presaleStatus, presaleStatusAt, reopeningText, shownPresaleStatus,
  type IncomingTransfer, type PresaleRules,
} from '../../src/lib/presale.ts';

const start = Date.parse('2026-12-19T19:00:00Z');
const end = Date.parse('2026-12-31T17:00:00Z');
const at = (status: string, iso: string) => presaleStatusAt(status, start, end, Date.parse(iso));

test('paused stays paused at any time in the window: the clock never reopens it', () => {
  assert.equal(at('paused', '2026-12-18T00:00:00Z'), 'paused', 'before the start');
  assert.equal(at('paused', '2026-12-20T12:00:00Z'), 'paused');
  assert.equal(at('paused', '2026-12-22T00:00:00Z'), 'paused', 'not even on the reopening day: reopening is by hand');
  assert.equal(at('paused', '2026-12-31T16:59:59Z'), 'paused');
  assert.equal(at('paused', '2026-12-31T17:00:00Z'), 'ended', 'the end still closes it');
});

test('the other states are unchanged by the new one', () => {
  assert.equal(at('live', '2026-12-20T12:00:00Z'), 'live');
  assert.equal(at('live', '2026-12-19T18:59:59Z'), 'upcoming');
  assert.equal(at('upcoming', '2026-12-18T00:00:00Z'), 'upcoming');
  assert.equal(at('ended', '2026-12-20T12:00:00Z'), 'ended');
});

test('the configuration: live, the pause switch unused, no reopening date, no setup problems', () => {
  assert.equal(PRESALE_STATUS, 'live');
  assert.equal(PRESALE_REOPENS_ON, '');
  assert.deepEqual(configProblems(), []);
  assert.equal(shownPresaleStatus(Date.parse('2026-12-20T12:00:00Z')), 'live');
  assert.equal(presaleStatus(Date.parse('2026-12-22T09:00:00Z')), 'live', 'the 22 December development update changes nothing');
  assert.equal(reopeningText(Date.parse('2026-12-20T12:00:00Z')), 'Reopening date to be announced', 'only ever shown while paused');
});

test('the reopening line: a date, never a time; once the day has passed it says the date is being confirmed', () => {
  assert.equal(formatDay('2026-12-22'), '22 December 2026');
  assert.equal(reopeningText(Date.parse('2026-12-20T12:00:00Z'), '2026-12-22'), 'Opening on 22 December 2026');
  assert.equal(reopeningText(Date.parse('2026-12-22T23:59:59Z'), '2026-12-22'), 'Opening on 22 December 2026', 'the whole day, in UTC');
  assert.equal(reopeningText(Date.parse('2026-12-23T00:00:00Z'), '2026-12-22'), 'Reopening date to be confirmed');
  assert.equal(reopeningText(Date.now(), ''), 'Reopening date to be announced');
  assert.equal(reopeningText(Date.now(), '22/12/2026'), 'Reopening date to be announced');
  assert.doesNotMatch(reopeningText(Date.parse('2026-12-20T12:00:00Z'), PRESALE_REOPENS_ON), /\d{1,2}:\d{2}/, 'no invented time of day');
});

test('config checks accept the pause and catch a bad reopening date', () => {
  assert.deepEqual(configProblemsFor({ ...CURRENT_CONFIG, status: 'paused', reopensOn: '', pauses: [{ from: '2026-12-19T19:00:00Z', until: '' }] }), []);
  assert.ok(configProblemsFor({ ...CURRENT_CONFIG, reopensOn: '22 Dec' }).some((p) => /PRESALE_REOPENS_ON/.test(p)));
  assert.ok(configProblemsFor({ ...CURRENT_CONFIG, status: 'halted' }).some((p) => /upcoming, live, paused or ended/.test(p)));
});

test('the snapshot rules keep the same window and caps, and add the pauses', () => {
  const r = presaleRules();
  assert.equal(r.startMs, PRESALE_START_MS);
  assert.equal(r.endMs, PRESALE_END_MS);
  assert.equal(PRESALE_START_MS, Date.parse(PRESALE_START_ISO));
  assert.equal(PRESALE_END_MS, Date.parse(PRESALE_END_ISO));
  assert.deepEqual(r.pauses, PRESALE_PAUSE_WINDOWS);
});

test('no pause has taken effect: every transfer in the window counts as usual', () => {
  assert.deepEqual(PRESALE_PAUSES, []);
  assert.deepEqual(PRESALE_PAUSE_WINDOWS, []);
  for (const iso of ['2026-12-19T19:00:00Z', '2026-12-20T21:00:00Z', '2026-12-22T12:00:00Z', '2026-12-30T12:00:00Z']) assert.equal(inPause(Date.parse(iso)), false, iso);
  const s = classifyContributions([{ signature: 'x', slot: 1, order: 1, blockTime: Date.parse('2026-12-22T12:00:00Z') / 1000, from: 'W1111111111111111111111111111111111111111111', lamports: 1_000_000_000n }], presaleRules());
  assert.deepEqual([s.transfers[0].eligible, s.transfers[0].reasons], [1_000_000_000n, []], 'a contribution on 22 Dec counts');
});

/* ── Refunding what arrives during a pause ── */

const SOL = 1_000_000_000n;
const T0 = Date.parse('2027-03-01T00:00:00Z') / 1000;
const RULES: PresaleRules = {
  startMs: T0 * 1000, endMs: (T0 + 10 * 86_400) * 1000, minLamports: SOL / 10n, maxLamports: SOL / 2n, hardCapLamports: SOL,
  // Paused from day 2 to day 4, and again from day 8 with no end.
  pauses: [{ fromMs: (T0 + 2 * 86_400) * 1000, untilMs: (T0 + 4 * 86_400) * 1000 }, { fromMs: (T0 + 8 * 86_400) * 1000, untilMs: NaN }],
};
let n = 0;
const tx = (from: string, lamports: bigint, at: number): IncomingTransfer => ({ signature: `s${++n}`, slot: n, order: n, blockTime: at, from, lamports });
const A = 'AAAA1111111111111111111111111111111111111111';
const B = 'BBBB1111111111111111111111111111111111111111';

test('SOL sent during a pause is refunded whole, with its own reason; the edges are exact', () => {
  const s = classifyContributions([
    tx(A, SOL / 5n, T0 + 86_400), // day 1: counts
    tx(A, SOL / 5n, T0 + 2 * 86_400), // exactly at the pause start: refunded
    tx(B, SOL / 5n, T0 + 4 * 86_400 - 1), // the last second of the pause: refunded
    tx(B, SOL / 5n, T0 + 4 * 86_400), // exactly at the reopening: counts
    tx(A, SOL / 5n, T0 + 9 * 86_400), // inside the open-ended pause: refunded
  ], RULES);
  assert.deepEqual(s.transfers.map((t) => [t.eligible, t.refund, t.reasons]), [
    [SOL / 5n, 0n, []],
    [0n, SOL / 5n, ['during_pause']],
    [0n, SOL / 5n, ['during_pause']],
    [SOL / 5n, 0n, []],
    [0n, SOL / 5n, ['during_pause']],
  ]);
  assert.equal(s.totalEligible, 2n * SOL / 5n);
  assert.deepEqual(s.wallets.find((w) => w.wallet === A)!.reasons, ['during_pause']);
});

test('SOL sent during a pause uses up neither the wallet maximum nor the hard cap', () => {
  const s = classifyContributions([
    tx(A, SOL / 2n, T0 + 3 * 86_400), // a full wallet maximum, during the pause
    tx(A, SOL / 2n, T0 + 5 * 86_400), // after reopening: the whole maximum is still available
    tx(B, SOL / 2n, T0 + 5 * 86_400 + 60), // fills the hard cap with A's
  ], RULES);
  assert.deepEqual(s.transfers.map((t) => t.eligible), [0n, SOL / 2n, SOL / 2n]);
  assert.equal(s.totalEligible, SOL);
});

test('before the start and after the end keep their own reasons, pause or not', () => {
  const s = classifyContributions([tx(A, SOL / 5n, T0 - 60), tx(B, SOL / 5n, T0 + 11 * 86_400)], RULES);
  assert.deepEqual(s.transfers.map((t) => t.reasons), [['before_start'], ['after_end']]);
});

test('config checks keep the pause and the status in step', () => {
  const at = (over: Partial<typeof CURRENT_CONFIG>) => configProblemsFor({ ...CURRENT_CONFIG, ...over });
  assert.deepEqual(at({}), [], 'live, no pause');
  assert.deepEqual(at({ status: 'paused', pauses: [{ from: '2026-12-19T19:00:00Z', until: '' }] }), [], 'paused, with an open pause');
  assert.ok(at({ status: 'paused', pauses: [{ from: '2026-12-19T19:00:00Z', until: '2026-12-22T12:00:00Z' }] }).some((p) => /no open pause/.test(p)), 'paused without an open pause');
  assert.ok(at({ status: 'paused' }).some((p) => /no open pause/.test(p)), 'paused with no pause listed at all');
  assert.ok(at({ status: 'live', pauses: [{ from: '2026-12-19T19:00:00Z', until: '' }] }).some((p) => /still has an open pause/.test(p)), 'reopened without closing the pause');
  assert.deepEqual(at({ status: 'live', pauses: [{ from: '2026-12-19T19:00:00Z', until: '2026-12-22T12:00:00Z' }] }), [], 'reopened properly');
  assert.ok(at({ pauses: [{ from: 'soon', until: '' }] }).some((p) => /valid from time/.test(p)));
  assert.ok(at({ pauses: [{ from: '2026-12-22T00:00:00Z', until: '2026-12-21T00:00:00Z' }, { from: '2026-12-23T00:00:00Z', until: '' }] }).some((p) => /until time after it/.test(p)));
  assert.ok(at({ pauses: [{ from: '2026-12-20T00:00:00Z', until: '' }, { from: '2026-12-21T00:00:00Z', until: '' }] }).some((p) => /only one pause can be open/.test(p)));
});

test('the preview-only override stands in for PRESALE_STATUS, time rules included', () => {
  try {
    overridePresaleStatus('live');
    assert.equal(presaleStatus(Date.parse('2026-12-20T12:00:00Z')), 'live');
    assert.equal(presaleStatus(Date.parse('2026-12-19T18:00:00Z')), 'upcoming', 'still waits for the start');
    overridePresaleStatus('paused');
    assert.equal(presaleStatus(Date.parse('2026-12-20T12:00:00Z')), 'paused');
  } finally {
    overridePresaleStatus(null);
  }
  assert.equal(presaleStatus(Date.parse('2026-12-20T12:00:00Z')), 'live', 'back to the config');
});
