const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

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

async function replyTelegram(params: {
  token: string;
  chatId: number;
  threadId?: number;
  text: string;
  buttons?: Array<{ text: string; url: string }>;
}) {
  const payload: Record<string, any> = {
    chat_id: params.chatId,
    text: params.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (params.threadId) {
    payload.message_thread_id = params.threadId;
  }
  if (params.buttons?.length) {
    payload.reply_markup = { inline_keyboard: [params.buttons] };
  }

  await fetch(`https://api.telegram.org/bot${params.token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const receivedSecret = req.headers["x-telegram-bot-api-secret-token"];
  if (expectedSecret && receivedSecret !== expectedSecret) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(500).json({ error: "Missing TELEGRAM_BOT_TOKEN" });

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  const msg = body?.message;
  if (!msg?.text || !msg?.chat?.id) {
    return res.status(200).json({ ok: true });
  }

  const chatId: number = msg.chat.id;
  const threadId: number | undefined = msg.message_thread_id;
  const command = String(msg.text).trim().split(/\s+/)[0].split("@")[0].toLowerCase();

  const rpcUrl = process.env.SOLANA_RPC_URL || process.env.VITE_SOLANA_RPC_URL || "";
  const presaleVault = process.env.PRESALE_VAULT_ADDRESS || "";
  const hardCap = Number(process.env.PRESALE_HARD_CAP_USDC || "25000");

  try {
    if (command === "/ping") {
      await replyTelegram({
        token,
        chatId,
        threadId,
        text:
          `✅ <b>Bot is online</b>\n` +
          `• <code>TELEGRAM_CHAT_ID</code>: <code>${chatId}</code>\n` +
          `• <code>TOPIC_ID</code>: <code>${threadId ?? "none (General)"}</code>`,
      });
    } else if (command === "/presale") {
      if (!presaleVault) {
        await replyTelegram({
          token,
          chatId,
          threadId,
          text:
            `🔥 <b>$LANTERN Presale</b>\n\n` +
            `Presale launching soon — 100% transparent & verifiable on Solana Mainnet.\n` +
            `Trade live markets and climb the leaderboard for Early LP access.`,
          buttons: [{ text: "Open Lantern", url: "https://lanternmarkets.fun" }],
        });
      } else {
        const raised = await getUsdcBalance(rpcUrl, presaleVault);
        const pct = hardCap > 0 ? Math.min(100, (raised / hardCap) * 100) : 0;
        const remaining = Math.max(0, hardCap - raised);

        await replyTelegram({
          token,
          chatId,
          threadId,
          text:
            `🔥 <b>$LANTERN PRESALE STATUS</b>\n\n` +
            `📊 <code>[${progressBar(pct)}] ${pct.toFixed(1)}%</code>\n` +
            `💰 <b>Raised:</b> ${fmtUsdc(raised)} / ${fmtUsdc(hardCap)} USDC\n` +
            `⚡ <b>Remaining:</b> ${fmtUsdc(remaining)} USDC\n` +
            `🔒 <b>Vault:</b> <code>${presaleVault}</code>`,
          buttons: [
            { text: "Join Presale", url: "https://lanternmarkets.fun" },
            { text: "Verify on Solscan", url: `https://solscan.io/account/${presaleVault}` },
          ],
        });
      }
    } else if (command === "/markets") {
      await replyTelegram({
        token,
        chatId,
        threadId,
        text:
          `📊 <b>Lantern Live Markets (Solana Mainnet)</b>\n\n` +
          `• 100% USDC non-custodial prediction vaults\n` +
          `• Back vaults on a bonding curve or trade YES / NO\n` +
          `• LPs earn 1.2% trading fees directly inside the vault`,
        buttons: [
          { text: "Browse Markets", url: "https://lanternmarkets.fun/markets" },
          { text: "Open Vaults", url: "https://lanternmarkets.fun/vaults" },
        ],
      });
    } else if (command === "/stats") {
      const raisedLine = presaleVault
        ? `• <b>Presale Raised:</b> ${fmtUsdc(await getUsdcBalance(rpcUrl, presaleVault))} / ${fmtUsdc(hardCap)} USDC\n`
        : `• <b>Presale:</b> Launching soon\n`;

      await replyTelegram({
        token,
        chatId,
        threadId,
        text:
          `📈 <b>Lantern On-Chain Overview</b>\n\n` +
          raisedLine +
          `• <b>Settlement Currency:</b> 100% USDC (Solana)\n` +
          `• <b>Fee Split:</b> 1.2% LP Vaults / 0.3% Protocol\n\n` +
          `View full real-time TVL, LP fees & trader rankings on Lantern:`,
        buttons: [
          { text: "Live Vaults", url: "https://lanternmarkets.fun/vaults" },
          { text: "Leaderboard", url: "https://lanternmarkets.fun/leaderboard" },
        ],
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error("Telegram bot error:", err);
    return res.status(200).json({ ok: false, error: err?.message });
  }
}
