import { useState } from 'react';
import { useNavigate } from 'react-router';
import { FlaskConical } from 'lucide-react';
import { FAUCET_USDC, PROPOSAL_BOND } from '../config';
import { fmtDuration, fmtUsdc } from '../lib/format';
import { useTx } from '../lib/tx';
import { chain } from '../protocol/chain';
import { DEVNET_PARAMS } from '../protocol/ledger';
import { getLedger } from '../protocol/store';
import { useLanternWallet } from '../wallet/WalletContext';
import { Icon } from './Icon';
import { SegmentedControl, WalletAction } from './ui';

type Minutes = '2' | '5' | '10';

/**
 * The test market's vault target: 1,000 test USDC, whatever the minimum is, so the trade sizes in
 * docs/devnet-phantom-test.md move the price the way it describes.
 */
const TEST_TARGET = 1_000;
/** What the creator needs: the bond, the whole vault target (they fill it themselves), and some to trade with. */
const NEEDED = PROPOSAL_BOND + TEST_TARGET + 50;

/**
 * Devnet only: a market that runs its whole life in a few minutes, so every transaction can be tried
 * with a real wallet today. The creator is its resolver; devnet's short windows (DEVNET_PARAMS) let
 * trading close minutes after it opens and the outcome settle a minute after it's proposed.
 */
export function TestMarketPanel() {
  const w = useLanternWallet();
  const tx = useTx();
  const navigate = useNavigate();
  const [minutes, setMinutes] = useState<Minutes>('2');
  const me = w.status === 'connected' ? w.address : null;
  const short = w.usdc != null && w.usdc < NEEDED;
  const fundingSeconds = Number(minutes) * 60 - DEVNET_PARAMS.minTradingPeriod;

  const create = async () => {
    let slug = '';
    const text = await tx.run({
      label: `Create a ${minutes}-minute test market (${fmtUsdc(PROPOSAL_BOND)} USDC bond)`,
      action: 'propose_test',
      exec: async () => {
        const now = getLedger().now();
        const closeTs = now + Number(minutes) * 60;
        const at = new Date((closeTs) * 1000).toISOString().slice(11, 16);
        const r = await chain.propose(me!, {
          question: `Devnet test market: will this resolve Yes? (closes ${at} UTC)`,
          rules: 'A devnet test market. Its resolver, the wallet that created it, picks the outcome after trading closes.',
          source: '',
          category: 'Lantern',
          resolver: me!,
          fundingDeadline: closeTs - DEVNET_PARAMS.minTradingPeriod,
          closeTs,
          target: BigInt(TEST_TARGET) * 1_000_000n,
          yesPriceBps: 5_000n,
          seed: 0n,
        });
        slug = r.slug;
        return `Test market #${r.id} created. Fill its vault within ${fmtDuration(fundingSeconds)} to open trading`;
      },
    });
    if (text && slug) navigate(`/markets/${slug}`);
  };

  return (
    <section className="panel test-market" aria-labelledby="test-market-title">
      <h2 id="test-market-title" className="panel-title"><Icon as={FlaskConical} size="md" /> Devnet test market</h2>
      <p className="panel-lede">
        Runs a market’s whole life in a few minutes with test USDC: you fill its vault, trade, then resolve it yourself once trading
        closes. After you propose the outcome, anyone has {fmtDuration(DEVNET_PARAMS.challengePeriod)} to challenge it, then anyone can settle it.
      </p>
      <SegmentedControl label="Trading closes in" value={minutes} onChange={setMinutes}
        options={[{ value: '2', label: '2 minutes' }, { value: '5', label: '5 minutes' }, { value: '10', label: '10 minutes' }]} />
      <WalletAction
        label={`Create test market (${fmtUsdc(PROPOSAL_BOND)} USDC bond)`}
        busy={tx.busy}
        onClick={create}
        disabledReason={short ? `You need ${fmtUsdc(NEEDED)} test USDC` : null}
        hint={short ? `Open your wallet menu (top right) and press Get ${fmtUsdc(FAUCET_USDC)} test USDC twice.` : null}
      />
      <p className="panel-hint">
        Funding ends {fmtDuration(fundingSeconds)} after you create it, so fill the vault ({fmtUsdc(TEST_TARGET)} USDC) straight away.
        You’re the resolver; nobody else can propose its outcome.
      </p>
    </section>
  );
}
