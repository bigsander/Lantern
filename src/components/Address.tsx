import { Copy } from 'lucide-react';
import { Link } from 'react-router';
import { shortAddress } from '../lib/format';
import { copyWithToast } from '../lib/clipboard';
import { Icon } from './Icon';

/** An address shown as first 4 … last 4, with a one-click copy button; `to` makes the address a link (e.g. a wallet's profile). */
export function Address({ address, kind = 'Address', to }: { address: string; kind?: string; to?: string }) {
  const short = shortAddress(address);
  return (
    <span className="address">
      {to ? <Link to={to} className="mono address-link" title={`${kind} ${address}`}>{short}</Link> : <span className="mono">{short}</span>}
      <button type="button" className="copy-btn" aria-label={`Copy ${kind.toLowerCase()} ${short}`} onClick={() => copyWithToast(address, `${kind} ${short}`)}>
        <Icon as={Copy} />
      </button>
    </span>
  );
}
