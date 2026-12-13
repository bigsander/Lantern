import { Link } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { DEVNET_EXPLORER_ACCOUNT_URL, DEVNET_PROGRAM_ID, EXPLORER_ACCOUNT_URL, PROGRAM_ID } from '../config';
import { Address } from './Address';
import { Icon } from './Icon';

/** Where the Lantern program address lives: shown with copy + Solscan once deployed to mainnet. */
export function ContractLine() {
  return (
    <p className="contract-line">
      <span className="contract-label">Program address</span>
      {PROGRAM_ID ? (
        <>
          <Address address={PROGRAM_ID} kind="Program address" />
          <a href={EXPLORER_ACCOUNT_URL(PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
            Solscan <Icon as={ExternalLink} />
          </a>
        </>
      ) : (
        <>
          <span className="contract-pending">Published here at mainnet launch.{DEVNET_PROGRAM_ID && ' Test deployment on devnet:'}</span>
          {DEVNET_PROGRAM_ID && (
            <>
              <Address address={DEVNET_PROGRAM_ID} kind="Devnet program address" />
              <a href={DEVNET_EXPLORER_ACCOUNT_URL(DEVNET_PROGRAM_ID)} target="_blank" rel="noopener noreferrer">
                Solana Explorer <Icon as={ExternalLink} />
              </a>
            </>
          )}
          <Link to="/how-it-works#contracts">How to verify it</Link>
        </>
      )}
    </p>
  );
}
