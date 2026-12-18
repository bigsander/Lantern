// Telegram alerts: the pure helpers, instruction detection, message content and the webhook's auth
// and flow, with the chain reads and Telegram stubbed out. Run: npm run test:alerts
import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, crossedThreshold, progressBar, fmtPercent, curvePrice, curvePriceAtRaised, shortAddress } from '../../server/alerts/format.mjs';
import { lanternInstructionKinds, marketAlerts, proposalMessage } from '../../server/alerts/markets.mjs';
import { handleTelegramWebhook, authorized } from '../../server/alerts/webhook.mjs';
import { sendTelegram } from '../../server/alerts/telegram.mjs';

test('escapeHtml escapes what Telegram HTML mode needs (and quotes for attributes)', () => {
  assert.equal(escapeHtml('Will <b>BTC</b> & "ETH" > $100k?'), 'Will &lt;b&gt;BTC&lt;/b&gt; &amp; &quot;ETH&quot; &gt; $100k?');
  assert.equal(escapeHtml(null), '');
  // Already-escaped text is escaped again, never trusted.
  assert.equal(escapeHtml('&amp;'), '&amp;amp;');
});

test('stateless threshold crossing: before = after − deposit', () => {
  const T = 1_000_000_000; // 1,000 USDC in micro-USDC
  const cross = (before, after) => crossedThreshold(before, after, T);
  assert.equal(cross(700_000_000, 760_000_000), 0.75);
  assert.equal(cross(749_999_999, 750_000_000), 0.75, 'landing exactly on the line counts');
  assert.equal(cross(750_000_000, 800_000_000), null, 'already past 75% before this deposit');
  assert.equal(cross(800_000_000, 950_000_000), 0.9);
  assert.equal(cross(500_000_000, 1_000_000_000), 1, 'only the highest threshold crossed is reported');
  assert.equal(cross(950_000_000, 999_999_999), null, 'a millionth short of the target is not funded');
  assert.equal(cross(0, 100_000_000), null);
  assert.equal(crossedThreshold(-5, 760, 1000), 0.75, 'a negative "before" is treated as 0');
  assert.equal(crossedThreshold(10, 5, 1000), null, 'no deposit, no crossing');
  assert.equal(crossedThreshold(0, 900, 0), null, 'no target, no crossing');
});

test('percent, progress bar, curve price and short addresses', () => {
  assert.equal(fmtPercent(0.9), '90%');
  assert.equal(fmtPercent(0.999), '99.9%');
  assert.equal(fmtPercent(0.0345), '3.5%');
  assert.equal(fmtPercent(1), '100%');
  assert.equal(progressBar(0.6), '▰▰▰▰▰▰▱▱▱▱');
  assert.equal(progressBar(0.01), '▰▱▱▱▱▱▱▱▱▱', 'any progress shows one cell');
  assert.equal(progressBar(0), '▱▱▱▱▱▱▱▱▱▱');
  // Same curve as the app: 1 USDC at the start, k = 2 at the end (T = 8,000 → S = 5,333.33).
  const S = (2 * 8000) / 3;
  assert.equal(curvePrice(0, S, 8000), 1);
  assert.ok(Math.abs(curvePrice(S, S, 8000) - 2) < 1e-9);
  // From USDC raised instead of shares sold: the same curve (1 at 0 raised, 2 at the target).
  assert.equal(curvePriceAtRaised(0, S, 8000), 1);
  assert.ok(Math.abs(curvePriceAtRaised(8000, S, 8000) - 2) < 1e-9);
  const s = 1000;
  const raisedAt = s + ((8000 - S) * s * s) / (S * S);
  assert.ok(Math.abs(curvePriceAtRaised(raisedAt, S, 8000) - curvePrice(s, S, 8000)) < 1e-9, 'both forms agree mid-curve');
  assert.equal(shortAddress('BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY'), 'Bkyv…XkgY');
});

