/**
 * The local admin panel (`npm run admin`): a Vite dev server on 127.0.0.1:4173 only, never built,
 * never deployed. Separate from the site's vite.config.ts, which doesn't know admin/ exists.
 * - Settings come from .env.local (see .env.local.example). The RPC URL stays in this server: the
 *   page talks to /__rpc here, which forwards read-only calls (admin/server/rpcProxy.ts).
 * - No private keys anywhere: nothing in the panel can sign; multisig actions link to app.squads.so.
 */
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminEnv } from './server/env.ts';
import { adminServer } from './server/plugin.ts';
import { redactUrl } from './server/rpcProxy.ts';

const HOST = '127.0.0.1';
const PORT = 4173;
const adminRoot = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = path.resolve(adminRoot, '..');

export default defineConfig(({ command, mode, isPreview }) => {
  if (command === 'build' || isPreview) {
    throw new Error('The Lantern admin panel is local-only: it is never built, previewed or deployed. Start it with `npm run admin`.');
  }
  // Only the admin's own keys, read here in Node. The page gets the public part through `define`.
  const env = loadEnv(mode, projectRoot, ['VITE_ADMIN_', 'VITE_PRESALE_', 'VITE_LEGACY_', 'VITE_TREASURY_']);
  const admin = adminEnv(env);
  console.log(`[admin] RPC: ${admin.upstream.configured ? redactUrl(admin.upstream.url) : `${admin.upstream.url} (public fallback: set VITE_ADMIN_RPC_URL in .env.local)`}`);
  if (admin.upstream.problem) console.warn(`[admin] ${admin.upstream.problem}`);
  for (const p of admin.public.problems) console.warn(`[admin] ${p}`);
  return {
    root: adminRoot,
    // Fonts and logo come from the site's public/ folder (served locally only).
    publicDir: path.join(projectRoot, 'public'),
    cacheDir: path.join(projectRoot, 'node_modules', '.vite-admin'),
    // No .env value reaches the page through import.meta.env (nothing starts with this prefix).
    envPrefix: 'LANTERN_ADMIN_PAGE_NEVER_',
    plugins: [react(), adminServer({ upstream: admin.upstream, projectRoot, port: PORT, secrets: admin.secrets })],
    define: {
      global: 'globalThis',
      // src/config.ts is imported for shared constants: as on the mainnet site, but with no RPC URL in the page.
      __LANTERN_NETWORK__: JSON.stringify('mainnet'),
      __LANTERN_RPC__: JSON.stringify(''),
      __LANTERN_MINT__: JSON.stringify(''),
      __ADMIN_ENV__: JSON.stringify(admin.public),
    },
    server: {
      host: HOST,
      port: PORT,
      strictPort: true,
      open: false,
      cors: false,
      fs: { strict: true, allow: [projectRoot] },
    },
    clearScreen: false,
  };
});
