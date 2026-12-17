import { ExternalLink, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { DEVNET_EXPLORER_ACCOUNT_URL, DEVNET_PROGRAM_ID, EXPLORER_ACCOUNT_URL, EXPLORER_NAME, PROGRAM_ID, TRADE_FEE } from '../config';
import { fmtPct } from '../lib/format';
import { Address } from './Address';
import { Icon } from './Icon';

/**
 * Where to check Lantern for yourself, in one quiet row: the program on the explorer, and how fees,
 * resolution, control and risks work. Only links to things that exist.
 */
export function TrustRow() {
  const program = PROGRAM_ID ?? DEVNET_PROGRAM_ID;
  const url = PROGRAM_ID ? EXPLORER_ACCOUNT_URL(PROGRAM_ID) : DEVNET_PROGRAM_ID ? DEVNET_EXPLORER_ACCOUNT_URL(DEVNET_PROGRAM_ID) : null;
  return (
    <section className="trust-row" aria-label="Check Lantern for yourself">
      <p className="trust-title"><Icon as={ShieldCheck} /> Check it yourself</p>
      <ul>
        {program && url && (
          <li className="trust-program">
            <span className="muted">Program</span> <Address address={program} kind="Program address" />
            <a href={url} target="_blank" rel="noopener noreferrer">{PROGRAM_ID ? EXPLORER_NAME : 'Solana Explorer'} <Icon as={ExternalLink} /></a>
          </li>
        )}
        <li><Link to="/how-it-works#trade">Fees: {fmtPct(TRADE_FEE, 1)} per trade</Link></li>
        <li><Link to="/how-it-works#resolve">How markets resolve</Link></li>
        <li><Link to="/how-it-works#control">Who controls what</Link></li>
        <li><Link to="/how-it-works#risks">Risks</Link></li>
      </ul>
    </section>
  );
}