// A tiny base58 codec for the fixtures (Bitcoin alphabet, as Solana uses).
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58encode = (bytes) => {
  let n = BigInt('0x' + (Buffer.from(bytes).toString('hex') || '0'));
  let s = '';
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b === 0) s = '1' + s; else break; }
  return s;
};
const b58decode = (s) => {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
  const lead = s.match(/^1*/)[0].length;
  return Uint8Array.from([...Array(lead).fill(0), ...Buffer.from(n === 0n ? '' : hex, 'hex')]);
};

const PROGRAM = 'BkyvEtoqaE78fG3hpSiMbUf6rBka7ZkTw6GHkQBjXkgY';
const FUND = [218, 188, 111, 221, 152, 113, 174, 7];
const PROPOSE = [39, 201, 255, 2, 194, 181, 58, 105];
const ix = (disc, programId = PROGRAM) => ({ programId, data: b58encode([...disc, 1, 2, 3, 4, 5, 6, 7, 8]), accounts: [], innerInstructions: [] });

test('finds Lantern fund / propose instructions, top level or inner, and ignores other programs', () => {
  const kinds = (tx) => [...lanternInstructionKinds(tx, PROGRAM, b58decode)].sort();
  assert.deepEqual(kinds({ instructions: [ix(FUND)] }), ['fund']);
  assert.deepEqual(kinds({ instructions: [{ ...ix([0, 0, 0, 0, 0, 0, 0, 0], 'Other111'), innerInstructions: [ix(PROPOSE)] }] }), ['propose_market']);
  assert.deepEqual(kinds({ instructions: [ix(FUND, 'SomeOtherProgram1111111111111111111111111')] }), []);
  assert.deepEqual(kinds({ instructions: [ix([1, 1, 1, 1, 1, 1, 1, 1])] }), [], 'a Lantern trade is not an alert');
});

const MARKET = {
  id: 7, slug: 'will-sol-hit-500-7', question: 'Will SOL hit <$500> & stay?', target: 1000, raised: 0,
  lpSupply: 0, supplyAtTarget: 2000 / 3, yesPriceBps: 4000, fundingDeadline: 1_800_000_000,
};
const bn = (n) => ({ toString: () => String(n) });
const deps = (events, market = MARKET) => ({
  programId: PROGRAM,
  decodeBase58: b58decode,
  programEvents: async () => events,
  getMarketAt: async () => market,
});

test('a deposit that crosses 90% gives one "Almost funded" alert with the real numbers, escaped', async () => {
  const events = [{ name: 'Funded', data: { market: 'Mkt', backer: 'B', cost: bn(150_000_000), shares: bn(1), raised: bn(920_000_000) } }];
  const [msg, ...rest] = await marketAlerts({ signature: 'sig1', instructions: [ix(FUND)] }, deps(events));
  assert.equal(rest.length, 0);
  assert.match(msg, /^<b>Almost funded: 92%<\/b>/);
  assert.match(msg, /Will SOL hit &lt;\$500&gt; &amp; stay\?/);
  assert.match(msg, /920 \/ 1,000 USDC/);
  assert.match(msg, /80\.00 USDC left until trading opens/);
  assert.match(msg, /href="https:\/\/lanternmarkets\.fun\/markets\/will-sol-hit-500-7"/);
});

test('filling the vault gives "Vault funded: trading is live"; a small deposit gives nothing', async () => {
  const full = [{ name: 'Funded', data: { market: 'Mkt', backer: 'B', cost: bn(300_000_000), shares: bn(1), raised: bn(1_000_000_000) } }, { name: 'Graduated', data: {} }];
  const [msg] = await marketAlerts({ signature: 's', instructions: [ix(FUND)] }, deps(full));
  assert.match(msg, /^<b>Vault funded: trading is live<\/b>/);
  const small = [{ name: 'Funded', data: { market: 'Mkt', backer: 'B', cost: bn(10_000_000), shares: bn(1), raised: bn(300_000_000) } }];
  assert.deepEqual(await marketAlerts({ signature: 's', instructions: [ix(FUND)] }, deps(small)), []);
});

