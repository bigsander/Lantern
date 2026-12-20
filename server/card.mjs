/**
 * /api/card: a 1200×630 PNG share card for one market. The question, the Yes/No odds bar (or
 * funding progress, or the outcome) and Lantern branding, in the site's colours and fonts.
 *
 * Drawn with satori (layout → SVG) and resvg (SVG → PNG). Fonts are TTF copies of the site's own
 * woff2 files (satori can't read woff2), made by `node scripts/card-fonts.mjs` into server/fonts.
 */
import fs from 'node:fs';
import { network } from './market.mjs';

const C = {
  bg: '#0a0d13', surface: '#141924', track: '#1b2230', line: '#344056',
  text: '#eaeff7', text2: '#b6bfce', muted: '#8b95a8', yes: '#2dd4bf', no: '#fb7185', fund: '#d5dbe5',
}; // = src/styles/tokens.css

let fonts = null;
function loadFonts() {
  const font = (file, name, weight) => ({ name, weight, style: 'normal', data: fs.readFileSync(new URL(`./fonts/${file}`, import.meta.url)) });
  fonts ??= [
    font('space-grotesk-latin-700-normal.ttf', 'Space Grotesk', 700),
    font('manrope-latin-600-normal.ttf', 'Manrope', 600),
    font('manrope-latin-700-normal.ttf', 'Manrope', 700),
    font('jetbrains-mono-latin-500-normal.ttf', 'JetBrains Mono', 500),
  ];
  return fonts;
}

/** The logo (mark, amber flame, wordmark), read from src/brand/logo.ts so there's one copy of it. */
let logo = null;
function logoDataUri() {
  if (!logo) {
    const src = fs.readFileSync(new URL('../src/brand/logo.ts', import.meta.url), 'utf8');
    const num = (name) => Number(new RegExp(`${name} = ([\\d.]+)`).exec(src)?.[1]);
    const str = (name) => new RegExp(`${name} = '([^']+)'`).exec(src)?.[1];
    const [width, height, stroke] = [num('LOGO_WIDTH'), num('LOGO_HEIGHT'), num('WORDMARK_STROKE')];
    const [mark, flame, word, amber] = [str('MARK_PATH'), str('FLAME_PATH'), str('WORDMARK_PATH'), str('BRAND_AMBER')];
    if (!width || !height || !stroke || !mark || !flame || !word || !amber) throw new Error('Couldn’t read the logo from src/brand/logo.ts');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><path fill="${C.text}" d="${mark}"/><path fill="${amber}" d="${flame}"/><path fill="${C.text}" stroke="${C.text}" stroke-width="${stroke}" stroke-linejoin="miter" d="${word}"/></svg>`;
    logo = { ratio: width / height, uri: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` };
  }
  return logo;
}

/** Element helper for satori: h('div', style, ...children). Every div is a flex box. */
const h = (type, style = {}, ...children) => ({
  type,
  props: { style: type === 'div' ? { display: 'flex', ...style } : style, children: children.length === 1 ? children[0] : children },
});
const pct = (p) => `${Math.round(p * 100)}%`;
/** "% funded" exactly as the site shows it (fmtFunded in src/components/market.tsx): <1%, one decimal under 10%. */
const funded = (p) => (p > 0 && p < 0.01 ? '<1%' : p > 0 && p < 0.1 ? `${(p * 100).toFixed(1)}%` : pct(Math.min(p, 1)));
const cents = (p) => `${Math.round(p * 100)}¢`;
const usd = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });

function bar(parts) {
  return h('div', { height: 24, borderRadius: 12, overflow: 'hidden', backgroundColor: C.track },
    ...parts.filter(([w]) => w > 0).map(([w, color]) => h('div', { width: `${Math.max(0, Math.min(100, w * 100))}%`, height: '100%', backgroundColor: color })));
}

