// Vercel Function: GET /api/card?id=<market number> → PNG share card. Logic in server/routes.mjs.
import { handleCard } from '../server/routes.mjs';

export const GET = (request) => handleCard(request);
