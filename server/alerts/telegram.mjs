/**
 * Posting to Telegram. Settings come only from the environment (Vercel → Settings → Environment
 * Variables), never from code:
 *   TELEGRAM_BOT_TOKEN      the bot's token from @BotFather
 *   TELEGRAM_CHAT_ID        the group's chat id (a negative number like -1001234567890)
 *   TELEGRAM_THREAD_ID      optional: the forum topic alerts go to (e.g. "Live Alerts")
 *   TG_TOPIC_PRESALE        optional: a separate topic for presale alerts (else TELEGRAM_THREAD_ID)
 *   TG_TOPIC_MARKETS        optional: a separate topic for market alerts (else TELEGRAM_THREAD_ID)
 *   TG_PRESALE_BANNER_URL   optional: an image (https URL) posted with each presale alert
 *   TG_MARKET_BANNER_URL    optional: an image (https URL) posted with each market alert
 */
const setting = (name) => (process.env[name] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
const isHttpsUrl = (u) => {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};

export function telegramConfigured() {
  return Boolean(setting('TELEGRAM_BOT_TOKEN') && setting('TELEGRAM_CHAT_ID'));
}

/** Where a kind of alert goes: its topic and banner, from the settings above. */
export function routing(kind) {
  const topic = kind === 'presale' ? 'TG_TOPIC_PRESALE' : kind === 'markets' ? 'TG_TOPIC_MARKETS' : '';
  const banner = kind === 'presale' ? 'TG_PRESALE_BANNER_URL' : kind === 'markets' ? 'TG_MARKET_BANNER_URL' : '';
  return { thread: (topic && setting(topic)) || setting('TELEGRAM_THREAD_ID'), photo: banner ? setting(banner) : '' };
}

/** One Bot API call. Resolves to { ok, description } and never throws; the token is never logged. */
async function call(method, body, fetchImpl) {
  const token = setting('TELEGRAM_BOT_TOKEN');
  if (!token) return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not set' };
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: Boolean(json.ok), description: json.description ?? (res.ok ? '' : `HTTP ${res.status}`) };
  } catch (e) {
    return { ok: false, description: String(e?.message ?? e).replaceAll(token, '***') };
  }
}

/**
 * Posts one HTML message to `chatId` (and topic `thread`), with link previews off and, if given, a
 * row of link buttons. With a `photo` (an https image URL) it goes as the photo's caption instead,
 * which Telegram caps at 1024 characters: longer messages, and a photo Telegram can't fetch, fall back
 * to a plain message so the alert still posts.
 */
export async function postMessage({ chatId, thread, html, buttons, photo }, fetchImpl = fetch) {
  const threadId = Number(thread);
  const common = {
    chat_id: chatId,
    parse_mode: 'HTML',
    ...(thread && Number.isInteger(threadId) ? { message_thread_id: threadId } : {}),
    ...(buttons?.length ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.text, url: b.url }))] } } : {}),
  };
  if (photo && isHttpsUrl(photo) && html.length <= 1024) {
    const r = await call('sendPhoto', { ...common, photo, caption: html }, fetchImpl);
    if (r.ok) return r;
    console.warn('[telegram] banner not posted, sending the text alone:', r.description);
  }
  // Both spellings: the current option and the older flag.
  return call('sendMessage', { ...common, text: html, link_preview_options: { is_disabled: true }, disable_web_page_preview: true }, fetchImpl);
}

/**
 * Sends one alert to the group: a string of HTML, or { html, kind: 'presale' | 'markets', buttons }
 * (kind picks the topic and banner). Resolves to { ok, description } and never throws, so one failed
 * post doesn't stop the others.
 */
export async function sendTelegram(message, fetchImpl = fetch) {
  const m = typeof message === 'string' ? { html: message } : message;
  const chatId = setting('TELEGRAM_CHAT_ID');
  if (!setting('TELEGRAM_BOT_TOKEN') || !chatId) return { ok: false, description: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set' };
  return postMessage({ chatId, ...routing(m.kind), html: m.html, buttons: m.buttons }, fetchImpl);
}
