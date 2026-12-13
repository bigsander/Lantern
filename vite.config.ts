import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Link-preview crawlers that get the share page for /markets/<slug> (same list as the rewrite in vercel.json). */
const PREVIEW_CRAWLERS = /Twitterbot|facebookexternalhit|Discordbot|Slackbot|LinkedInBot|TelegramBot|WhatsApp/;

/**
 * Serves the share routes from server/routes.mjs in `vite` and `vite preview`, the same handlers the
 * Vercel Functions in api/ use:  /api/card?id=N (PNG card) and /m/N (share page with preview tags).
 * Routing mirrors vercel.json: crawlers get the share page for /markets/<slug>, other /api paths 404.
 */
function sharePages(): Plugin {
  const routes = () => import(pathToFileURL(fileURLToPath(new URL('./server/routes.mjs', import.meta.url))).href);
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const crawler = PREVIEW_CRAWLERS.test(req.headers['user-agent'] ?? '');
    const share = /^\/(?:api\/)?m\/([^/]+)\/?$/.exec(url.pathname) ?? (crawler ? /^\/markets\/([^/]+)$/.exec(url.pathname) : null);
    if (url.pathname !== '/api/card' && !share) {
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
      const response: Response = share ? await r.handleShare(request, decodeURIComponent(share[1])) : await r.handleCard(request);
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

export default defineConfig({
  plugins: [react(), sharePages()],
  // @solana/web3.js still references `global` in a few places.
  define: { global: 'globalThis' },
  // TOKEN_CA (the token's mint address, empty until launch) is read by the app and keeper/rebate.mjs.
  envPrefix: ['VITE_', 'TOKEN_CA'],
  server: { port: 5173 },
  preview: { port: 4173 },
});
