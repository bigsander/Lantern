// After `vite build`: writes one HTML file per static route with its own title,
// description and share tags (link previews on X/Discord don't run JavaScript). Share images and
// canonical URLs must be absolute, which X and Discord require: they use SITE_URL (e.g. https://lantern.xyz),
// else on Vercel the project's production domain (VERCEL_PROJECT_PRODUCTION_URL, set by Vercel at build time).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'src', 'meta.json'), 'utf8'));
const vercelDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = (process.env.SITE_URL || process.env.VITE_SITE_URL || (vercelDomain ? `https://${vercelDomain}` : '')).replace(/\/$/, '');
const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const setTag = (html, re, value) => {
  if (!re.test(html)) throw new Error(`tag not found: ${re}`);
  return html.replace(re, (m) => m.replace(/content="[^"]*"/, `content="${esc(value)}"`));
};

function render(route, { title, description }, { noindex = false } = {}) {
  let html = template.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = setTag(html, /<meta name="description"[^>]*>/, description);
  html = setTag(html, /<meta property="og:title"[^>]*>/, title);
  html = setTag(html, /<meta property="og:description"[^>]*>/, description);
  html = setTag(html, /<meta name="twitter:title"[^>]*>/, title);
  html = setTag(html, /<meta name="twitter:description"[^>]*>/, description);
  if (site) {
    html = setTag(html, /<meta property="og:image"[^>]*>/, `${site}/og.png`);
    html = setTag(html, /<meta name="twitter:image"[^>]*>/, `${site}/og.png`);
    // The root index.html is also the fallback for dynamic routes (market pages), so it must not
    // claim a canonical URL; the app sets canonical/og:url for those pages at runtime.
    if (route && route !== '/') {
      const url = `${site}${route}`;
      html = html.replace('</head>', `    <meta property="og:url" content="${url}" />\n    <link rel="canonical" href="${url}" />\n  </head>`);
    }
  }
  if (noindex) html = html.replace('</head>', '    <meta name="robots" content="noindex" />\n  </head>');
  return html;
}

const written = [];
for (const [route, m] of Object.entries(meta.routes)) {
  if (route === '404') continue;
  const html = render(route, m);
  // Both /markets/index.html and /markets.html, so every common static host (and vite preview)
  // serves the right head for /markets.
  const files = route === '/' ? [path.join(dist, 'index.html')] : [path.join(dist, route.slice(1), 'index.html'), path.join(dist, `${route.slice(1)}.html`)];
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    written.push(path.relative(dist, file));
  }
}
// No 404.html on purpose: several static hosts serve it (with a 404 status) for every unknown
// path, which would include valid market pages. Unknown paths fall back to index.html and the
// app renders its own 404 with noindex.

if (site) {
  const urls = Object.keys(meta.routes).filter((r) => r !== '404' && r !== '/portfolio');
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${site}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  fs.appendFileSync(path.join(dist, 'robots.txt'), `Sitemap: ${site}/sitemap.xml\n`);
  written.push('sitemap.xml');
} else {
  console.warn('\n[prerender-meta] SITE_URL is not set (fine for local builds; Vercel builds use the production domain): share images use a relative URL, which X and Discord ignore.\n');
}
console.log(`[prerender-meta] wrote ${written.join(', ')}`);
