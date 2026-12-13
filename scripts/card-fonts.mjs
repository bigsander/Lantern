// Makes TTF copies of the site's fonts for the share-card renderer (server/card.mjs): satori reads
// TTF, OTF and WOFF but not WOFF2. Same files as public/fonts (OFL licences copied alongside).
// Run again only if those fonts change:   node scripts/card-fonts.mjs
import fs from 'node:fs';
import wawoff2 from 'wawoff2';

const from = new URL('../public/fonts/', import.meta.url);
const to = new URL('../server/fonts/', import.meta.url);
const FONTS = [
  'space-grotesk-latin-700-normal',
  'manrope-latin-600-normal',
  'manrope-latin-700-normal',
  'jetbrains-mono-latin-500-normal',
];

fs.mkdirSync(to, { recursive: true });
for (const name of FONTS) {
  const ttf = await wawoff2.decompress(fs.readFileSync(new URL(`${name}.woff2`, from)));
  fs.writeFileSync(new URL(`${name}.ttf`, to), ttf);
  console.log(`server/fonts/${name}.ttf  ${(ttf.length / 1024).toFixed(1)} KB`);
}
for (const licence of fs.readdirSync(from).filter((f) => f.startsWith('OFL-'))) fs.copyFileSync(new URL(licence, from), new URL(licence, to));
