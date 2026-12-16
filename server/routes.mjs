/**
 * The dynamic routes, as Web-standard Request → Response handlers so any host can mount them:
 *   GET /api/card?id=12   PNG share card (server/card.mjs)
 *   GET /m/12             share page with the market's link-preview tags (server/share.mjs); search
 *                         engines get the market as an indexable page instead (crawlerPage)
 *   GET /sitemap.xml      the site's pages and every on-chain market
 * Mounted by api/ (Vercel Functions) and by the Vite dev/preview server (vite.config.ts).
 */
import fs from 'node:fs';
import { renderCard } from './card.mjs';
import { getMarketView, listMarkets, parseMarketId } from './market.mjs';
import { crawlerPage, sharePage } from './share.mjs';

/**
 * Search engines get a page to index instead of the share page's redirect. vercel.json (and the Vite
 * plugin in dev) send them to ?view=crawler: the page depends on the URL, never on the user agent,
 * because the CDN caches by URL and would otherwise hand one bot's page to the other.
 */
export const SEARCH_CRAWLERS = /Googlebot|Google-InspectionTool|bingbot|DuckDuckBot|Applebot|YandexBot|Baiduspider|Slurp|PetalBot|SeznamBot|Qwantify/;

const text = (status, body) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
/** Error text for a response: RPC keys masked, since messages can quote the URL. The full error goes to the logs. */
const safe = (e) => String(e?.message ?? e).replace(/(api[-_]?key=|token=)[^&\s"']+/gi, '$1***').replace(/(quiknode\.pro\/)[^/\s"']+/gi, '$1***').slice(0, 300);

/** Absolute site origin for link-preview URLs (X ignores relative ones): SITE_URL, else the request's host. */
export function originOf(request) {
  const site = (process.env.SITE_URL || process.env.VITE_SITE_URL || '').replace(/\/$/, '');
  if (site) return site;
  const h = request.headers;
  const host = h.get('x-forwarded-host') || h.get('host') || new URL(request.url).host;
  const proto = (h.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '')).split(',')[0];
  return `${proto}://${host}`;
}

export async function handleCard(request) {
  const id = parseMarketId(new URL(request.url).searchParams.get('id'));
  if (id == null) return text(400, 'Pass ?id=<market number>, for example /api/card?id=8');
  let m;
  try {
    m = await getMarketView(id);
  } catch (e) {
    console.error(`[lantern] reading market #${id} failed:`, e);
    return text(502, `Couldn’t read market #${id} from Solana: ${safe(e)}`);
  }
  if (!m) return text(404, `There’s no market #${id}.`);
  try {
    const png = await renderCard(m);
    return new Response(png, {
      headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=3600' },
    });
  } catch (e) {
    console.error(`[lantern] rendering the card for market #${id} failed:`, e);
    return text(503, safe(e));
  }
}

export async function handleShare(request, idOrSlug) {
  const origin = originOf(request);
  try {
    const search = new URL(request.url).searchParams.get('view') === 'crawler';
    const { status, html } = await (search ? crawlerPage : sharePage)(idOrSlug, origin);
    return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60, s-maxage=60' } });
  } catch (e) {
    console.error(`[lantern] share page for ${idOrSlug} failed:`, e);
    // Solana didn't answer: send people to the market anyway (the preview falls back to the site card).
    const id = parseMarketId(idOrSlug);
    const location = id == null || /^\d+$/.test(idOrSlug) ? '/markets' : `/markets/${encodeURIComponent(idOrSlug)}`;
    return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
  }
}

/** Static pages from src/meta.json (the ones worth indexing), plus every market that wasn't cancelled. */
export async function handleSitemap(request) {
  const origin = originOf(request);
  const meta = JSON.parse(fs.readFileSync(new URL('../src/meta.json', import.meta.url), 'utf8'));
  const urls = Object.keys(meta.routes).filter((r) => r !== '404' && r !== '/portfolio').map((r) => `${origin}${r}`);
  let complete = true;
  try {
    for (const m of await listMarkets()) if (m.stage !== 'cancelled') urls.push(`${origin}/markets/${encodeURIComponent(m.slug)}`);
  } catch (e) {
    // Solana didn't answer: the static pages still make a valid sitemap; try again sooner.
    console.error('[lantern] listing markets for the sitemap failed:', e);
    complete = false;
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u.replace(/&/g, '&amp;')}</loc></url>`).join('\n')}\n</urlset>\n`;
  return new Response(xml, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': complete ? 'public, max-age=3600, s-maxage=3600' : 'public, max-age=300, s-maxage=300' },
  });
}
