/**
 * The two dynamic routes, as Web-standard Request → Response handlers so any host can mount them:
 *   GET /api/card?id=12   PNG share card (server/card.mjs)
 *   GET /m/12             share page with the market's link-preview tags (server/share.mjs)
 * Mounted by api/ (Vercel Functions) and by the Vite dev/preview server (vite.config.ts).
 */
import { renderCard } from './card.mjs';
import { getMarketView, parseMarketId } from './market.mjs';
import { sharePage } from './share.mjs';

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
    const { status, html } = await sharePage(idOrSlug, origin);
    return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60, s-maxage=60' } });
  } catch (e) {
    console.error(`[lantern] share page for ${idOrSlug} failed:`, e);
    // Solana didn't answer: send people to the market anyway (the preview falls back to the site card).
    const id = parseMarketId(idOrSlug);
    const location = id == null || /^\d+$/.test(idOrSlug) ? '/markets' : `/markets/${encodeURIComponent(idOrSlug)}`;
    return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
  }
}
