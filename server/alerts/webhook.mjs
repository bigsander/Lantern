/**
 * POST /api/helius-webhook: Helius Enhanced Transaction webhooks (Solana mainnet) → alerts in the
 * Lantern Telegram group. Stateless and database-free. (The old address, /api/telegram-webhook, is
 * rewritten here by vercel.json.)
 *
 * Security: Helius sends the "Authentication Header" set on the webhook as the Authorization header;
 * it must equal HELIUS_WEBHOOK_SECRET, or the request gets 401 and nothing is posted. With no secret
 * set, every request is refused.
 *
 * Reliability: always answers 200 once the request is authenticated (Helius retries non-2xx, which
 * would repost alerts), logs failures, and skips signatures this warm instance has already handled.
 * A retry that reaches a fresh instance can still repost: avoiding that would need storage.
 */
import { timingSafeEqual } from 'node:crypto';
import { sendTelegram, telegramConfigured } from './telegram.mjs';
import { alertSources } from './sources.mjs';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const setting = (name) => (process.env[name] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');

/** Constant-time comparison of the Authorization header with the secret (also accepts "Bearer <secret>"). */
export function authorized(header, secret) {
  if (!secret || !header) return false;
  const given = header.startsWith('Bearer ') ? header.slice(7) : header;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const seen = new Set();
const remember = (sig) => {
  seen.add(sig);
  if (seen.size > 1000) seen.delete(seen.values().next().value);
};

/**
 * `deps` lets tests replace the chain reads and Telegram (see tests/alerts). Production uses
 * server/market.mjs and the Telegram Bot API.
 */
export async function handleTelegramWebhook(request, deps = {}) {
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const secret = setting('HELIUS_WEBHOOK_SECRET');
  if (!secret) console.error('[alerts] HELIUS_WEBHOOK_SECRET is not set: every request is refused');
  if (!authorized(request.headers.get('authorization') ?? '', secret)) return json(401, { error: 'unauthorized' });
  if (!deps.send && !telegramConfigured()) {
    console.error('[alerts] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set');
    return json(200, { ok: false, reason: 'telegram not configured' });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json(400, { error: 'body is not JSON' });
  }
  const txs = Array.isArray(payload) ? payload : [payload];
  const send = deps.send ?? sendTelegram;
  const sources = deps.sources ?? (await alertSources());

  let posted = 0;
  const failures = [];
  for (const tx of txs) {
    const sig = tx?.signature;
    if (!sig || tx.transactionError || seen.has(sig)) continue;
    let messages = [];
    for (const source of sources) {
      try {
        messages = messages.concat(await source(tx));
      } catch (e) {
        failures.push(`${sig}: ${e?.message ?? e}`);
      }
    }
    for (const message of messages) {
      const r = await send(message);
      if (r.ok) posted++;
      else failures.push(`${sig}: telegram: ${r.description}`);
    }
    if (!failures.some((f) => f.startsWith(sig))) remember(sig);
  }
  if (failures.length) console.error('[alerts]', failures.join(' | '));
  return json(200, { ok: failures.length === 0, transactions: txs.length, posted });
}
