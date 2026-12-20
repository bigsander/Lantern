/**
 * The questions on the home page. Every figure comes from src/config.ts / src/config/presale.ts (which
 * match the program's on-chain Config) or src/content/transparency.ts, so the answers follow the rules.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  CHALLENGE_BOND, IS_DEVNET, LP_FEE_SHARE, MAX_FUNDING_TARGET, MIN_FUNDING_TARGET, PROPOSAL_BOND, PROTOCOL_FEE, TRADE_FEE,
} from '../config';
import {
  HARD_CAP_SOL, MAX_CONTRIBUTION_SOL, MIN_CONTRIBUTION_SOL, PRESALE_END_ISO, PRESALE_MULTISIG_LABEL, SOFT_CAP_SOL, TOKEN_LAUNCH_DATE,
  TOKENS_PER_SOL,
} from '../config/presale';
import { EARLY_LP_MIN_BALANCE, LANTERN_SYMBOL, LANTERN_TIERS, rebateShare } from '../config/lanternToken';
import { fmtDate, fmtPct } from '../lib/format';
import { reopeningText, type PresaleStatus } from '../lib/presale';
import { AUDIT, GITHUB_URL } from './transparency';
import { devUpdateView } from './roadmap';

const n = (v: number) => v.toLocaleString('en-US');
const LP = fmtPct(TRADE_FEE * LP_FEE_SHARE, 1);
const START = IS_DEVNET ? '/how-it-works#devnet' : '/how-it-works#get-started';

export interface FaqItem { q: string; a: ReactNode }

/** While the presale is paused on the website: why, and what the pause does and doesn't do. */
const PAUSED: FaqItem[] = [
  {
    q: 'Why is the presale paused?',
    a: <>To put the product, transparency and the community first before the next phase of the presale. {reopeningText()}. The terms, the token information and the rules haven’t changed. <Link to="/roadmap">See the roadmap</Link></>,
  },
  {
    q: 'Is the presale paused on-chain?',
    a: <>No: the pause is on this website, which has no way to contribute until the presale reopens. The presale has no smart contract that could be paused: its Squads vault is an ordinary Solana account, so SOL sent to it directly still arrives. Anything sent during the pause isn’t a contribution: the snapshot lists it for a refund to the wallet that sent it. Please wait for the reopening.</>,
  },
];

/** The development update, while it's still ahead: a product update, separate from the presale. */
function devUpdateFaq(presale: PresaleStatus | null): FaqItem[] {
  const v = devUpdateView();
  if (!v?.upcoming) return [];
  return [{
    q: `What happens on ${v.date.replace(/ \d{4}$/, '')}?`,
    a: <>Our next development update: progress on the product, what has improved, and the next steps for the ecosystem. It’s a product update, not a presale date{presale === 'live' ? ': the presale is live now and the update doesn’t change it' : ''}. <Link to="/roadmap">See the roadmap</Link></>,
  }];
}

/** The questions for the current presale status (the emergency pause adds two) and the next update. */
export const faqFor = (presale: PresaleStatus | null): FaqItem[] => {
  const base = [...FAQ];
  const different = base.findIndex((f) => f.q === 'What makes Lantern different?');
  base.splice(different + 1, 0, ...devUpdateFaq(presale));
  if (presale !== 'paused') return base;
  const at = base.findIndex((f) => f.q === 'How does the presale work?');
  return [...base.slice(0, at), ...PAUSED, ...base.slice(at)];
};

