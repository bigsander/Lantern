import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
type Network = 'mainnet' | 'devnet' | 'preview';

const readDeployment = (name: string) => JSON.parse(fs.readFileSync(new URL(`./deployments/${name}.json`, import.meta.url), 'utf8'));
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};
const missingAddresses = (d: Record<string, unknown>) => ['programId', 'config', 'usdcMint', 'treasury', 'arbitrator'].filter((k) => !d[k]);

/**
 * Which network to build for, and its RPC. VITE_NETWORK picks one; unset, the app builds for mainnet
 * once scripts/mainnet-init.ts has filled in deployments/mainnet.json, and for devnet until then, so
 * pushing before the mainnet launch keeps the live site working on devnet.
 *
 * RPC: VITE_MAINNET_RPC_URL / VITE_DEVNET_RPC_URL for that network (so the mainnet key can sit in
 * Vercel ahead of launch without reaching the devnet site), else VITE_RPC_URL, else the cluster's
 * public RPC (devnet and preview only). Only the chosen network's URL is compiled into the bundle.
 *
 * A mainnet build with no deployment or no RPC stops with a message instead of shipping a site that
 * can't load a market (on Vercel the last good deployment stays live).
 */
function resolveNetwork(env: Record<string, string>, command: 'build' | 'serve'): { network: Network; rpc: string } {
  const chosen = env.VITE_NETWORK;
  if (chosen && !['mainnet', 'devnet', 'preview'].includes(chosen)) throw new Error(`VITE_NETWORK=${chosen}: use mainnet, devnet or preview.`);
  const mainnet = readDeployment('mainnet');
  const missing = missingAddresses(mainnet);
  const network = (chosen as Network) || (missing.length ? 'devnet' : 'mainnet');
  const other = network === 'mainnet' ? /devnet|testnet/i : /mainnet/i;
  const specific = network === 'mainnet' ? env.VITE_MAINNET_RPC_URL : network === 'devnet' ? env.VITE_DEVNET_RPC_URL : '';
  // A generic VITE_RPC_URL meant for the other network is left out rather than pointing the app at the wrong chain.
  const generic = env.VITE_RPC_URL && !other.test(env.VITE_RPC_URL) ? env.VITE_RPC_URL : '';
  const rpc = specific || generic;
  const why = chosen ? 'VITE_NETWORK' : network === 'mainnet' ? 'deployments/mainnet.json is filled in' : 'deployments/mainnet.json is not filled in yet';
  console.log(`[lantern] network: ${network} (${why}); RPC: ${rpc ? hostOf(rpc) ?? 'invalid URL' : 'public endpoint'}`);
  if (env.VITE_RPC_URL && !generic) console.warn(`[lantern] VITE_RPC_URL looks like another network's RPC, so this ${network} build doesn't use it.`);

  if (command === 'build' && network === 'mainnet') {
    const problems: string[] = [];
    if (missing.length) problems.push(`deployments/mainnet.json has no ${missing.join(', ')} yet: deploy the program, then run scripts/mainnet-init.ts (docs/mainnet-deploy.md).`);
    if (mainnet.usdcMint && mainnet.usdcMint !== MAINNET_USDC) problems.push(`deployments/mainnet.json: usdcMint must be mainnet USDC (${MAINNET_USDC}).`);
    if (!rpc) problems.push('No mainnet RPC: set VITE_MAINNET_RPC_URL (or VITE_RPC_URL) to a dedicated RPC (Helius, QuickNode…) with a key locked to your domain.');
    else if (!hostOf(rpc)) problems.push('The mainnet RPC URL isn’t a valid URL.');
    else if (other.test(rpc)) problems.push('The mainnet RPC URL points at a test network.');
    if (problems.length) throw new Error(`Mainnet build stopped:\n  - ${problems.join('\n  - ')}\nTo build the devnet app instead, set VITE_NETWORK=devnet (npm run build:devnet).`);
  }
  return { network, rpc };
}

/** Link-preview crawlers that get the share page for /markets/<slug> (same list as the rewrite in vercel.json). */
const PREVIEW_CRAWLERS = /Twitterbot|facebookexternalhit|Discordbot|Slackbot|LinkedInBot|TelegramBot|WhatsApp/;
/** Same list as server/routes.mjs SEARCH_CRAWLERS: these get ?view=crawler, as vercel.json does. */
const SEARCH_CRAWLERS = /Googlebot|Google-InspectionTool|bingbot|DuckDuckBot|Applebot|YandexBot|Baiduspider|Slurp|PetalBot|SeznamBot|Qwantify/;

/**
 * Serves the share routes from server/routes.mjs in `vite` and `vite preview`, the same handlers the
 * Vercel Functions in api/ use:  /api/card?id=N (PNG card), /m/N (share page with preview tags) and /sitemap.xml.
 * Routing mirrors vercel.json: crawlers get the share page for /markets/<slug>, other /api paths 404.
 */
function sharePages(): Plugin {
  const routes = () => import(pathToFileURL(fileURLToPath(new URL('./server/routes.mjs', import.meta.url))).href);
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const search = SEARCH_CRAWLERS.test(req.headers['user-agent'] ?? '');
    const crawler = search || PREVIEW_CRAWLERS.test(req.headers['user-agent'] ?? '');
    if (search) url.searchParams.set('view', 'crawler');
    const share = /^\/(?:api\/)?m\/([^/]+)\/?$/.exec(url.pathname) ?? (crawler ? /^\/markets\/([^/]+)$/.exec(url.pathname) : null);
    const sitemap = url.pathname === '/sitemap.xml';
    if (url.pathname !== '/api/card' && !share && !sitemap) {
      if (!url.pathname.startsWith('/api/')) return next();
      res.statusCode = 404;
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      return void res.end('Not found');
    }
    (async () => {
      const r = await routes();
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const request = new Request(url, { headers });
      const response: Response = sitemap ? await r.handleSitemap(request)
        : share ? await r.handleShare(request, decodeURIComponent(share[1])) : await r.handleCard(request);
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await response.arrayBuffer()));
    })().catch(next);
  };
  return {
    name: 'lantern-share-pages',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const { network, rpc } = resolveNetwork(env, command);
  // The share routes (server/, in dev and preview) read process.env, which Vite doesn't fill from .env
  // files: hand them this build's network and RPC, overwritten on every config load, under names
  // resolveNetwork doesn't read (a VITE_* value written here would outlive a deleted .env file).
  process.env.LANTERN_NETWORK = network === 'mainnet' ? 'mainnet' : 'devnet';
  if (rpc) process.env.LANTERN_APP_RPC = rpc;
  else delete process.env.LANTERN_APP_RPC;
  return {
    plugins: [react(), sharePages()],
    define: {
      // @solana/web3.js still references `global` in a few places.
      global: 'globalThis',
      // Fixed at build time (src/config.ts), so code for the other networks drops out of the bundle.
      __LANTERN_NETWORK__: JSON.stringify(network),
      __LANTERN_RPC__: JSON.stringify(rpc),
      // The $LANTERN mint (src/config/lanternToken.ts): VITE_LANTERN_MINT, or the older TOKEN_CA. Empty
      // until launch, and the app then shows "Token launching soon".
      __LANTERN_MINT__: JSON.stringify((env.VITE_LANTERN_MINT || env.TOKEN_CA || '').trim()),
    },
    envPrefix: ['VITE_'],
    server: { port: 5173 },
    preview: { port: 4173 },
  };
});
