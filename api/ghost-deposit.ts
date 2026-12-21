import { addGhostDeposit, getAdminConfig, getGhostDeposits } from '../server/adminStore.mjs';

interface DepositBody {
  signature?: string;
  wallet?: string;
  ghostId?: string;
  amount?: number;
  asset?: 'SOL' | 'USDC';
  side?: 'yes' | 'no' | 'fund';
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

async function verifyTxOnChain(signature: string): Promise<boolean> {
  const rpc =
    process.env.HELIUS_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    process.env.VITE_MAINNET_RPC_URL;
  if (!rpc) return true;

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }],
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { result?: { meta?: { err: unknown } } | null };
      if (data.result && data.result.meta && data.result.meta.err === null) return true;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

async function notifyTelegram(text: string): Promise<void> {
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID ?? '').trim();
  if (!token || !chatId) return;

  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  }).catch(() => {});
}

export async function GET(request: Request): Promise<Response> {
  const all = await getGhostDeposits(500);
  const url = new URL(request.url);
  const wallet = url.searchParams.get('wallet');

  const totalsByMarket: Record<string, number> = {};
  for (const d of all) {
    totalsByMarket[d.ghostId] = (totalsByMarket[d.ghostId] ?? 0) + d.amount;
  }

  const userDeposits = wallet ? all.filter((d) => d.wallet === wallet) : [];
  return json(200, { totalsByMarket, userDeposits });
}

export async function POST(request: Request): Promise<Response> {
  let body: DepositBody;
  try {
    body = (await request.json()) as DepositBody;
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }

  const { signature, wallet, ghostId, amount, asset, side } = body;
  if (!signature || !wallet || !ghostId || !amount || amount <= 0 || (asset !== 'SOL' && asset !== 'USDC')) {
    return json(400, { error: 'Invalid deposit payload' });
  }

  const confirmed = await verifyTxOnChain(signature);
  if (!confirmed) return json(400, { error: 'Transaction not confirmed on-chain' });

  const inserted = await addGhostDeposit({
    signature,
    wallet,
    ghostId,
    amount: Number(amount),
    asset,
    side: side ?? 'fund',
    timestamp: Date.now(),
  });

  if (inserted) {
    const cfg = await getAdminConfig();
    const market = cfg.ghostMarkets.find((m) => m.id === ghostId);
    const shortWallet = `${wallet.slice(0, 4)}...${wallet.slice(-4)}`;
    const kind = side === 'yes' ? 'Buy YES' : side === 'no' ? 'Buy NO' : 'Vault Deposit';
    await notifyTelegram(
      `🔥 <b>New ${kind}</b>\n\n` +
        `Market: <b>${market?.title ?? ghostId}</b>\n` +
        `Amount: <b>${amount} ${asset}</b>\n` +
        `Wallet: <code>${shortWallet}</code>\n` +
        `<a href="https://solscan.io/tx/${signature}">View on Solscan</a>`
    );
  }

  return json(200, { ok: true, inserted });
}