// Vercel Function: POST /api/telegram-webhook. Helius Enhanced Transaction webhooks (Solana mainnet)
// → alerts in the Lantern Telegram group. Logic in server/alerts/ (plain Node ESM, unit-tested).
// Settings (environment only): HELIUS_WEBHOOK_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
// optional TELEGRAM_THREAD_ID and HELIUS_RPC_URL. See README → Telegram alerts.
import { handleTelegramWebhook } from '../server/alerts/webhook.mjs';

export const POST = (request: Request): Promise<Response> => handleTelegramWebhook(request);
export const GET = (request: Request): Promise<Response> => handleTelegramWebhook(request);
