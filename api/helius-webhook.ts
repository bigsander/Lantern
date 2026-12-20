// Vercel Function: POST /api/helius-webhook. Helius Enhanced Transaction webhooks (Solana mainnet)
// → alerts in the Lantern Telegram group: presale contributions (SOL), new markets, vault deposits and
// milestones, trades. Logic in server/alerts/ (plain Node ESM, unit-tested: npm run test:alerts).
// Settings (environment only): HELIUS_WEBHOOK_SECRET (required: without it every request is refused),
// TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, and optional TELEGRAM_THREAD_ID, TG_TOPIC_PRESALE,
// TG_TOPIC_MARKETS, TG_PRESALE_BANNER_URL, TG_MARKET_BANNER_URL, MIN_ALERT_USDC, HELIUS_RPC_URL.
// The presale's address, caps, rate and dates come from src/config/presale.ts. See README → Telegram.
import { handleTelegramWebhook } from '../server/alerts/webhook.mjs';

export const POST = (request: Request): Promise<Response> => handleTelegramWebhook(request);
export const GET = (request: Request): Promise<Response> => handleTelegramWebhook(request);
