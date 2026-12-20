import type { ReactNode } from 'react';
import { CircleDollarSign, Network, PieChart, Scale, Users } from 'lucide-react';
import { CHALLENGE_BOND, EXPLORER_NAME, LP_FEE_SHARE, MIN_FUNDING_TARGET, TRADE_FEE } from '../../config';
import { LANTERN_SYMBOL } from '../../config/lanternToken';
import { fmtPct } from '../../lib/format';
import { Icon } from '../Icon';

/** Fee shares, from the same constants the program's Config is checked against. */
const FEE = fmtPct(TRADE_FEE, 1);
const LP = fmtPct(TRADE_FEE * LP_FEE_SHARE, 1);
const PROTOCOL = fmtPct(TRADE_FEE * (1 - LP_FEE_SHARE), 1);

/** The vault share price on the funding curve: 1 USDC at the start, 2 USDC at the target. */
function CurveArt() {
  return (
    <svg viewBox="0 0 120 62" className="pillar-art" aria-hidden>
      <path d="M8 44 L112 44" className="art-axis" />
      <path d="M8 38 C 40 34, 76 22, 112 8" className="art-line" />
      <circle cx="8" cy="38" r="3" className="art-dot" />
      <circle cx="112" cy="8" r="3" className="art-dot" />
      <text x="8" y="58" className="art-label">1 USDC</text>
      <text x="112" y="58" className="art-label" textAnchor="end">2 USDC at target</text>
    </svg>
  );
}

/** One trade's fee, split between the market's backers and the protocol. */
function FeeArt() {
  const lp = LP_FEE_SHARE * 100;
  return (
    <div className="pillar-split" aria-hidden>
      <span className="split-lp" style={{ width: `${lp}%` }}>{LP} LPs</span>
      <span className="split-protocol" style={{ width: `${100 - lp}%` }}>{PROTOCOL}</span>
    </div>
  );
}

function ResolveArt() {
  return (
    <ol className="pillar-steps" aria-hidden>
      <li>Close</li><li>Propose</li><li>48h challenge</li><li>Pay out</li>
    </ol>
  );
}

const PILLARS: { icon: typeof Users; title: string; text: ReactNode; art?: ReactNode }[] = [
  {
    icon: Users,
    title: 'Community-funded markets',
    text: <>Every market starts with a USDC vault the community funds on a bonding curve. Trading opens only when it’s full; if it isn’t filled in time, every backer is refunded in full. Targets start at {MIN_FUNDING_TARGET.toLocaleString('en-US')} USDC.</>,
    art: <CurveArt />,
  },
  {
    icon: CircleDollarSign,
    title: 'USDC-native markets',
    text: <>Trades, vaults and payouts are all in USDC, and a winning share pays exactly 1 USDC. {LANTERN_SYMBOL} is a separate token: you never need it to trade or fund a market.</>,
  },
  {
    icon: PieChart,
    title: 'Liquidity provider economics',
    text: <>Of the {FEE} fee on every trade, {LP} goes to that market’s backers and {PROTOCOL} to the protocol. Fees aren’t a guaranteed return: backers take the other side of trades and can lose part of their stake.</>,
    art: <FeeArt />,
  },
  {
    icon: Scale,
    title: 'Transparent resolution',
    text: <>The source and rules are fixed when a market is proposed. Anyone can challenge an outcome with a {CHALLENGE_BOND} USDC bond; the arbitrator settles disputes but can’t move funds.</>,
    art: <ResolveArt />,
  },
  {
    icon: Network,
    title: 'Built on Solana',
    text: <>Connect Phantom, Solflare or Backpack. Every action is a Solana transaction you sign yourself, and every market, vault and trade can be checked on {EXPLORER_NAME}.</>,
  },
];

export function WhyLantern() {
  return (
    <section className="container section why" aria-labelledby="why-title">
      <p className="section-kicker">Why Lantern?</p>
      <h2 id="why-title" className="section-heading">Markets powered by the people who use them</h2>
      <ul className="pillars">
        {PILLARS.map((p) => (
          <li key={p.title} className="pillar">
            <span className="pillar-icon"><Icon as={p.icon} size="md" /></span>
            <h3>{p.title}</h3>
            <p>{p.text}</p>
            {p.art}
          </li>
        ))}
      </ul>
    </section>
  );
}
