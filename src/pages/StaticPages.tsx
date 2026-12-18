import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { PageIntro } from '../components/ui';
import { ContractLine } from '../components/ContractLine';
import { ControlRoles } from '../components/ControlRoles';
import { Address } from '../components/Address';
import { Icon } from '../components/Icon';
import { CHALLENGE_BOND, FAUCET_USDC, IS_DEVNET, IS_MAINNET, LP_FEE_SHARE, MAX_FUNDING_TARGET, MIN_FUNDING_TARGET, PROPOSAL_BOND, SOL_FAUCET_URL, TRADE_FEE, USDC_LABEL, USDC_MINT } from '../config';
import { fmtPct, fmtUsdc } from '../lib/format';
import { usePageMeta } from '../lib/pageMeta';
import { PRIVACY, TERMS, type LegalDoc } from '../content/legal';

export function HowItWorksPage() {
  usePageMeta('/how-it-works');
  return (
    <div className="container page narrow">
      <PageIntro
        title="How Lantern works"
        lede="One rule runs through everything: no market promises more than it holds. Every share is backed by USDC from the moment it exists, and every answer can be questioned before it pays."
      />
      <article className="prose">
        <h2>1. Propose</h2>
        <p>
          Anyone with a wallet can propose a yes/no market: a question, a closing time, a public resolution source, exact rules for what counts as Yes, a starting
          chance, and who resolves it. The rules are fixed on-chain the moment the market is proposed. Proposing costs a {PROPOSAL_BOND} USDC bond, returned when
          the market settles Yes or No or if funding falls short. If the market settles Invalid because the question couldn’t be answered fairly, the bond goes to
          the vault’s backers.
        </p>
        <h2>2. Fund the vault</h2>
        <p>
          Every market has its own vault, and the vault is the counterparty for every trade in that market. Backers buy vault shares on a straight-line curve: the
          first share costs 1 USDC and the last costs 2, so earlier backers own more of the vault per USDC. Targets run from {fmtUsdc(MIN_FUNDING_TARGET)} to{' '}
          {fmtUsdc(MAX_FUNDING_TARGET)} USDC. Deposits stay locked while funding is open, and the deposit that reaches the target opens trading in the same
          transaction.
        </p>
        <p>If the target isn’t reached before funding ends, every backer withdraws exactly what they paid.</p>
        <h2 id="trade">3. Trade</h2>
        <p>
          The vault turns each USDC into one Yes and one No and makes a market in them. A price of 40¢ means the market puts the chance at 40%. Every Yes + No pair
          is backed by 1 USDC, so each winning share pays exactly 1 USDC, and anyone can mint a pair for 1 USDC or merge one back. Each trade pays a{' '}
          {fmtPct(TRADE_FEE, 1)} fee: {fmtPct(TRADE_FEE * LP_FEE_SHARE, 1)} stays with the vault’s backers and {fmtPct(TRADE_FEE * (1 - LP_FEE_SHARE), 1)} goes to the
          protocol. Every order carries a limit, so it fails rather than fill more than 1% worse than quoted.
        </p>
        <h2 id="resolve">4. Resolve</h2>
        <p>
          After trading closes, the market’s resolver has 7 days to propose the outcome: Yes, No or Invalid. Anyone who disagrees can challenge within 48 hours by
          posting a {CHALLENGE_BOND} USDC bond. A disputed outcome goes to the arbitrator, who can only choose an outcome and can never move funds. If the resolver
          stays silent, or the arbitrator doesn’t rule within 7 days, anyone can settle the market as Invalid. No market can get stuck.
        </p>
        <h2>5. Settle</h2>
        <p>
          Winning shares redeem for 1 USDC each; on Invalid, every share redeems for 0.5. What remains in the vault, including fees and any forfeited bonds, belongs
          to its backers in proportion to their shares. A successful challenger gets the bond back.
        </p>
        {!IS_DEVNET && (
          <>
            <h2 id="get-started">Getting started</h2>
            <p>You can browse every market without a wallet. To trade, back a vault or propose a market:</p>
            <ol>
              <li>
                Install a Solana wallet: Phantom, Solflare or Backpack. On a phone, open Lantern inside the wallet app’s own browser; Connect wallet offers
                a link that does it.
              </li>
              <li>Add a little SOL for network fees. 0.01 SOL covers many transactions.</li>
              <li>
                Add USDC on Solana: buy it on an exchange that lets you withdraw to the Solana network and send it to your wallet’s address, or swap SOL for
                USDC with your wallet’s built-in swap. Check that it’s the real USDC, whose mint address is <Address address={USDC_MINT} kind="USDC mint address" />.
              </li>
              <li>Press Connect wallet, pick a market, and check the details your wallet shows before you sign.</li>
            </ol>
          </>
        )}
        {IS_DEVNET && (
          <>
            <h2 id="devnet">Try the devnet beta</h2>
            <p>
              Lantern is in beta on Solana devnet, Solana’s test network. Every action is a real devnet transaction, paid for with test USDC and devnet SOL, which
              have no value. To try a market:
            </p>
            <ol>
              <li>Install a Solana wallet: Phantom, Solflare or Backpack.</li>
              <li>Switch it to devnet. In Phantom: Settings → Developer Settings → Testnet Mode on → Solana Devnet.</li>
              <li>
                Get free devnet SOL for network fees at{' '}
                <a href={SOL_FAUCET_URL} target="_blank" rel="noopener noreferrer">faucet.solana.com</a> (choose Devnet).
              </li>
              <li>Connect your wallet here, open the wallet menu and press Get {fmtUsdc(FAUCET_USDC)} {USDC_LABEL}.</li>
            </ol>
            <p>
              On devnet, new markets get a one-minute challenge window instead of 48 hours, and Propose has a test market that closes in 2 minutes, so you can
              follow one market from funding to payout in one sitting. Each market’s page shows its own deadlines.
            </p>
          </>
        )}
        <h2 id="contracts">Contract address</h2>
        <p>
          Every deposit, trade and payout goes through one Lantern program on Solana. Only trust the address shown on this site, and check that your wallet shows the
          same address before you sign. No instruction in the program lets anyone, including the team, withdraw a vault’s funds.
        </p>
        <ContractLine />
        <h2 id="control">Who controls what</h2>
        <p>
          Markets run on the program, but a few wallets still hold powers over it. Here is each one, what it can and can’t do, and the wallet that holds it
          today.
        </p>
        <ControlRoles />
        <h2 id="risks">Risks</h2>
        <p>
          Traders can lose what they put in. Vault backers can lose too: if traders are right more often than the fees cover, the vault pays out more than it takes in.
          Until the program is audited and its upgrade authority is given up, an upgrade could change these rules. Prediction markets are regulated in many places.
          {IS_MAINNET
            ? ' Lantern runs on Solana mainnet with real USDC: only use money you can afford to lose.'
            : IS_DEVNET
            ? ' This beta runs on Solana devnet with test USDC: nothing here is real money.'
            : ' This is a preview build: nothing is sent on-chain.'}
        </p>
        <p><Link to="/markets" className="btn btn-primary">Browse markets</Link></p>
      </article>
    </div>
  );
}

