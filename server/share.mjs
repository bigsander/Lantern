/**
 * /m/[id]: the link to share. Link previews (X, Discord, Telegram…) don't run JavaScript, so this
 * page carries the market's own Open Graph and Twitter tags, with a card image from /api/card, then
 * sends people on to the market page in the app.
 */
import { getMarketView, parseMarketId } from './market.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cents = (p) => `${Math.round(p * 100)}¢`;
const usd = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
const outcomeName = (o) => (o === 'yes' ? 'Yes' : o === 'no' ? 'No' : 'Invalid');

/** One line for the preview text under the title. */
export function describe(m) {
  switch (m.stage) {
    case 'trading':
      return `Yes ${cents(m.yesPrice)} · No ${cents(1 - m.yesPrice)} · ${usd(m.volume)} USDC traded. Trade Yes or No in USDC on Lantern.`;
    case 'funding':
      return `${usd(m.raised)} of ${usd(m.target)} USDC raised. Back its vault on Lantern; trading opens when it's full.`;
    case 'closed':
    case 'resolving':
      return `Trading closed at Yes ${cents(m.yesPrice)} · No ${cents(1 - m.yesPrice)}. The outcome is being resolved on Lantern.`;
    case 'resolved':
      return `Resolved ${outcomeName(m.outcome)} after ${usd(m.volume)} USDC traded on Lantern.`;
    default:
      return 'This market didn’t reach its funding target, so every backer was refunded. Lantern: Yes/No prediction markets on Solana.';
  }
}

/**
 * The card's URL changes whenever the card would look different (stage, price, volume), so X and
 * other link previews fetch a fresh image instead of a cached one.
 */
export const cardPath = (m) => `/api/card?id=${m.id}&v=${m.stage}-${Math.round(m.yesPrice * 100)}-${Math.round(m.volume)}`;

function page({ title, ogTitle = title, description, canonical, image, imageAlt, redirect, status }) {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    <link rel="canonical" href="${esc(canonical)}" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Lantern" />
    <meta property="og:title" content="${esc(ogTitle)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:url" content="${esc(canonical)}" />
    <meta property="og:image" content="${esc(image)}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${esc(imageAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(ogTitle)}" />
    <meta name="twitter:description" content="${esc(description)}" />
    <meta name="twitter:image" content="${esc(image)}" />
    <meta name="twitter:image:alt" content="${esc(imageAlt)}" />${status === 404 ? '\n    <meta name="robots" content="noindex" />' : ''}
    <meta http-equiv="refresh" content="0; url=${esc(redirect)}" />
    <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d13;color:#b6bfce;font:16px system-ui,sans-serif}a{color:#ffb547}</style>
  </head>
  <body>
    <p>Opening the market on Lantern… <a href="${esc(redirect)}">Continue</a></p>
    <script>location.replace(${JSON.stringify(redirect)});</script>
  </body>
</html>
`;
}

/** The share page for a market id (or any market URL slug ending in its id). */
export async function sharePage(idOrSlug, origin) {
  const id = parseMarketId(idOrSlug);
  const m = id == null ? null : await getMarketView(id);
  if (!m)
    return {
      status: 404,
      html: page({
        status: 404, title: 'Market not found · Lantern', description: 'There’s no Lantern market at this link. Browse the markets that are live.',
        canonical: `${origin}/markets`, image: `${origin}/og.png`, imageAlt: 'Lantern: Yes/No prediction markets on Solana.', redirect: '/markets',
      }),
    };
  const canonical = `${origin}/markets/${m.slug}`;
  const odds = m.stage === 'resolved' ? `resolved ${outcomeName(m.outcome)}` : m.stage === 'funding' ? `${Math.round((m.raised / m.target) * 100)}% funded` : `Yes ${cents(m.yesPrice)}, No ${cents(1 - m.yesPrice)}`;
  return {
    status: 200,
    html: page({
      title: `${m.question} · Lantern`, ogTitle: m.question, description: describe(m), canonical,
      image: `${origin}${cardPath(m)}`, imageAlt: `${m.question} On Lantern: ${odds}.`, redirect: `/markets/${m.slug}`,
    }),
  };
}