function bottom(m) {
  const figure = (value, label, color = C.text) => h('div', { alignItems: 'baseline', gap: 16 },
    h('span', { fontFamily: 'JetBrains Mono', fontWeight: 500, fontSize: 64, color }, value),
    h('span', { fontSize: 30, fontWeight: 600, color: C.text2 }, label));
  const row = (left, right) => h('div', { justifyContent: 'space-between', alignItems: 'flex-end' }, left, right);
  const side = (text, color) => h('span', { fontSize: 28, fontWeight: 700, color }, text);

  if (m.stage === 'funding') {
    const p = m.target > 0 ? m.raised / m.target : 0;
    return [
      row(figure(funded(p), 'funded'), h('span', { fontSize: 28, fontWeight: 600, color: C.muted }, `${usd(m.raised)} of ${usd(m.target)} USDC`)),
      bar([[p, C.fund]]),
      h('span', { fontSize: 26, fontWeight: 600, color: C.muted }, 'Trading opens when the vault is full'),
    ];
  }
  if (m.stage === 'resolved') {
    const color = m.outcome === 'yes' ? C.yes : m.outcome === 'no' ? C.no : C.text2;
    const name = m.outcome === 'yes' ? 'Yes' : m.outcome === 'no' ? 'No' : 'Invalid';
    return [
      row(h('span', { fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 64, color }, `Resolved ${name}`),
        h('span', { fontSize: 28, fontWeight: 600, color: C.muted }, `${usd(m.volume)} USDC traded`)),
      bar([[1, color]]),
      h('span', { fontSize: 26, fontWeight: 600, color: C.muted }, name === 'Invalid' ? 'Every share redeems for 0.5 USDC' : `Each ${name} share pays 1 USDC`),
    ];
  }
  if (m.stage === 'cancelled') {
    return [
      h('span', { fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 56, color: C.text2 }, 'Didn’t reach its funding target'),
      bar([[m.target > 0 ? m.raised / m.target : 0, C.muted]]),
      h('span', { fontSize: 26, fontWeight: 600, color: C.muted }, 'Every backer was refunded in full'),
    ];
  }
  return [
    row(figure(pct(m.yesPrice), 'chance of Yes'),
      h('span', { fontSize: 28, fontWeight: 600, color: C.muted }, m.stage === 'trading' ? `${usd(m.volume)} USDC volume` : 'Trading closed')),
    bar([[m.yesPrice, C.yes], [1 - m.yesPrice, C.no]]),
    h('div', { justifyContent: 'space-between' }, side(`Yes ${cents(m.yesPrice)}`, C.yes), side(`No ${cents(1 - m.yesPrice)}`, C.no)),
  ];
}

function tree(m) {
  const q = m.question.length > 160 ? `${m.question.slice(0, 157)}…` : m.question;
  // Bigger for short questions; clamped (with an ellipsis) so a long one can't push the odds out of frame.
  const size = q.length <= 50 ? 68 : q.length <= 95 ? 54 : 42;
  const lines = size === 42 ? 4 : 3;
  const { ratio, uri } = logoDataUri();
  // satori adds padding outside a fixed size and resolves 100% widths against the full box, so the
  // frame uses margins and the rows stretch (the flex default) instead of width: 100%.
  return h('div', {
    width: 1200, height: 630, flexDirection: 'column', backgroundColor: C.bg, color: C.text, fontFamily: 'Manrope',
    backgroundImage: `linear-gradient(180deg, ${C.bg} 0%, ${C.surface} 100%)`,
  },
  h('div', { flexGrow: 1, flexDirection: 'column', margin: '56px 72px 60px' },
  h('div', { justifyContent: 'space-between', alignItems: 'center' },
    { type: 'img', props: { src: uri, width: Math.round(52 * ratio), height: 52 } },
    h('div', { border: `2px solid ${C.line}`, borderRadius: 999, padding: '8px 22px', fontSize: 24, fontWeight: 600, color: C.text2 }, network() === 'devnet' ? 'USDC · Solana devnet' : 'USDC · Solana')),
  h('div', { flexGrow: 1, minHeight: 16 }),
  h('span', { fontSize: 24, fontWeight: 700, color: C.muted, letterSpacing: 3, textTransform: 'uppercase', marginBottom: 14 }, m.category),
  h('div', { display: 'block', lineClamp: lines, fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: size, lineHeight: 1.12, letterSpacing: -1, color: C.text, marginBottom: size === 42 ? 28 : 40 }, q),
  h('div', { flexDirection: 'column', gap: 18 }, ...bottom(m))));
}

/** PNG bytes for one market (see server/market.mjs for `m`). */
export async function renderCard(m) {
  let satori;
  let Resvg;
  try {
    ({ default: satori } = await import('satori'));
    ({ Resvg } = await import('@resvg/resvg-js'));
  } catch {
    throw new Error('The card renderer isn’t installed: run `npm install satori @resvg/resvg-js`.');
  }
  const svg = await satori(tree(m), { width: 1200, height: 630, fonts: loadFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 }, font: { loadSystemFonts: false } }).render().asPng();
}
