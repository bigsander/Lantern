// Vercel Function: GET /sitemap.xml (rewritten here by vercel.json) → the site's pages and every
// on-chain market. Logic in server/routes.mjs.
import { handleSitemap } from '../server/routes.mjs';

export const GET = (request) => handleSitemap(request);
