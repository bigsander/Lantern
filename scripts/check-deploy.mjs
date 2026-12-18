// Checks a deployed Lantern site the way visitors and link-preview crawlers hit it:
//   npm run check:deploy -- https://your-project.vercel.app [market number]
// Pages and deep links must serve the app; /m/<n>, and /markets/<slug> for crawlers, the share tags;
// /api/card the PNG card; unknown asset and API paths a 404. Also works against `npm run preview`
// (http://localhost:4173), which doesn't send the security headers from vercel.json.
import fs from 'node:fs';

const base = (process.argv[2] || '').replace(/\/$/, '');
if (!/^https?:\/\/[^/]+$/.test(base)) {
  console.error('Usage: npm run check:deploy -- https://your-project.vercel.app [market number]');
  process.exit(2);
}
const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base);
const readJson = (rel) => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
const meta = readJson('../src/meta.json');
// Market #0 unless one is named. A new mainnet deployment has no markets yet: then the checks that
// need one are skipped with a warning instead of failing.
const named = process.argv[3] != null;
const market = Number(process.argv[3] ?? 0);

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const CRAWLER = 'Twitterbot/1.0';
const SEARCH = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

let failed = 0;
let warned = 0;
const ok = (msg) => console.log(`  ✓ ${msg}`);
const bad = (msg) => (failed++, console.log(`  ✗ ${msg}`));
const warn = (msg) => (warned++, console.log(`  ! ${msg}`));

async function get(pathOrUrl, ua = BROWSER) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : base + pathOrUrl;
  const res = await fetch(url, { headers: { 'user-agent': ua }, redirect: 'manual' });
  const type = res.headers.get('content-type') ?? '';
  const body = type.startsWith('image/') ? Buffer.from(await res.arrayBuffer()) : await res.text();
  return { res, status: res.status, type, body };
}
const isApp = (r) => r.status === 200 && r.type.includes('text/html') && r.body.includes('<div id="root">');
const tag = (html, re) => re.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? '';

console.log(`Checking ${base} with market #${market}\n\nPages`);
for (const route of Object.keys(meta.routes).filter((r) => r !== '404')) {
  const r = await get(route);
  if (isApp(r)) ok(`${route} → app`);
  else bad(`${route} → ${r.status} ${r.type}, expected the app`);
}
for (const path of [`/markets/check-deploy-${market}`, '/no/such/page']) {
  const r = await get(path);
  if (isApp(r)) ok(`${path} → app (deep link)`);
  else bad(`${path} → ${r.status} ${r.type}, expected the app (the SPA fallback in vercel.json)`);
}
const home = await get('/');
const homeImage = tag(home.body, /<meta property="og:image" content="([^"]+)"/);
if (homeImage.startsWith('http')) ok(`home page og:image is absolute: ${homeImage}`);
else warn(`home page og:image is "${homeImage}" (relative, so X shows the home page without an image). Set SITE_URL and redeploy.`);

console.log('\nStatic files');
const script = tag(home.body, /<script type="module"[^>]*src="([^"]+)"/);
for (const [path, want] of [[script, 'javascript'], ['/og-image.png', 'image/png'], ['/favicon.svg', 'image/svg+xml'], ['/favicon.ico', 'icon'], ['/robots.txt', 'text/plain']]) {
  if (!path) { bad('index.html has no module script'); continue; }
  const r = await get(path);
  if (r.status === 200 && r.type.includes(want)) ok(`${path} → ${r.type}`);
  else bad(`${path} → ${r.status} ${r.type}, expected ${want}`);
}
const missingAsset = await get('/assets/does-not-exist.js');
if (missingAsset.status === 404) ok('/assets/does-not-exist.js → 404');
else if (local) warn(`/assets/does-not-exist.js → ${missingAsset.status} (vite preview serves the app for unknown files; Vercel returns 404)`);
else bad(`/assets/does-not-exist.js → ${missingAsset.status} ${missingAsset.type}, expected 404`);

console.log('\nShare links');
const share = await get(`/m/${market}`);
const card = tag(share.body, /<meta property="og:image" content="([^"]+)"/);
const canonical = tag(share.body, /<link rel="canonical" href="([^"]+)"/);
const noMarket = share.status === 404 && !named;
if (noMarket) warn(`/m/${market} → 404: no market #${market} on this network yet. Share-page and card checks for it are skipped; rerun with a market number once one exists.`);
else if (share.status === 200 && card.startsWith('http') && card.includes(`/api/card?id=${market}`) && /name="twitter:card" content="summary_large_image"/.test(share.body))
  ok(`/m/${market} → share page, card ${card}`);
