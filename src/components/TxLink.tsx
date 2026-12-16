import { ExternalLink } from 'lucide-react';
import { EXPLORER_NAME, EXPLORER_TX_URL } from '../config';
import { Icon } from './Icon';

/** An icon link to a transaction on the explorer (Solscan on mainnet, Solana Explorer on devnet). */
export function TxLink({ sig }: { sig: string }) {
  return (
    <a className="tx-link" href={EXPLORER_TX_URL(sig)} target="_blank" rel="noopener noreferrer"
      aria-label={`View transaction on ${EXPLORER_NAME}`} title={`View on ${EXPLORER_NAME}`}>
      <Icon as={ExternalLink} />
    </a>
  );
}
