export function shortWallet(addr) {
  if (!addr || addr.length < 10) return addr || 'Unknown';
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
}

export function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendTelegramAlert(htmlText) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { ok: false, skipped: 'Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID' };
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram API error: ${data.description || res.status}`);
  }
  return { ok: true, messageId: data.result?.message_id };
}

export function formatAlert(type, payload = {}) {
  const wallet = shortWallet(payload.wallet);

  if (type === 'presale') {
    const sol = Number(payload.amountSol || 0);
    const tokens = Number(payload.tokens || sol * 100000).toLocaleString('en-US');
    return [
      `🟢 <b>New $LANTERN Presale Buy!</b>`,
      ``,
      `💰 <b>Amount:</b> ${sol} SOL`,
      `🪙 <b>Allocation:</b> ${tokens} $LANTERN`,
      `👛 <b>Buyer:</b> <code>${escHtml(wallet)}</code>`,
      ``,
      `<a href="https://lanternmarkets.fun/presale">Join Presale →</a>`,
    ].join('\n');
  }

  if (type === 'funding') {
    const amount = Number(payload.amount || 0).toLocaleString('en-US');
    const asset = escHtml(payload.asset || 'USDC');
    const title = escHtml(payload.marketTitle || 'Prediction Market');
    const pct = payload.progressPct != null ? `\n📊 <b>Progress:</b> ${payload.progressPct}% funded` : '';
    return [
      `🔥 <b>New Vault Deposit!</b>`,
      ``,
      `📌 <b>Market:</b> ${title}`,
      `💵 <b>Deposit:</b> +${amount} ${asset}${pct}`,
      `👛 <b>Wallet:</b> <code>${escHtml(wallet)}</code>`,
      ``,
      `<a href="https://lanternmarkets.fun/markets">Explore Markets →</a>`,
    ].join('\n');
  }

  if (type === 'propose') {
    const title = escHtml(payload.marketTitle || 'New Market Proposal');
    const category = escHtml(payload.category || 'Crypto');
    const target = Number(payload.target || 1000).toLocaleString('en-US');
    return [
      `💡 <b>New Market Proposed!</b>`,
      ``,
      `❓ <b>Question:</b> ${title}`,
      `🏷 <b>Category:</b> ${category}`,
      `🎯 <b>Funding Target:</b> ${target} USDC`,
      `👛 <b>Proposer:</b> <code>${escHtml(wallet)}</code>`,
      ``,
      `<a href="https://lanternmarkets.fun/markets">Fund Market →</a>`,
    ].join('\n');
  }

  throw new Error(`Unknown alert type: ${type}`);
}