else bad(`/m/${market} → ${share.status} ${share.type}, og:image "${card}"${share.status === 302 ? ' (302: the server couldn’t read the market from Solana; check LANTERN_RPC)' : ''}`);
const slugPath = canonical ? new URL(canonical).pathname : `/markets/market-${market}`;
if (!noMarket) {
  const crawler = await get(slugPath, CRAWLER);
  if (crawler.status === 200 && crawler.body.includes(`/api/card?id=${market}`)) ok(`${slugPath} as Twitterbot → share page`);
  else bad(`${slugPath} as Twitterbot → ${crawler.status}, no share tags (the crawler rewrite in vercel.json)`);
}
if (!noMarket) {
  // Search engines get the market as a page to index: content, canonical, no redirect.
  const g = await get(slugPath, SEARCH);
  const indexable = g.status === 200 && /<h1>/.test(g.body) && !/http-equiv="refresh"/.test(g.body) && tag(g.body, /<link rel="canonical" href="([^"]+)"/).endsWith(slugPath);
  if (indexable) ok(`${slugPath} as Googlebot → indexable market page`);
  else bad(`${slugPath} as Googlebot → ${g.status}, expected the crawler page (server/share.mjs crawlerPage, the crawler rewrite in vercel.json)`);
}
const person = await get(slugPath);
if (isApp(person)) ok(`${slugPath} in a browser → app`);
else bad(`${slugPath} in a browser → ${person.status} ${person.type}, expected the app`);
const unknown = await get('/m/99999999');
if (unknown.status === 404 && unknown.type.includes('text/html')) ok('/m/99999999 → 404 share page');
else bad(`/m/99999999 → ${unknown.status} ${unknown.type}, expected 404`);

console.log('\nSitemap');
const sitemap = await get('/sitemap.xml');
const locs = [...String(sitemap.body).matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => x[1]);
if (sitemap.status === 200 && sitemap.type.includes('xml') && locs.length >= 5) ok(`/sitemap.xml → ${locs.length} URLs, ${locs.filter((u) => u.includes('/markets/')).length} of them markets`);
else bad(`/sitemap.xml → ${sitemap.status} ${sitemap.type}, ${locs.length} URLs (server/routes.mjs handleSitemap)`);
if (!noMarket && sitemap.status === 200) {
  if (locs.some((u) => u.endsWith(slugPath))) ok(`/sitemap.xml lists ${slugPath}`);
  else bad(`/sitemap.xml doesn't list ${slugPath}`);
}

console.log('\nShare card');
if (!noMarket) {
  const img = await get(card || `/api/card?id=${market}`);
  const png = Buffer.isBuffer(img.body) && img.body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const [w, h] = png ? [img.body.readUInt32BE(16), img.body.readUInt32BE(20)] : [0, 0];
  if (img.status === 200 && png && w === 1200 && h === 630) ok(`card → PNG ${w}×${h}, ${Math.round(img.body.length / 1024)} KB, cache-control: ${img.res.headers.get('cache-control')}`);
  else bad(`card → ${img.status} ${img.type}${png ? ` ${w}×${h}` : `: ${String(img.body).slice(0, 160)}`}`);
}
for (const [path, status] of [['/api/card?id=99999999', 404], ['/api/card', 400], ['/api/no-such-route', 404]]) {
  const r = await get(path);
  if (r.status === status) ok(`${path} → ${status}`);
  else bad(`${path} → ${r.status}, expected ${status}`);
}

console.log('\nHeaders');
for (const [name, want] of [['x-frame-options', 'DENY'], ['x-content-type-options', 'nosniff']]) {
  const got = home.res.headers.get(name);
  if (got === want) ok(`${name}: ${got}`);
  else warn(`${name} is ${got ?? 'missing'}, expected ${want} (vercel.json sets it; npm run preview doesn't)`);
}

console.log(failed ? `\n${failed} check(s) failed${warned ? `, ${warned} warning(s)` : ''}.` : `\nAll checks passed${warned ? `, ${warned} warning(s)` : ''}.`);
process.exit(failed ? 1 : 0);