test('a new market gives a proposal alert; transactions without Lantern instructions read nothing', async () => {
  const events = [{ name: 'MarketProposed', data: { market: 'Mkt', id: bn(7), proposer: 'CS63BkfZLqbn9VYiVdQJsLGcEgj1fMxrdc4QJ6qdxWMv', target: bn(1), funding_deadline: bn(1), close_ts: bn(1) } }];
  const [msg] = await marketAlerts({ signature: 's', instructions: [ix(PROPOSE)] }, deps(events));
  assert.match(msg, /^<b>New market proposed<\/b>/);
  assert.match(msg, /Vault target: 1,000 USDC/);
  assert.match(msg, /Trading opens at Yes 40¢/);
  assert.match(msg, /Proposed by CS63…xWMv/);
  let read = false;
  const none = await marketAlerts({ signature: 's', instructions: [] }, { ...deps([]), programEvents: async () => { read = true; return []; } });
  assert.deepEqual(none, []);
  assert.equal(read, false, 'no RPC call for unrelated transactions');
  assert.match(proposalMessage({ ...MARKET, lpSupply: 100 }, 'x'), /next share now 1\.\d{3} USDC/);
});

test('authorization: exact secret (or Bearer secret), compared in constant time', () => {
  assert.equal(authorized('s3cret', 's3cret'), true);
  assert.equal(authorized('Bearer s3cret', 's3cret'), true);
  assert.equal(authorized('s3cre', 's3cret'), false);
  assert.equal(authorized('', 's3cret'), false);
  assert.equal(authorized('anything', ''), false, 'no secret configured: everything is refused');
});

const request = (body, auth = 'test-secret', method = 'POST') =>
  new Request('https://lanternmarkets.fun/api/telegram-webhook', { method, headers: { authorization: auth, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined });

test('webhook: 401 without the secret, posts each alert once, skips failed transactions and repeats', async () => {
  process.env.HELIUS_WEBHOOK_SECRET = 'test-secret';
  const sent = [];
  const opts = { send: async (html) => (sent.push(html), { ok: true }), sources: [async (tx) => (tx.signature.startsWith('alert') ? [`msg ${tx.signature}`] : [])] };
  assert.equal((await handleTelegramWebhook(request([], 'wrong'), opts)).status, 401);
  assert.equal(sent.length, 0);
  assert.equal((await handleTelegramWebhook(request([], 'x', 'GET'), opts)).status, 405);

  const batch = [{ signature: 'alert-1' }, { signature: 'quiet-2' }, { signature: 'alert-3', transactionError: { InstructionError: [0, 'Custom'] } }];
  const res = await handleTelegramWebhook(request(batch), opts);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, transactions: 3, posted: 1 });
  assert.deepEqual(sent, ['msg alert-1']);
  // Helius retrying the same delivery: already handled on this instance, not posted again.
  await handleTelegramWebhook(request([{ signature: 'alert-1' }]), opts);
  assert.equal(sent.length, 1);
});

test('sendTelegram: HTML mode, link previews off, the topic thread when set', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '123:abc';
  process.env.TELEGRAM_CHAT_ID = '-1001';
  process.env.TELEGRAM_THREAD_ID = '42';
  let call;
  const r = await sendTelegram('<b>hi</b>', async (url, init) => { call = { url, body: JSON.parse(init.body) }; return new Response('{"ok":true}'); });
  assert.equal(r.ok, true);
  assert.equal(call.url, 'https://api.telegram.org/bot123:abc/sendMessage');
  assert.deepEqual(call.body, { chat_id: '-1001', text: '<b>hi</b>', parse_mode: 'HTML', link_preview_options: { is_disabled: true }, disable_web_page_preview: true, message_thread_id: 42 });
  delete process.env.TELEGRAM_BOT_TOKEN;
  assert.equal((await sendTelegram('x')).ok, false, 'not configured: reports it instead of throwing');
});
