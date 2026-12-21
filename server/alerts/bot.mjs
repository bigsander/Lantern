/**
 * POST /api/telegram-bot: the Lantern bot's commands (/presale, /stats, /markets, /ping, /help).
 * Telegram calls it with each update once the bot's webhook points here; it answers in the same chat
 * and topic. Stateless.
 *
 * Security: the secret_token given to setWebhook comes back on every call as the
 * X-Telegram-Bot-Api-Secret-Token header; it must equal TELEGRAM_WEBHOOK_SECRET or the request gets
 * 401 and nothing is sent. With no secret set, every request is refused.
 *
 * Numbers come from the chain and the presale's own settings and maths (src/config/presale.ts and
 * src/lib/presale.ts, loaded as TypeScript by Node's type stripping): the same vault balance, stages,
 * rate and dates as the /presale page.
 */
import { authorized } from './webhook.mjs';
import { postMessage } from './telegram.mjs';
import { presaleProgressLines } from './presale.mjs';
import { escapeHtml, fmtNumber, site } from './format.mjs';
import { getAdminConfig, getEffectiveOffsets } from '../adminStore.mjs';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const setting = (name) => (process.env[name] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
const utc = (ms) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';

/** The commands, as /help lists them. */
export const COMMANDS = [
  ['/presale', 'the $LANTERN presale: raised, stage, rate and deadline'],
  ['/stats', 'Lantern on-chain overview'],
  ['/markets', 'how Lantern markets work, and how many are live'],
  ['/ping', 'check the bot is online (shows this chat and topic id)'],
];

/** "/presale@LanternBot extra" → "/presale". */
export const commandOf = (text) => String(text ?? '').trim().split(/\s+/)[0].split('@')[0].toLowerCase();

const marketCounts = async (listMarkets) => {
  const all = await listMarkets();
  return { live: all.filter((m) => m.stage === 'trading').length, funding: all.filter((m) => m.stage === 'funding').length };
};
const countsLine = (c) => (c ? `${fmtNumber(c.live)} live for trading · ${fmtNumber(c.funding)} funding` : 'not available right now');

/** The /presale answer, from the page's own settings, status and stages. */
export async function presaleReply({ lib, cfg, getBalance, now }) {
  const sol = (l, dp = 3) => escapeHtml(lib.formatSol(l, dp));
  const status = lib.shownPresaleStatus(now);
  const label = { live: 'live now', upcoming: 'opening soon', paused: 'paused', ended: 'closed' }[status] ?? status;
  const lines = [`🔥 <b>$LANTERN presale: ${label}</b>`, ''];
  const walletSet = lib.isPresaleAddressSet();
  let raised = null;
  if (walletSet) {
    try { const [bal, cfg] = await Promise.all([getBalance(lib.PRESALE_WALLET_ADDRESS), getAdminConfig()]); const eff = getEffectiveOffsets(cfg); raised = bal + BigInt(Math.round((eff.presaleBaseSol || 0) * 1_000_000_000)); } catch (e) { console.warn('[bot] presale balance read failed:', e?.message ?? e); }
  }
  if (raised != null) lines.push(...presaleProgressLines(raised, { milestone: (r) => lib.presaleMilestone(r), percentText: lib.milestonePercentText, formatSol: lib.formatSol }), '');
  else if (walletSet) lines.push('📈 <b>Raised:</b> not readable right now: see the presale page', '');
  const rate = lib.PRESALE_MODEL === 'fixed_rate' ? `${fmtNumber(cfg.TOKENS_PER_SOL)} $LANTERN per SOL` : 'pro rata to the SOL raised';
  lines.push(
    `🪙 <b>Rate:</b> ${rate}`,
    `💳 <b>Per wallet:</b> ${sol(lib.MIN_LAMPORTS)} to ${sol(lib.MAX_LAMPORTS)} SOL`,
  );
  if (status === 'live') lines.push(`⏰ <b>Ends:</b> ${utc(lib.PRESALE_END_MS)}`);
  else if (status === 'upcoming' && Number.isFinite(lib.PRESALE_START_MS) && lib.PRESALE_START_MS > now) lines.push(`⏰ <b>Opens:</b> ${utc(lib.PRESALE_START_MS)}`);
  else if (status === 'ended') lines.push(`⏰ <b>Closed:</b> ${utc(lib.PRESALE_END_MS)}`);
  if (walletSet) lines.push(`🔒 <b>Vault:</b> <code>${escapeHtml(lib.PRESALE_WALLET_ADDRESS)}</code>`);
  const buttons = [{ text: status === 'live' ? 'Join Presale' : 'Presale page', url: `${site()}/presale` }];
  if (walletSet) buttons.push({ text: 'Verify the vault', url: `https://solscan.io/account/${lib.PRESALE_WALLET_ADDRESS}` });
  return { html: lines.join('\n'), buttons };
}

/** The /stats answer: the presale's SOL and the market counts the site's own stats use. */
export async function statsReply({ lib, getBalance, listMarkets, network }) {
  let raisedLine = '🔥 <b>Presale raised:</b> not readable right now';
  if (lib.isPresaleAddressSet()) {
    try {
      const [bal, cfg] = await Promise.all([getBalance(lib.PRESALE_WALLET_ADDRESS), getAdminConfig()]); const eff = getEffectiveOffsets(cfg); const raised = bal + BigInt(Math.round((eff.presaleBaseSol || 0) * 1_000_000_000));
      const m = lib.presaleMilestone(raised);
      const stage = m.stage === 'initial' ? `of the ${escapeHtml(lib.formatSol(m.to, 0))} SOL initial target` : m.stage === 'full' ? 'hard cap reached' : 'of the extended stage';
      raisedLine = `🔥 <b>Presale raised:</b> ${escapeHtml(lib.formatSol(raised, 3))} SOL (${m.stage === 'full' ? stage : `${lib.milestonePercentText(m)} ${stage}`})`;
    } catch (e) { console.warn('[bot] presale balance read failed:', e?.message ?? e); }
  }
  let counts = null;
  try { counts = await marketCounts(listMarkets); } catch (e) { console.warn('[bot] market list failed:', e?.message ?? e); }
  return {
    html: [
      `📈 <b>Lantern on-chain overview</b> (Solana ${escapeHtml(network)})`,
      '',
      raisedLine,
      `📊 <b>Markets:</b> ${countsLine(counts)}`,
      '💸 <b>Trading fee:</b> 1.2% to the market’s vault backers, 0.3% to the protocol',
      '',
      'Vault totals, volume and trader rankings are live on the site.',
    ].join('\n'),
    buttons: [{ text: 'Live vaults', url: `${site()}/vault` }, { text: 'Leaderboard', url: `${site()}/leaderboard` }],
  };
}

export async function marketsReply({ listMarkets, network }) {
  let counts = null;
  try { counts = await marketCounts(listMarkets); } catch (e) { console.warn('[bot] market list failed:', e?.message ?? e); }
  return {
    html: [
      `📊 <b>Lantern markets</b> (Solana ${escapeHtml(network)})`,
      '',
      '• Yes/No markets on real-world questions, settled in USDC',
      '• Back a market’s vault while it funds; trading opens once it’s full',
      '• Vault backers earn 1.2% of every trade; 0.3% goes to the protocol',
      `• Right now: ${countsLine(counts)}`,
    ].join('\n'),
    buttons: [{ text: 'Browse markets', url: `${site()}/markets` }, { text: 'Open vaults', url: `${site()}/vault` }],
  };
}

const helpReply = () => ({
  html: ['🏮 <b>Lantern bot</b>', '', ...COMMANDS.map(([c, d]) => `${c}: ${escapeHtml(d)}`)].join('\n'),
  buttons: [{ text: 'Open Lantern', url: site() }],
});

/**
 * `deps` lets tests replace the chain reads, the presale settings and Telegram (see tests/alerts).
 * Production reads through server/market.mjs.
 */
export async function handleTelegramBot(request, deps = {}) {
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const secret = setting('TELEGRAM_WEBHOOK_SECRET');
  if (!secret) console.error('[bot] TELEGRAM_WEBHOOK_SECRET is not set: every request is refused');
  if (!authorized(request.headers.get('x-telegram-bot-api-secret-token') ?? '', secret)) return json(401, { error: 'unauthorized' });
  if (!deps.post && !setting('TELEGRAM_BOT_TOKEN')) {
    console.error('[bot] TELEGRAM_BOT_TOKEN is not set');
    return json(200, { ok: false, reason: 'telegram not configured' });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return json(400, { error: 'body is not JSON' });
  }
  const msg = update?.message;
  const command = commandOf(msg?.text);
  if (!msg?.chat?.id || !command.startsWith('/')) return json(200, { ok: true });

  // Always 200 from here: Telegram resends an update that gets an error, which would answer twice.
  try {
    const chain = deps.chain ?? (await import('../market.mjs'));
    const ctx = {
      lib: deps.lib ?? (await import('../../src/lib/presale.ts')),
      cfg: deps.cfg ?? (await import('../../src/config/presale.ts')),
      getBalance: deps.getBalance ?? chain.getLamports,
      listMarkets: deps.listMarkets ?? chain.listMarkets,
      network: deps.network ?? chain.network(),
      now: deps.now ?? Date.now(),
    };
    const thread = msg.is_topic_message ? msg.message_thread_id : undefined;
    let reply = null;
    if (command === '/presale') reply = await presaleReply(ctx);
    else if (command === '/stats') reply = await statsReply(ctx);
    else if (command === '/markets') reply = await marketsReply(ctx);
    else if (command === '/help' || command === '/start') reply = helpReply();
    else if (command === '/ping')
      reply = { html: `✅ <b>Bot is online</b>\n• Chat id: <code>${escapeHtml(msg.chat.id)}</code>\n• Topic id: <code>${escapeHtml(thread ?? 'none (General)')}</code>` };
    if (!reply) return json(200, { ok: true });
    const post = deps.post ?? postMessage;
    const r = await post({ chatId: msg.chat.id, thread, ...reply });
    if (!r.ok) console.error('[bot] reply failed:', r.description);
    return json(200, { ok: r.ok, command });
  } catch (e) {
    console.error('[bot]', command, e?.message ?? e);
    return json(200, { ok: false, command });
  }
}
