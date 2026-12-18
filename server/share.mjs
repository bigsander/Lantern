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
      return `${usd(m.raised)} of ${usd(m.target)} USDC raised. Back its vault on Lantern; trading opens when it’s full.`;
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

/** Alt text for /og-image.png, the site-wide link preview (the dark-mode logo). */
const LOGO_ALT = 'The Lantern logo: a lantern with an amber flame, beside the word Lantern.';

/** Title, description, canonical and link-preview tags, shared by the share page and the crawler page. */
function head({ title, ogTitle = title, description, canonical, image, imageAlt, status }) {
  return `    <meta charset="UTF-8" />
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
    <meta name="twitter:image:alt" content="${esc(imageAlt)}" />${status === 404 ? '\n    <meta name="robots" content="noindex" />' : ''}`;
}

function page({ redirect, ...meta }) {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
${head(meta)}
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

const STAGE = { funding: 'Being funded', trading: 'Trading', closed: 'Trading closed', resolving: 'Resolving', resolved: 'Resolved', cancelled: 'Not funded' };
const day = (ts) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * What search engines index for /markets/<slug>: the same facts the app shows (question, stage, odds,
 * volume, funding, closing date, resolution source) as plain HTML, since crawlers may not run the app's
 * JavaScript or wait for its Solana reads. No redirect: the canonical URL is this market page itself.
 */
function crawlerHtml(m, meta) {
  const rows = [
    ['Stage', STAGE[m.stage] ?? m.stage],
    ...(m.stage === 'funding' || m.stage === 'cancelled'
      ? [['Vault funding', `${usd(m.raised)} of ${usd(m.target)} USDC`], ['Funding ends', day(m.fundingDeadline)]]
      : [
          [m.stage === 'resolved' ? 'Outcome' : 'Chance of Yes', m.stage === 'resolved' ? outcomeName(m.outcome) : `${Math.round(m.yesPrice * 100)}% (Yes ${cents(m.yesPrice)}, No ${cents(1 - m.yesPrice)})`],
          ['Traded', `${usd(m.volume)} USDC`],
        ]),
    [m.stage === 'trading' || m.stage === 'funding' ? 'Trading closes' : 'Trading closed', day(m.closeTs)],
  ];
  const source = /^https?:\/\//.test(m.source ?? '') ? `<a href="${esc(m.source)}" rel="nofollow noopener">${esc(m.source.replace(/^https?:\/\//, ''))}</a>` : esc(m.source || 'Not given');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
${head(meta)}
    <style>body{margin:0;background:#0a0d13;color:#eaeff7;font:16px/1.55 system-ui,sans-serif}main,header{max-width:760px;margin:0 auto;padding:24px}a{color:#ffb547}dt{color:#8a94a6;font-size:14px}dd{margin:0 0 12px}</style>
  </head>
  <body>
    <header><a href="/">Lantern</a> · <a href="/markets">Markets</a> · <a href="/how-it-works">How it works</a></header>
    <main>
      <p>${esc(m.category)} · ${esc(STAGE[m.stage] ?? m.stage)}</p>
      <h1>${esc(m.question)}</h1>
      <p>${esc(describe(m))}</p>
      <dl>
${rows.map(([k, v]) => `        <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('\n')}
        <dt>Resolution source</dt><dd>${source}</dd>
      </dl>
      <p>On Lantern, a price is the market’s odds: Yes at 40¢ means a 40% chance. Each winning share pays 1 USDC and the other side pays nothing. The market’s resolver proposes the outcome from its source after trading closes, and anyone can challenge it before it pays.</p>
      <p><a href="${esc(meta.canonical)}">Open this market on Lantern</a></p>
    </main>
  </body>
</html>
`;
}

/** The crawler page for a market id or slug (404, noindex, if there's no such market). */
export async function crawlerPage(idOrSlug, origin) {
  const id = parseMarketId(idOrSlug);
  const m = id == null ? null : await getMarketView(id);
  if (!m) {
    const meta = {
      status: 404, title: 'Market not found · Lantern', description: 'There’s no Lantern market at this link.', canonical: `${origin}/markets`,
      image: `${origin}/og-image.png`, imageAlt: LOGO_ALT,
    };
    return { status: 404, html: `<!DOCTYPE html>\n<html lang="en">\n  <head>\n${head(meta)}\n  </head>\n  <body><p>There’s no market at this link. <a href="/markets">Browse markets</a></p></body>\n</html>\n` };
  }
  const odds = m.stage === 'resolved' ? `resolved ${outcomeName(m.outcome)}` : m.stage === 'funding' ? `${Math.round((m.raised / m.target) * 100)}% funded` : `Yes ${cents(m.yesPrice)}, No ${cents(1 - m.yesPrice)}`;
  const meta = {
    title: `${m.question} · Lantern`, ogTitle: m.question, description: describe(m), canonical: `${origin}/markets/${m.slug}`,
    image: `${origin}${cardPath(m)}`, imageAlt: `${m.question} On Lantern: ${odds}.`,
  };
  return { status: 200, html: crawlerHtml(m, meta) };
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
        canonical: `${origin}/markets`, image: `${origin}/og-image.png`, imageAlt: LOGO_ALT, redirect: '/markets',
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
