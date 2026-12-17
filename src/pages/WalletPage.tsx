import { Link, useParams } from 'react-router';
import { ExternalLink, Trophy, UserX } from 'lucide-react';
import { api } from '../data/api';
import { EXPLORER_ACCOUNT_URL, EXPLORER_NAME } from '../config';
import { shortAddress } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { usePageMeta } from '../lib/pageMeta';
import { useLedgerVersion } from '../protocol/store';
import { useLanternWallet } from '../wallet/WalletContext';
import { Address } from '../components/Address';
import { EmptyState, PageIntro } from '../components/ui';
import { Icon } from '../components/Icon';
import { PortfolioView } from './PortfolioPage';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * A wallet's public Lantern profile (/wallet/:address): its ranks, positions, results, proposals and
 * history, all from the on-chain history the app already reads (no extra RPC calls). Linked from the
 * leaderboard and from market activity. Nothing here can act for the wallet.
 */
export default function WalletPage() {
  const { address = '' } = useParams();
  const valid = BASE58.test(address);
  const short = valid ? shortAddress(address) : 'not found';
  usePageMeta(
    { title: `Wallet ${short} · Lantern`, description: `Lantern activity of the Solana wallet ${short}: positions, results, proposals and history, read on-chain.` },
    { noindex: true },
  );
  const w = useLanternWallet();
  const live = useLedgerVersion();
  const ranks = useAsync(
    () => (valid ? Promise.all([api.getLeaderboard('volume'), api.getLeaderboard('pnl')]) : Promise.resolve(null)),
    [address],
    live,
  );

  if (!valid)
    return (
      <div className="container page">
        <h1 className="sr-only">Wallet not found</h1>
        <EmptyState icon={<Icon as={UserX} size="lg" />} title="That isn’t a wallet address" action={<Link to="/leaderboard" className="btn btn-secondary">Open the leaderboard</Link>}>
          Wallet links look like lanternmarkets.fun/wallet/ followed by a Solana address.
        </EmptyState>
      </div>
    );

  const own = w.address === address;
  const byVolume = ranks.data?.[0].find((r) => r.address === address);
  const byProfit = ranks.data?.[1].find((r) => r.address === address);
  return (
    <div className="container page">
      <PageIntro
        title={`Wallet ${short}`}
        lede={<>Public Lantern activity of this wallet, read from Solana.{own && <> This is your wallet.</>}</>}
      >
        {own && <Link to="/portfolio" className="btn btn-secondary">Open your portfolio</Link>}
      </PageIntro>
      <div className="wallet-meta">
        <Address address={address} kind="Wallet address" />
        <a href={EXPLORER_ACCOUNT_URL(address)} target="_blank" rel="noopener noreferrer">{EXPLORER_NAME} <Icon as={ExternalLink} /></a>
        {byVolume && (
          <Link className="rank-chip" to={`/leaderboard?wallet=${address}`}><Icon as={Trophy} /> #{byVolume.rank} by volume</Link>
        )}
        {byProfit && (
          <Link className="rank-chip" to={`/leaderboard?by=profit&wallet=${address}`}><Icon as={Trophy} /> #{byProfit.rank} by profit</Link>
        )}
      </div>
      <PortfolioView address={address} own={false} />
    </div>
  );
}
