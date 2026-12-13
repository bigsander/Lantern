// Vercel Function: GET /m/<market number or slug> (rewritten here by vercel.json) → share page with the
// market's link-preview tags. Logic in server/routes.mjs.
import { handleShare } from '../../server/routes.mjs';

export const GET = (request) => {
  const url = new URL(request.url);
  // Vercel passes the [id] segment as ?id=; the path's last segment (/m/8, /markets/<slug>) is the fallback.
  const id = url.searchParams.get('id') || decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  return handleShare(request, id);
};
