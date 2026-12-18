// Types for api/telegram-webhook.ts (the implementation is plain ESM in webhook.mjs).
export declare function handleTelegramWebhook(request: Request, deps?: unknown): Promise<Response>;
export declare function authorized(header: string, secret: string): boolean;
