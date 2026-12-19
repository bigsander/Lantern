import type { AdminPublicEnv } from './server/env.ts';

declare global {
  /** Public admin settings from .env.local, compiled in by admin/vite.config.ts (no RPC key, no secrets). */
  const __ADMIN_ENV__: AdminPublicEnv;
}
