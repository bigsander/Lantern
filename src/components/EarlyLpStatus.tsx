import { useState } from 'react';
import { Lock } from 'lucide-react';
import { EARLY_LP_MIN_BALANCE, LANTERN_LAUNCHED, LANTERN_SYMBOL, isEarlyLp } from '../config/lanternToken';
import { useLanternBalance } from '../lib/useLanternBalance';
import { EarlyLpBadge, LanternUtilityModal, fmtTokens } from './LanternUtility';
import { Icon } from './Icon';
import { InfoTip } from './InfoTip';

// Its own module (not LanternUtility, which the header loads on every page), so the popover behind
// "About Early LP" only loads with the pages that fund vaults.

/**
 * Early LP status where vaults are funded: the badge for holders of EARLY_LP_MIN_BALANCE, otherwise a
 * quiet line saying how much $LANTERN it takes (or that the token is launching soon).
 */
export function EarlyLpStatus() {
  const b = useLanternBalance();
  const [open, setOpen] = useState(false);
  // What Early LP is today (the threshold is in src/config/lanternToken.ts). Only what's built: a badge;
  // the holder-only window is planned, and funding stays open to everyone at the same curve price.
  const learn = (
    <InfoTip label="Early LP">
      <b>Early LP</b> marks wallets holding {fmtTokens(EARLY_LP_MIN_BALANCE)}+ {LANTERN_SYMBOL} on vaults being funded. Today it’s a badge
      only: anyone can fund, at the same curve price. A short holder-only window when each vault opens is planned, not built yet.{' '}
      {LANTERN_LAUNCHED ? 'Your balance is read from your wallet on Solana mainnet.' : <>It starts working when {LANTERN_SYMBOL} launches.</>}{' '}
      <button type="button" className="link-btn" onClick={() => setOpen(true)}>All {LANTERN_SYMBOL} utility</button>
    </InfoTip>
  );
  let body;
  if (b.status === 'ready' && isEarlyLp(b.balance)) body = <div className="lp-status"><EarlyLpBadge />{learn}</div>;
  else if (b.status === 'ready')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Early LP badge: hold {fmtTokens(EARLY_LP_MIN_BALANCE)}+ {LANTERN_SYMBOL} ({fmtTokens(EARLY_LP_MIN_BALANCE - b.balance)} more). Funding is open to everyone.{learn}</span></p>;
  else if (b.status === 'no-wallet' || b.status === 'mainnet-only')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Early LP badge for wallets holding {fmtTokens(EARLY_LP_MIN_BALANCE)}+ {LANTERN_SYMBOL}. Funding is open to everyone.{learn}</span></p>;
  else if (b.status === 'unlaunched')
    body = <p className="panel-hint lp-status"><Icon as={Lock} /> <span>Early LP badge for {LANTERN_SYMBOL} holders, once the token launches. Funding is open to everyone now.{learn}</span></p>;
  else return null;
  return (
    <>
      {body}
      {open && <LanternUtilityModal onClose={() => setOpen(false)} />}
    </>
  );
}
