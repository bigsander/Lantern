/** Connections for the chain clients, going through the shared rate-limit-aware fetch (src/lib/rpcFetch.ts). */
import { Connection, type Commitment } from '@solana/web3.js';
import { rpcFetch } from '../../lib/rpcFetch.ts';

export { rpcFetch };

/** A Connection that goes through rpcFetch. `retries: 0` suits reads that resume later on their own. */
export function connect(endpoint: string, commitment: Commitment = 'confirmed', retries = 4): Connection {
  return new Connection(endpoint, { commitment, fetch: rpcFetch(retries), disableRetryOnRateLimit: true });
}
