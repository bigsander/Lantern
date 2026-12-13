import { useState } from 'react';
import { Coins, ExternalLink, Info, X } from 'lucide-react';
import { PROTOCOL_FEE, REBATE_MIN_TOKENS, REBATE_SHARE, TOKEN_CA, TOKEN_EXPLORER_URL, TOKEN_SYMBOL, TRADE_FEE } from '../config';
import { fmtPct, fmtUsdc } from '../lib/format';
import { Address } from './Address';
import { Icon } from './Icon';
import { Modal } from './Modal';

const MIN = REBATE_MIN_TOKENS.toLocaleString('en-US');
/** "the protocol's 0.3%" or "50% of the protocol's 0.3%". */
const REBATE_TEXT = `${REBATE_SHARE >= 1 ? '' : `${fmtPct(REBATE_SHARE)} of `}the protocol’s ${fmtPct(PROTOCOL_FEE, 1)}`;
const EXAMPLE_VOLUME = 10_000;
/** Shown again when the token address changes (so the launch is announced even after a dismissal). */
const DISMISS_KEY = `lantern-token-banner:${TOKEN_CA || 'soon'}`;

/** Slim announcement under the header: the token, the USDC-only promise and the holder rebate. */
export function TokenBanner() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  if (hidden && !open) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Not saved: the banner comes back on the next visit.
    }
  };
  return (
    <>
      {!hidden && (
        <div className="net-banner token-banner" role="region" aria-label={`${TOKEN_SYMBOL} token`}>
          <div className="container net-banner-inner">
            <Icon as={Coins} />
            <p>
              <strong>{TOKEN_SYMBOL} {TOKEN_CA ? 'is live.' : 'is coming.'}</strong> Trading stays 100% USDC. Hold {MIN}+ {TOKEN_SYMBOL} and
              get {REBATE_TEXT} fee on your trades back in USDC every week.
            </p>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setOpen(true)}>How it works</button>
            <button type="button" className="icon-btn" aria-label={`Hide the ${TOKEN_SYMBOL} banner`} onClick={dismiss}><Icon as={X} /></button>
          </div>
        </div>
      )}
      {open && <TokenModal onClose={() => setOpen(false)} />}
    </>
  );
}

/** The details: USDC only, who gets the rebate, how it's worked out and paid, and the contract address. */
export function TokenModal({ onClose }: { onClose: () => void }) {
  const rebate = EXAMPLE_VOLUME * PROTOCOL_FEE * REBATE_SHARE;
  return (
    <Modal title={`${TOKEN_SYMBOL} and the weekly fee rebate`} onClose={onClose}>
      <h3 className="modal-subhead">Lantern runs 100% in USDC</h3>
      <p className="modal-text">
        Every market, trade, vault deposit and payout on Lantern is in USDC. You never need {TOKEN_SYMBOL} to trade, back a vault or
        collect winnings.
      </p>

      <h3 className="modal-subhead">Weekly fee rebate</h3>
      <p className="modal-text">
        Each trade pays a {fmtPct(TRADE_FEE, 1)} fee: {fmtPct(TRADE_FEE - PROTOCOL_FEE, 1)} stays in the market’s vault for its backers and{' '}
        {fmtPct(PROTOCOL_FEE, 1)} goes to the protocol. Wallets holding at least {MIN} {TOKEN_SYMBOL} get {REBATE_TEXT} back on their own
        trades, in USDC, every week. For example, trading {fmtUsdc(EXAMPLE_VOLUME)} USDC in a week returns {fmtUsdc(rebate, 2)} USDC.
      </p>
      <ol className="facts token-steps">
        <li><b>The week</b> runs Monday 00:00 to Monday 00:00 UTC.</li>
        <li><b>After it ends,</b> a keeper adds up the protocol fee each wallet paid, from Lantern’s on-chain trade records.</li>
        <li><b>Wallets holding {MIN}+ {TOKEN_SYMBOL}</b> when it runs are sent their rebate in USDC from the protocol treasury. Every payment is on-chain.</li>
      </ol>

      <h3 className="modal-subhead">Token contract</h3>
      {TOKEN_CA ? (
        <p className="modal-text token-ca">
          <Address address={TOKEN_CA} kind={`${TOKEN_SYMBOL} contract address`} />
          <a href={TOKEN_EXPLORER_URL(TOKEN_CA)} target="_blank" rel="noopener noreferrer">View on Solscan <Icon as={ExternalLink} /></a>
        </p>
      ) : (
        <p className="modal-text">
          Not launched yet. The contract address will appear here at launch. Until then, any token calling itself {TOKEN_SYMBOL} isn’t ours.
        </p>
      )}

      <p className="modal-fineprint token-fineprint">
        <Icon as={Info} /> Rebates come from protocol fees and depend on your own trading; holding the token doesn’t pay anything by itself.
        The terms can change. Nothing here is an offer of the token or financial advice.
      </p>
    </Modal>
  );
}
