// Generates every brand file in public/ from the vector paths in src/brand/logo.ts:
//   favicon.svg, favicon.ico (16/32/48), favicon-32x32.png, apple-touch-icon.png (180),
//   icon-192.png, icon-512.png, icon-maskable-512.png, logo-mark.svg, logo-full.svg, og-image.png (1200x630).
// Run after changing the logo: npm run brand:assets
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const root = new URL('../', import.meta.url);
const src = fs.readFileSync(new URL('src/brand/logo.ts', root), 'utf8');
const num = (name) => Number(new RegExp(`${name} = ([\\d.]+)`).exec(src)?.[1]);
const str = (name) => new RegExp(`${name} = '([^']+)'`).exec(src)?.[1];
const L = {
  amber: str('BRAND_AMBER'), charcoal: str('BRAND_CHARCOAL'),
  markW: num('MARK_WIDTH'), h: num('LOGO_HEIGHT'), w: num('LOGO_WIDTH'), stroke: num('WORDMARK_STROKE'),
  mark: str('MARK_PATH'), flame: str('FLAME_PATH'), word: str('WORDMARK_PATH'),
};
for (const [k, v] of Object.entries(L)) if (!v) throw new Error(`Couldn’t read ${k} from src/brand/logo.ts`);

const BG = '#0A0D13'; // --bg in src/styles/tokens.css
const WHITE = '#FFFFFF';
const out = (name) => new URL(`public/${name}`, root);
const svgDoc = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>\n`;
const markBody = (color, flame) => `<path fill="${color}" d="${L.mark}"/><path fill="${flame}" d="${L.flame}"/>`;
const wordBody = (color) => `<path fill="${color}" stroke="${color}" stroke-width="${L.stroke}" stroke-linejoin="miter" d="${L.word}"/>`;

// The app icon, as in the reference: a 1362-unit amber square with 300-unit round corners and the
// charcoal mark centred (368 units each side, 200 above and below).
const ICON = 1362, ICON_R = 300;
const iconMark = `<g transform="translate(${(ICON - L.markW) / 2} ${(ICON - L.h) / 2})">${markBody(L.charcoal, L.charcoal)}</g>`;
const iconSvg = (rounded) => svgDoc(ICON, ICON, `<rect width="${ICON}" height="${ICON}"${rounded ? ` rx="${ICON_R}"` : ''} fill="${L.amber}"/>${iconMark}`);
// Maskable: full-bleed amber with the mark scaled into the 80% safe circle (its farthest points,
// the base bar's corners, sit at 39% of the size from the centre).
function maskableSvg() {
  const far = Math.hypot(L.markW / 2, L.h / 2);
  const s = (0.39 * ICON) / far;
  return svgDoc(ICON, ICON, `<rect width="${ICON}" height="${ICON}" fill="${L.amber}"/><g transform="translate(${(ICON - L.markW * s) / 2} ${(ICON - L.h * s) / 2}) scale(${+s.toFixed(5)})">${markBody(L.charcoal, L.charcoal)}</g>`);
}

const png = (svg, size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();

// At 16 px the exact paths blur into a blob, so the 16 px icon is drawn on the pixel grid instead:
// ring, dome with a 2 px lit opening (the flame is too small to show), gap, base bar.
// '#' = charcoal pixel, '+' = half-covered edge pixel.
const ICON_16 = [
  '................',
  '................',
  '................',
  '......+##+......',
  '......#..#......',
  '......####......',
  '.....+####+.....',
  '.....######.....',
  '.....##..##.....',
  '.....##..##.....',
  '.....##..##.....',
  '.....##..##.....',
  '................',
  '....########....',
  '................',
  '................',
];
function icon16Svg() {
  const px = ICON_16.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : c === '+' ? `<rect x="${x}" y="${y}" width="1" height="1" fill-opacity="0.55"/>` : ''))).join('');
  return svgDoc(16, 16, `<rect width="16" height="16" rx="${(16 * ICON_R) / ICON}" fill="${L.amber}"/><g fill="${L.charcoal}" shape-rendering="crispEdges">${px}</g>`);
}
function ico(svg, sizes) {
  const imgs = sizes.map((s) => (s === 16 ? png(icon16Svg(), 16) : png(svg, s)));
  const head = Buffer.alloc(6 + 16 * imgs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4);
  let offset = head.length;
  imgs.forEach((img, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e); head.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(img.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([head, ...imgs]);
}

// Open Graph / X card: the dark-mode lockup centred on the site background.
function ogSvg() {
  const W = 1200, H = 630, logoH = 200, logoW = (logoH * L.w) / L.h, s = logoH / L.h;
  return svgDoc(W, H, `<rect width="${W}" height="${H}" fill="${BG}"/><g transform="translate(${+((W - logoW) / 2).toFixed(2)} ${(H - logoH) / 2}) scale(${+s.toFixed(5)})">${markBody(WHITE, L.amber)}${wordBody(WHITE)}</g>`);
}

const files = {
  'favicon.svg': iconSvg(true),
  'logo-mark.svg': svgDoc(L.markW, L.h, markBody(WHITE, L.amber)),
  'logo-full.svg': svgDoc(L.w, L.h, markBody(WHITE, L.amber) + wordBody(WHITE)),
  'favicon.ico': ico(iconSvg(true), [16, 32, 48]),
  'favicon-32x32.png': png(iconSvg(true), 32),
  'apple-touch-icon.png': png(iconSvg(false), 180), // iOS rounds the corners itself
  'icon-192.png': png(iconSvg(true), 192),
  'icon-512.png': png(iconSvg(true), 512),
  'icon-maskable-512.png': png(maskableSvg(), 512),
  'og-image.png': new Resvg(ogSvg()).render().asPng(),
};
for (const [name, data] of Object.entries(files)) {
  fs.writeFileSync(out(name), data);
  console.log(`public/${name}`.padEnd(30), `${data.length.toLocaleString('en-US')} bytes`);
}