/** /terms and /privacy: the text in src/content/legal.ts, or the not-found page while it's empty. */
export function TermsPage() {
  return TERMS ? <LegalPage doc={TERMS} /> : <NotFoundPage />;
}

export function PrivacyPage() {
  return PRIVACY ? <LegalPage doc={PRIVACY} /> : <NotFoundPage />;
}

function LegalPage({ doc }: { doc: LegalDoc }) {
  usePageMeta({ title: `${doc.title} · Lantern`, description: doc.intro ?? doc.title });
  return (
    <div className="container page narrow">
      <PageIntro title={doc.title} lede={`Last updated ${doc.updated}`} />
      <article className="prose">
        {doc.intro && <p>{doc.intro}</p>}
        {doc.sections.map((s) => (
          <section key={s.heading}>
            <h2>{s.heading}</h2>
            {s.paragraphs.map((t, i) => <p key={i}>{t}</p>)}
          </section>
        ))}
      </article>
    </div>
  );
}

export function NotFoundPage() {
  usePageMeta('404', { noindex: true });
  return (
    <div className="container page narrow not-found">
      <p className="not-found-code mono" aria-hidden>404</p>
      <h1>This page doesn’t exist</h1>
      <p className="lede">The link may be old or mistyped. Nothing is lost: your wallet and positions are where you left them.</p>
      <div className="not-found-actions">
        <Link to="/" className="btn btn-primary btn-lg"><Icon as={ArrowLeft} size="md" /> Back to home</Link>
        <Link to="/markets" className="btn btn-secondary btn-lg">Browse markets</Link>
      </div>
    </div>
  );
}
