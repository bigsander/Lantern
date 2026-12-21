// The Telegram bot's commands: the secret check, and that /presale and /stats use the real presale
// settings (src/config/presale.ts) in SOL, with the chain reads and Telegram stubbed out.
// Run: npm run test:alerts
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTelegramBot, commandOf } from '../../server/alerts/bot.mjs';
import * as lib from '../../src/lib/presale.ts';
import * as cfg from '../../src/config/presale.ts';

const SOL = 1_000_000_000n;
const LIVE_AT = lib.PRESALE_START_MS + 86_400_000;
const update = (text, extra = {}) => ({ update_id: 1, message: { message_id: 1, chat: { id: -1001, type: 'supergroup' }, text, ...extra } });
const request = (body, secret = 'bot-secret', method = 'POST') =>
  new Request('https://lanternmarkets.fun/api/telegram-bot', {
    method,
    headers: { 'content-type': 'application/json', ...(secret == null ? {} : { 'x-telegram-bot-api-secret-token': secret }) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });

/** Runs one update through the bot with stubs; returns the response, its JSON and what was posted. */
async function run(text, { secret, raised = SOL / 1000n, markets = [], now = LIVE_AT, extra, post } = {}) {
  const posted = [];
  const deps = {
    lib,
    cfg,
    now,
    network: 'mainnet',
    getBalance: async (address) => {
      assert.equal(address, lib.PRESALE_WALLET_ADDRESS, 'reads the presale vault from src/config/presale.ts');
      if (raised instanceof Error) throw raised;
      return raised;
    },
    listMarkets: async () => {
      if (markets instanceof Error) throw markets;
      return markets;
    },
    post: post ?? (async (m) => (posted.push(m), { ok: true })),
  };
  const res = await handleTelegramBot(request(update(text, extra), secret), deps);
  return { res, body: await res.json(), posted };
}

test('the secret: refused when it is missing or wrong, and when none is set at all', async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  for (const secret of [null, '', 'wrong', 'bot-secre']) {
    const { res, posted } = await run('/presale', { secret });
    assert.equal(res.status, 401, `secret ${JSON.stringify(secret)}`);
    assert.equal(posted.length, 0);
  }
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  const open = await run('/presale', { secret: 'anything' });
  assert.equal(open.res.status, 401, 'no TELEGRAM_WEBHOOK_SECRET: refused, not open');
  assert.equal(open.posted.length, 0);
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  assert.equal((await handleTelegramBot(request(null, 'bot-secret', 'GET'))).status, 405);
  assert.equal((await run('/presale', { secret: 'bot-secret' })).res.status, 200);
});

test('/presale: the vault balance in SOL, the page\'s stage, rate, wallet limits, deadline and vault', async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  const { body, posted } = await run('/presale@LanternMarketsBot', { secret: 'bot-secret' });
  assert.deepEqual(body, { ok: true, command: '/presale' });
  assert.equal(posted.length, 1);
  const { html, buttons, chatId, thread } = posted[0];
  assert.equal(chatId, -1001);
  assert.equal(thread, undefined, 'not in a topic: no thread');
  assert.match(html, /^🔥 <b>\$LANTERN presale: live now<\/b>/);
  assert.match(html, new RegExp(`<1% of the ${cfg.SOFT_CAP_SOL} SOL initial target`), '0.001 SOL raised: "<1%", not "0%"');
  assert.match(html, /<b>Raised:<\/b> 0\.001 SOL/);
  assert.match(html, new RegExp(`<b>Rate:</b> ${cfg.TOKENS_PER_SOL.toLocaleString('en-US')} \\$LANTERN per SOL`));
  assert.match(html, new RegExp(`<b>Per wallet:</b> ${cfg.MIN_CONTRIBUTION_SOL} to ${cfg.MAX_CONTRIBUTION_SOL} SOL`));
  assert.match(html, /<b>Ends:<\/b> 31 Dec 2026, 17:00 UTC/);
  assert.match(html, new RegExp(lib.PRESALE_WALLET_ADDRESS));
  assert.doesNotMatch(html, /USDC/, 'the presale is in SOL');
  assert.deepEqual(buttons, [
    { text: 'Join Presale', url: 'https://lanternmarkets.fun/presale' },
    { text: 'Verify the vault', url: `https://solscan.io/account/${lib.PRESALE_WALLET_ADDRESS}` },
  ]);
});

