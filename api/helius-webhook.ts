const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function shortAddr(addr: string): string {
  if (!addr || addr.length < 10) return addr || "Unknown";
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
}

function progressBar(percent: number): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round(clamped / 10);
  return "█".repeat(filled) + "░".repeat(10 - filled);
}

function fmtUsdc(val: number): string {
  return val.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

async function getUsdcBalance(rpcUrl: string, owner: string): Promise<number> {
  if (!rpcUrl || !owner) return 0;
  const resp = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [owner, { mint: USDC_MINT }, { encoding: "jsonParsed" }],
    }),
  });
  const data = await resp.json();
  const accounts = data?.result?.value || [];
  let total = 0;
  for (const acc of accounts) {
    total += Number(acc?.account?.data?.parsed?.info?.tokenAmount?.uiAmount || 0);
  }
  return total;
}

async function sendTelegramAlert(params: {
  token: string;
  chatId: string;
  threadId?: string;
  text: string;
  bannerUrl?: string;
  buttons: Array<{ text: string; url: string }>;
}) {
  const { token, chatId, threadId, text, bannerUrl, buttons } = params;
  const payload: Record<string, any> = {
    chat_id: chatId,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [buttons] },
  };
  if (threadId && !Number.isNaN(Number(threadId))) {
    payload.message_thread_id = Number(threadId);
  }

  const endpoint = bannerUrl ? "sendPhoto" : "sendMessage";
  if (bannerUrl) {
    payload.photo = bannerUrl;
    payload.caption = text;
  } else {
    payload.text = text;
    payload.disable_web_page_preview = true;
  }

  await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const secret = process.env.HELIUS_WEBHOOK_SECRET;
  const authHeader = String(req.headers["authorization"] || "");
  if (secret && authHeader !== secret && authHeader !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    return res.status(500).json({ error: "Missing Telegram env vars" });
  }

  const rpcUrl = process.env.SOLANA_RPC_URL || process.env.VITE_SOLANA_RPC_URL || "";
  const presaleVault = process.env.PRESALE_VAULT_ADDRESS || "";
  const lanternProgram = process.env.LANTERN_PROGRAM_ID || "";
  const hardCap = Number(process.env.PRESALE_HARD_CAP_USDC || "25000");
  const tokenPrice = Number(process.env.PRESALE_PRICE_USDC || "0");
  const minPresale = Number(process.env.MIN_PRESALE_USDC || "10");
  const minMarketAlert = Number(process.env.MIN_ALERT_USDC || "10");

  const rawBody = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  const events = Array.isArray(rawBody) ? rawBody : [rawBody];

  try {
    for (const ev of events) {
      if (!ev || ev.transactionError) continue;

      const sig: string = ev.signature || "";
      const transfers: any[] = Array.isArray(ev.tokenTransfers) ? ev.tokenTransfers : [];
      const instructions: any[] = Array.isArray(ev.instructions) ? ev.instructions : [];
      const solscanUrl = `https://solscan.io/tx/${sig}`;

      // 1) PRESALE BUY ALERT (USDC nakazilo na presale naslov)
      if (presaleVault) {
        const presaleDeposits = transfers.filter(
          (t) => t.mint === USDC_MINT && t.toUserAccount === presaleVault
        );
        const spentUsdc = presaleDeposits.reduce(
          (sum, t) => sum + Number(t.tokenAmount || 0),
          0
        );

        if (spentUsdc >= minPresale) {
          const buyer = presaleDeposits[0]?.fromUserAccount || ev.feePayer || "";
          const totalRaised = await getUsdcBalance(rpcUrl, presaleVault);
          const pct = hardCap > 0 ? Math.min(100, (totalRaised / hardCap) * 100) : 0;
          const remaining = Math.max(0, hardCap - totalRaised);
          const gotLine =
            tokenPrice > 0
              ? `🪙 <b>Got:</b> ${fmtUsdc(spentUsdc / tokenPrice)} $LANTERN\n`
              : "";

          const text =
            `🔥 <b>NEW PRESALE BUY — $LANTERN</b>\n\n` +
            `💰 <b>Spent:</b> ${fmtUsdc(spentUsdc)} USDC\n` +
            gotLine +
            `👛 <b>Buyer:</b> <code>${shortAddr(buyer)}</code>\n\n` +
            `📊 <b>Progress:</b> <code>[${progressBar(pct)}] ${pct.toFixed(1)}%</code>\n` +
            `📈 <b>Total Raised:</b> ${fmtUsdc(totalRaised)} / ${fmtUsdc(hardCap)} USDC\n` +
            `⚡ <b>Remaining:</b> ${fmtUsdc(remaining)} USDC`;

          await sendTelegramAlert({
            token: botToken,
            chatId,
            threadId: process.env.TG_TOPIC_PRESALE,
            text,
            bannerUrl: process.env.TG_PRESALE_BANNER_URL,
            buttons: [
              { text: "Buy $LANTERN", url: "https://lanternmarkets.fun" },
              { text: "Solscan TX", url: solscanUrl },
            ],
          });
          continue;
        }
      }

      // 2) LANTERN MARKET / VAULT ON-CHAIN ACTIVITY
      const isLanternTx =
        lanternProgram &&
        (instructions.some((ix) => ix.programId === lanternProgram) ||
          (Array.isArray(ev.accountData) &&
            ev.accountData.some((a: any) => a.account === lanternProgram)));

      if (isLanternTx) {
        const usdcTransfers = transfers.filter((t) => t.mint === USDC_MINT);
        const totalUsdc = usdcTransfers.reduce(
          (sum, t) => sum + Number(t.tokenAmount || 0),
          0
        );
        const actor = ev.feePayer || usdcTransfers[0]?.fromUserAccount || "";

        if (totalUsdc >= minMarketAlert) {
          const text =
            `⚡ <b>LANTERN VAULT / TRADE ACTIVITY</b>\n\n` +
            `💵 <b>Amount:</b> ${fmtUsdc(totalUsdc)} USDC\n` +
            `👛 <b>Wallet:</b> <code>${shortAddr(actor)}</code>\n` +
            `⛓ <b>Network:</b> Solana Mainnet`;

          await sendTelegramAlert({
            token: botToken,
            chatId,
            threadId: process.env.TG_TOPIC_MARKETS,
            text,
            bannerUrl: process.env.TG_MARKET_BANNER_URL,
            buttons: [
              { text: "Open Markets", url: "https://lanternmarkets.fun/markets" },
              { text: "Solscan TX", url: solscanUrl },
            ],
          });
        } else if (usdcTransfers.length === 0) {
          const text =
            `🆕 <b>NEW MARKET / PROTOCOL ACTION</b>\n\n` +
            `👛 <b>Wallet:</b> <code>${shortAddr(actor)}</code>\n` +
            `Check the latest live markets & vaults on Lantern.`;

          await sendTelegramAlert({
            token: botToken,
            chatId,
            threadId: process.env.TG_TOPIC_MARKETS,
            text,
            bannerUrl: process.env.TG_MARKET_BANNER_URL,
            buttons: [
              { text: "View Markets", url: "https://lanternmarkets.fun/markets" },
              { text: "Solscan TX", url: solscanUrl },
            ],
          });
        }
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error("Helius webhook error:", err);
    return res.status(200).json({ ok: false, error: err?.message });
  }
}
