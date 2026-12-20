import { Link } from 'react-router';
import { ArrowRight, CandlestickChart, Droplets } from 'lucide-react';
import { CHALLENGE_BOND, LP_FEE_SHARE, MIN_FUNDING_TARGET, TRADE_FEE } from '../../config';
import { fmtPct } from '../../lib/format';
import { Icon } from '../Icon';

const FEE = fmtPct(TRADE_FEE, 1);
const LP = fmtPct(TRADE_FEE * LP_FEE_SHARE, 1);

/**
 * The two ways to take part, as the steps the app actually has (checked against the program's
 * instructions: fund / refund, buy / sell / mint and merge pairs, propose, challenge and arbitrate an
 * outcome, redeem, claim LP, claim bond). No returns promised; the LP risk is said where LPs read it.
 */
export function TwoPaths() {
  return (
    <section className="container section paths" aria-labelledby="paths-title">
      <h2 id="paths-title" className="section-heading">Two ways to participate. One prediction market ecosystem.</h2>
      <div className="path-grid">
        <article className="path-card is-trade" aria-labelledby="path-trade">
          <span className="path-icon"><Icon as={CandlestickChart} size="md" /></span>
          <p className="path-kicker">For traders</p>
          <h3 id="path-trade">Find a market. Take a position. Follow the outcome.</h3>
          <ol className="path-steps">
            <li><b>Find a market.</b> Browse or search questions by category and stage. A market’s price is its odds: Yes at 40¢ means a 40% chance.</li>
            <li><b>Take a position.</b> Once a market’s vault is funded, buy Yes or No in USDC, and sell any time before it closes. Each trade pays a {FEE} fee.</li>
            <li><b>Follow the outcome.</b> After the close the resolver proposes the result, anyone can challenge it with a {CHALLENGE_BOND} USDC bond, and then each winning share redeems for exactly 1 USDC. Losing shares pay nothing.</li>
          </ol>
          <Link to="/markets" className="btn btn-primary">Explore markets <Icon as={ArrowRight} size="md" /></Link>
        </article>
        <article className="path-card is-lp" aria-labelledby="path-lp">
          <span className="path-icon"><Icon as={Droplets} size="md" /></span>
          <p className="path-kicker">For liquidity providers</p>
          <h3 id="path-lp">Support markets by providing liquidity to their vaults.</h3>
          <ol className="path-steps">
            <li><b>Fund a vault.</b> Deposit USDC into a market’s vault on its funding curve (1 USDC per share at the start, 2 at the target; targets from {MIN_FUNDING_TARGET.toLocaleString('en-US')} USDC). If the target isn’t reached in time, you withdraw exactly what you paid.</li>
            <li><b>Back the trading.</b> Once funded, the vault takes the other side of every trade, and {LP} of each trade ({fmtPct(LP_FEE_SHARE)} of the fee) stays in it for backers.</li>
            <li><b>Claim at settlement.</b> After the market settles and every winning share is covered, backers claim what’s left for them, in proportion to their vault shares.</li>
          </ol>
          <Link to="/vault" className="btn btn-secondary">Explore liquidity <Icon as={ArrowRight} size="md" /></Link>
          <p className="path-risk">Not a fixed return: if traders are right more often than the fees cover, a vault stake is worth less than what was put in. Funds stay in the market until it settles.</p>
        </article>
      </div>
    </section>
  );
}