export const FAQ: FaqItem[] = [
  {
    q: 'What is Lantern Markets?',
    a: <>Community-powered Yes/No prediction markets on Solana. Anyone can propose a question, the community funds the market’s USDC vault, and once it’s funded anyone can trade Yes or No. Everything is in USDC and every transaction is on Solana.</>,
  },
  {
    q: 'How do prediction markets work?',
    a: <>You buy Yes or No on a question with a clear answer, and the price moves with what traders expect: Yes at 40¢ means the market puts the chance at 40%. When the answer is known, each winning share pays 1 USDC and the other side pays nothing. Prices can move against you, and you can lose what you put in.</>,
  },
  {
    q: 'What makes Lantern different?',
    a: <>Each market’s liquidity comes from the community instead of a platform market maker: backers fund its vault and keep {fmtPct(LP_FEE_SHARE)} of its trading fees. Questions come from anyone, prices are in USDC, every share is backed by 1 USDC in the vault, and every proposed outcome can be challenged before it pays.</>,
  },
  {
    q: 'What’s the difference between trading and providing liquidity?',
    a: <>Traders buy Yes or No shares and are paid 1 USDC per share if they’re right. Liquidity providers (backers) fund a market’s vault: they earn {LP} of every trade in that market, and they take the other side of every trade, so their stake can be worth less than they put in if traders are right more often than the fees cover.</>,
  },
  {
    q: 'Why does Lantern use USDC?',
    a: <>So prices and payouts are in a stable unit: a winning share pays exactly 1 USDC, and your result depends on the question, not on the price of SOL or of {LANTERN_SYMBOL}. {LANTERN_SYMBOL} isn’t used to trade or fund markets.</>,
  },
  {
    q: 'How are markets funded?',
    a: <>A proposer posts the question with a {PROPOSAL_BOND} USDC bond and a vault target between {n(MIN_FUNDING_TARGET)} and {n(MAX_FUNDING_TARGET)} USDC. Backers fill the vault before the funding deadline. If it isn’t filled in time, every backer withdraws exactly what they paid and the proposer gets the bond back.</>,
  },
  {
    q: 'How does the bonding curve work?',
    a: <>Vault shares are priced on a curve that starts at 1 USDC per share and reaches 2 USDC at the target, so earlier backers get more shares for the same USDC. Each market page shows its curve and where the vault is on it.</>,
  },
  {
    q: 'How are market outcomes resolved?',
    a: <>After the market closes, its resolver proposes the outcome using the source and rules fixed when the market was proposed. The proposal only pays out once the challenge window has passed without a challenge.</>,
  },
  {
    q: 'How does the dispute mechanism work?',
    a: <>Anyone can challenge a proposed outcome within 48 hours by posting a {CHALLENGE_BOND} USDC bond. A challenged market goes to the arbitrator, who picks the outcome but can’t move any funds; if the arbitrator doesn’t rule in time, anyone can settle the market as Invalid. <Link to="/how-it-works#resolve">More on resolution</Link></>,
  },
  {
    q: `What is ${LANTERN_SYMBOL}?`,
    a: <>Lantern’s token. It launches on {TOKEN_LAUNCH_DATE}, after the presale. It isn’t needed to use Lantern: markets run entirely in USDC.</>,
  },
  {
    q: `What is ${LANTERN_SYMBOL} for?`,
    a: <>At launch: a weekly USDC rebate of up to {fmtPct(rebateShare(LANTERN_TIERS[LANTERN_TIERS.length - 1]))} of the protocol’s fee ({fmtPct(PROTOCOL_FEE, 1)} of each trade) on your own trades, by holding tier, and an Early LP badge for wallets holding {n(EARLY_LP_MIN_BALANCE)}+. Planned, not built yet: lower trading fees through staking and an LP boost.</>,
  },
  {
    q: 'How does the presale work?',
    a: <>While it’s live, you send SOL from your own wallet ({MIN_CONTRIBUTION_SOL}–{MAX_CONTRIBUTION_SOL} SOL per wallet) to the presale’s {PRESALE_MULTISIG_LABEL} vault, at {n(TOKENS_PER_SOL)} {LANTERN_SYMBOL} per SOL. After it closes, a snapshot of the vault’s on-chain history decides who gets what. <Link to="/presale">Presale details</Link></>,
  },
  {
    q: `What happens when ${SOFT_CAP_SOL} SOL is reached?`,
    a: <>{SOFT_CAP_SOL} SOL is the soft cap and the initial target: with at least that much eligible at the close, the token launches as planned. The presale keeps accepting contributions after it, toward the {n(HARD_CAP_SOL)} SOL hard cap, until it closes or the hard cap is full.</>,
  },
  {
    q: `What is the extended ${n(HARD_CAP_SOL)} SOL target?`,
    a: <>The hard cap: the most the presale can raise. It’s fixed and never raised while the presale runs. SOL past it, or past a wallet’s {MAX_CONTRIBUTION_SOL} SOL maximum, is refunded to the wallet that sent it.</>,
  },
  {
    q: 'When can presale tokens be claimed?',
    a: <>There’s nothing to claim. {LANTERN_SYMBOL} is sent directly to the wallet that sent the SOL at the token launch on {TOKEN_LAUNCH_DATE}, after the presale closes ({fmtDate(PRESALE_END_ISO)}) and the final snapshot is verified. Presale tokens have no vesting.</>,
  },
  {
    q: 'Is the smart contract audited?',
    a: AUDIT
      ? <>Yes: audited by {AUDIT.firm} ({AUDIT.date}). <a href={AUDIT.reportUrl} target="_blank" rel="noopener noreferrer">Read the report</a>.</>
      : <>Not yet: the Lantern program hasn’t had an independent security audit. Its source is public on <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>. The presale has no smart contract of its own: contributions are plain SOL transfers to a Squads multisig vault, and the rules are applied by the published snapshot, not enforced on-chain.</>,
  },
  {
    q: 'What happens if the presale doesn’t reach its minimum target?',
    a: <>If less than {SOFT_CAP_SOL} SOL is eligible when the presale ends, there’s no launch: no {LANTERN_SYMBOL} is minted, and every contribution is sent back to the wallet that sent it.</>,
  },
  {
    q: 'What do I need to start?',
    a: <>A Solana wallet such as Phantom, Solflare or Backpack, USDC on Solana to trade or back a vault, and a little SOL for network fees (0.01 SOL covers many transactions). You can browse every market without connecting. <Link to={START}>Getting started</Link></>,
  },
  {
    q: 'Can anyone take the money in a vault?',
    a: <>A vault only pays out by formula: refunds, sales, redemptions, backer claims and bonds, and there’s no admin withdrawal. The program itself can still be upgraded by its upgrade authority, which could change those rules. <Link to="/how-it-works#control">Who controls what</Link></>,
  },
];
