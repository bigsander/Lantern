import devnet from '../deployments/devnet.json';
import token from './token.json';

/**
 * Which chain the app runs on.
 * - 'devnet' (default): the Lantern program on Solana devnet, real transactions, test USDC from the faucet.
 * - 'preview': the in-browser preview ledger (same rules, nothing sent). `npm run dev:preview`,
 *   `npm run build:preview`, or VITE_NETWORK=preview.
 */
export type Network = 'devnet' | 'preview';
export const NETWORK: Network = import.meta.env.VITE_NETWORK === 'preview' ? 'preview' : 'devnet';
export const IS_DEVNET = NETWORK === 'devnet';

/** Public addresses of the devnet deployment (written by scripts/devnet-smoke.ts). */
export const DEVNET = devnet;

/** Network the app expects wallets to be on. */
export const CLUSTER_LABEL = IS_DEVNET ? 'Solana Devnet' : 'Solana Mainnet';
export const RPC_ENDPOINT = IS_DEVNET ? import.meta.env.VITE_RPC_URL || devnet.rpc : 'https://api.mainnet-beta.solana.com';
export const USDC_MINT = IS_DEVNET ? devnet.usdcMint : 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const EXPLORER_ACCOUNT_URL = (address: string) =>
  IS_DEVNET ? `https://explorer.solana.com/address/${address}?cluster=devnet` : `https://solscan.io/account/${address}`;
export const EXPLORER_TX_URL = (signature: string) =>
  IS_DEVNET ? `https://explorer.solana.com/tx/${signature}?cluster=devnet` : `https://solscan.io/tx/${signature}`;
export const EXPLORER_NAME = IS_DEVNET ? 'Solana Explorer' : 'Solscan';

/**
 * Mainnet Lantern program address. Shown in the footer with copy + explorer link once set.
 * Left empty until mainnet launch.
 */
export const PROGRAM_ID: string | null = null;

/** Test deployment on Solana devnet (test USDC, no real money), shown while PROGRAM_ID is empty. */
export const DEVNET_PROGRAM_ID: string | null = devnet.programId;
export const DEVNET_EXPLORER_ACCOUNT_URL = (address: string) => `https://explorer.solana.com/address/${address}?cluster=devnet`;

/** Protocol constants shown in the UI. Must match PARAMS in src/protocol/ledger.ts and the program's Config. */
export const TRADE_FEE = 0.015;
export const LP_FEE_SHARE = 0.8;
export const PROPOSAL_BOND = 25;
export const CHALLENGE_BOND = 100;
export const MIN_FUNDING_TARGET = 1_000;
export const MAX_FUNDING_TARGET = 1_000_000;
/** The protocol's part of every trade (the rest of the fee stays in the market's vault). */
export const PROTOCOL_FEE = TRADE_FEE * (1 - LP_FEE_SHARE);

/**
 * $LANTERN, the upcoming token. Settings live in src/token.json, which keeper/rebate.mjs reads too.
 * TOKEN_CA is its mint (contract) address, set in the environment at launch; empty until then.
 */
export const TOKEN_SYMBOL = token.symbol;
export const TOKEN_CA: string = String(import.meta.env.TOKEN_CA ?? '').trim();
export const TOKEN_EXPLORER_URL = (ca: string) => `https://solscan.io/token/${ca}`;
/** Holding at least this many tokens qualifies a wallet for the weekly fee rebate. */
export const REBATE_MIN_TOKENS = token.rebateMinTokens;
/** Part of the protocol fee a qualifying wallet gets back on its own trades (1 = all of it). */
export const REBATE_SHARE = token.rebateShareBps / 10_000;

/**
 * True on the preview ledger: success toasts say "Simulated transaction" and nothing is sent.
 * False on devnet, where every action is a real transaction signed in the wallet.
 */
export const SIMULATED_TX = !IS_DEVNET;

/** Both networks use test USDC; only mainnet would use real USDC. */
export const USDC_LABEL = 'test USDC';

/** Devnet: how much test USDC one press of "Get test USDC" mints (the faucet allows up to 10,000). */
export const FAUCET_USDC = 1_000;
/** Devnet: where to get SOL for network fees. */
export const SOL_FAUCET_URL = 'https://faucet.solana.com';
/** Devnet: below this SOL balance, the wallet menu says to top up for fees. */
export const LOW_SOL = 0.01;
/** Devnet: below this (one network fee), actions are disabled until the wallet gets devnet SOL. */
export const NO_SOL = 0.000_005;

/**
 * Preview tools: the ?state= switch, plus the demo wallet (preview ledger) or a burner wallet
 * (devnet). On in `npm run dev` and in preview builds; off in a normal production build.
 */
export const PREVIEW_TOOLS = import.meta.env.DEV || import.meta.env.VITE_PREVIEW_TOOLS === '1';
/** Preview-ledger-only tools: the demo wallet and the clock that jumps to deadlines. */
export const LEDGER_TOOLS = PREVIEW_TOOLS && SIMULATED_TX;
/** Devnet + preview tools: a throwaway keypair kept in this browser, for trying devnet without a wallet extension. */
export const BURNER_WALLET = PREVIEW_TOOLS && IS_DEVNET;
export const DEMO_ADDRESS = 'E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV';
export const DEMO_USDC = 1250;