test('/presale past the soft cap, after the end, and when the balance cannot be read', async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  const soft = BigInt(cfg.SOFT_CAP_SOL) * SOL;
  const ext = (await run('/presale', { secret: 'bot-secret', raised: soft + 50n * SOL })).posted[0].html;
  assert.match(ext, /extended stage/);
  assert.match(ext, /to the hard cap/);
  const ended = (await run('/presale', { secret: 'bot-secret', now: lib.PRESALE_END_MS + 1 })).posted[0];
  assert.match(ended.html, /presale: closed/);
  assert.match(ended.html, /<b>Closed:<\/b> 31 Dec 2026, 17:00 UTC/);
  assert.equal(ended.buttons[0].text, 'Presale page');
  const down = (await run('/presale', { secret: 'bot-secret', raised: new Error('rpc down') })).posted[0].html;
  assert.match(down, /not readable right now/);
  assert.doesNotMatch(down, /▰|▱/, 'no progress is guessed');
});

test('/stats and /markets: presale SOL and the market counts the site uses; a failed read says so', async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  const markets = [{ stage: 'trading' }, { stage: 'trading' }, { stage: 'funding' }, { stage: 'resolved' }, { stage: 'closed' }];
  const stats = (await run('/stats', { secret: 'bot-secret', markets, raised: 25n * SOL })).posted[0];
  assert.match(stats.html, /Solana mainnet/);
  assert.match(stats.html, new RegExp(`<b>Presale raised:</b> 25 SOL \\(25% of the ${cfg.SOFT_CAP_SOL} SOL initial target\\)`));
  assert.match(stats.html, /<b>Markets:<\/b> 2 live for trading · 1 funding/);
  assert.deepEqual(stats.buttons.map((b) => b.url), ['https://lanternmarkets.fun/vault', 'https://lanternmarkets.fun/leaderboard'], 'the vaults page is /vault');
  assert.doesNotMatch(stats.html, /USDC/);
  const m = (await run('/markets', { secret: 'bot-secret', markets: new Error('rpc down') }));
  assert.equal(m.res.status, 200);
  assert.match(m.posted[0].html, /Right now: not available right now/);
});

test('/ping answers in the topic it was asked in; other text and unknown commands get nothing', async () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'bot-secret';
  const ping = (await run('/ping', { secret: 'bot-secret', extra: { is_topic_message: true, message_thread_id: 9 } })).posted[0];
  assert.equal(ping.thread, 9);
  assert.match(ping.html, /Chat id: <code>-1001<\/code>/);
  assert.match(ping.html, /Topic id: <code>9<\/code>/);
  assert.equal((await run('gm everyone', { secret: 'bot-secret' })).posted.length, 0);
  assert.equal((await run('/unknown', { secret: 'bot-secret' })).posted.length, 0);
  assert.match((await run('/help', { secret: 'bot-secret' })).posted[0].html, /\/presale: /);
  const failed = await run('/help', { secret: 'bot-secret', post: async () => ({ ok: false, description: 'chat not found' }) });
  assert.equal(failed.res.status, 200, 'still 200, so Telegram does not resend the update');
  assert.deepEqual(failed.body, { ok: false, command: '/help' });
});

test('commandOf', () => {
  assert.equal(commandOf('/Presale@LanternBot now'), '/presale');
  assert.equal(commandOf('  /stats  '), '/stats');
  assert.equal(commandOf(undefined), '');
});
