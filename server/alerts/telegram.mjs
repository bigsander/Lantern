/**
 * Posting to Telegram. Settings come only from the environment (Vercel → Settings → Environment
 * Variables), never from code:
 *   TELEGRAM_BOT_TOKEN   the bot's token from @BotFather
 *   TELEGRAM_CHAT_ID     the group's chat id (a negative number like -1001234567890)
 *   TELEGRAM_THREAD_ID   optional: the forum topic to post into (e.g. "Live Alerts")
 */
const setting = (name) => (process.env[name] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');

export function telegramConfigured() {
  return Boolean(setting('TELEGRAM_BOT_TOKEN') && setting('TELEGRAM_CHAT_ID'));
}

/**
 * Sends one HTML message, with link previews off. Resolves to { ok, description } and never throws,
 * so one failed post doesn't stop the others. The token is never logged.
 */
export async function sendTelegram(html, fetchImpl = fetch) {
  const token = setting('TELEGRAM_BOT_TOKEN');
  const chatId = setting('TELEGRAM_CHAT_ID');
  if (!token || !chatId) return { ok: false, description: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set' };
  const thread = setting('TELEGRAM_THREAD_ID');
  const body = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    // Both spellings: the current option and the older flag the request asked for.
    link_preview_options: { is_disabled: true },
    disable_web_page_preview: true,
    ...(thread ? { message_thread_id: Number(thread) } : {}),
  };
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: Boolean(json.ok), description: json.description ?? (res.ok ? '' : `HTTP ${res.status}`) };
  } catch (e) {
    return { ok: false, description: String(e?.message ?? e).replace(token, '***') };
  }
}
