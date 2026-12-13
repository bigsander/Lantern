import { Copy } from 'lucide-react';
import { shortAddress } from '../lib/format';
import { copyWithToast } from '../lib/clipboard';
import { Icon } from './Icon';

/** An address shown as first 4 … last 4, with a one-click copy button. */
export function Address({ address, kind = 'Address' }: { address: string; kind?: string }) {
  const short = shortAddress(address);
  return (
    <span className="address">
      <span className="mono">{short}</span>
      <button type="button" className="copy-btn" aria-label={`Copy ${kind.toLowerCase()} ${short}`} onClick={() => copyWithToast(address, `${kind} ${short}`)}>
        <Icon as={Copy} />
      </button>
    </span>
  );
}
