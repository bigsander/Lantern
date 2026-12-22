import { sendTelegramAlert, formatAlert } from './_telegram.mjs';

function randomBase58(len = 44) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expected = process.env.ADMIN_SECRET;
  const auth = req.headers.authorization || '';
  const provided = auth.replace(/^Bearer\s+/i, '');

  if (!expected || provided !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { type, ...payload } = body;

    if (!payload.wallet) payload.wallet = randomBase58(44);

    const html = formatAlert(type, payload);
    const result = await sendTelegramAlert(html);
    return res.status(200).json({ ok: true, type, telegram: result });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
}