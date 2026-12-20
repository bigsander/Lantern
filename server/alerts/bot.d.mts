// Types for api/telegram-bot.ts (the implementation is plain ESM in bot.mjs).
export declare function handleTelegramBot(request: Request, deps?: unknown): Promise<Response>;
export declare function commandOf(text: unknown): string;
export declare const COMMANDS: ReadonlyArray<readonly [string, string]>;
