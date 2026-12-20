// Vercel Function: POST /api/telegram-bot. The Lantern bot's commands in Telegram: /presale, /stats,
// /markets, /ping, /help. Logic in server/alerts/bot.mjs (plain Node ESM, unit-tested).
// Settings (environment only): TELEGRAM_WEBHOOK_SECRET (required: the secret_token given to
// setWebhook; without it every request is refused), TELEGRAM_BOT_TOKEN, and optional HELIUS_RPC_URL.
// Presale numbers come from src/config/presale.ts and the vault's balance. See README → Telegram.
import { handleTelegramBot } from '../server/alerts/bot.mjs';

export const POST = (request: Request): Promise<Response> => handleTelegramBot(request);
export const GET = (request: Request): Promise<Response> => handleTelegramBot(request);
