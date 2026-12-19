import devnet from '../deployments/devnet.json';
import mainnet from '../deployments/mainnet.json';

/**
 * Which chain the app runs on, fixed at build time by vite.config.ts (resolveNetwork):
 * - VITE_NETWORK picks one. Unset, it's mainnet once scripts/mainnet-init.ts has filled in
 *   deployments/mainnet.json, and devnet until then.
 * - 'mainnet': the Lantern program on Solana mainnet, with real USDC. vite.config.ts stops a build
 *   that has no deployment or no mainnet RPC.
 * - 'devnet': the program on Solana devnet, with test USDC from the faucet. `npm run dev:devnet`,
 *   `npm run build:devnet`, or VITE_NETWORK=devnet.
 * - 'preview': the in-browser preview ledger (same rules, nothing sent). `npm run dev:preview`,
 *   `npm run build:preview`, or VITE_NETWORK=preview.
 */
export type Network = 'mainnet' | 'devnet' | 'preview';
export const NETWORK: Network = __LANTERN_NETWORK__;
export const IS_MAINNET = NETWORK === 'mainnet';
/** Devnet only: the faucet, the beta badge, test markets and devnet wallet instructions. */
export const IS_DEVNET = NETWORK === 'devnet';
/** Real transactions on a Solana cluster (mainnet or devnet), as opposed to the preview ledger. */
export const ON_CHAIN = NETWORK !== 'preview';

/**
 * Show the preview's sample markets (src/protocol/seed.ts) next to the real on-chain ones, so the
 * home page, /markets and /vault aren't nearly empty while few markets exist. Set to false to hide
 * them all once enough real markets are live.
 *
 * Sample markets are labelled "Sample", listed after the on-chain ones, left out of the totals,
 * the leaderboard and portfolios, and every action on them is disabled (nothing can be sent for a
 * market that isn't on-chain). A sample is hidden as soon as an on-chain market asks the same question,
 * and the samples about Lantern itself (category Lantern) are never shown next to real markets.
 * Applies to mainnet and devnet builds; the preview ledger is made of sample markets anyway.
 */
export const INCLUDE_SEED_MARKETS_ON_MAINNET = true;
export const SHOW_SAMPLE_MARKETS = ON_CHAIN && INCLUDE_SEED_MARKETS_ON_MAINNET;

/** Public addresses of one deployment (deployments/<cluster>.json). */
export interface Deployment {
  cluster: string;
  /** Public RPC of the cluster: only a fallback, set VITE_RPC_URL (app) and LANTERN_RPC (server). */
  rpc: string;
  programId: string;
  /** The program's ProgramData account (holds its upgrade authority). */
  programData?: string;
  /** Upgrade authority when the deployment file was written; How it works reads the current one from the chain. */
  upgradeAuthority?: string;
  config: string;
  usdcMint: string;
  treasury: string;
  arbitrator: string;
  /** Resolves markets proposed with "Lantern resolver council" as the resolver. */
  resolverCouncil?: string;
  /** Devnet only: the test-USDC faucet program. */
  faucetProgram?: string;
}

/** The deployment the app talks to. The preview ledger only borrows mainnet's USDC mint and RPC. */
export const DEPLOYMENT: Deployment = IS_DEVNET ? devnet : mainnet;
/** False until scripts/mainnet-init.ts has written deployments/mainnet.json (a mainnet build stops without it). */
export const DEPLOYMENT_READY = [DEPLOYMENT.programId, DEPLOYMENT.config, DEPLOYMENT.usdcMint, DEPLOYMENT.treasury, DEPLOYMENT.arbitrator].every(Boolean);
/** Default resolver for "Lantern resolver council" markets (on devnet the deployer stands in). */
export const RESOLVER_COUNCIL_ADDRESS = DEPLOYMENT.resolverCouncil || DEPLOYMENT.arbitrator;

/** Network the app expects wallets to be on. */
export const CLUSTER_LABEL = IS_DEVNET ? 'Solana Devnet' : 'Solana Mainnet';
/**
 * The RPC the app reads and sends through (Helius, QuickNode, Triton…): VITE_MAINNET_RPC_URL or
 * VITE_DEVNET_RPC_URL for the network being built, else VITE_RPC_URL, picked in vite.config.ts. It
 * ends up in the browser bundle, so use a key that's locked to your site's domain. Only devnet and
 * the preview ledger fall back to the cluster's public RPC, which rate-limits hard.
 */
export const RPC_ENDPOINT: string = __LANTERN_RPC__ || DEPLOYMENT.rpc;
export const USDC_MINT = DEPLOYMENT.usdcMint;
export const EXPLORER_ACCOUNT_URL = (address: string) =>
  IS_DEVNET ? `https://explorer.solana.com/address/${address}?cluster=devnet` : `https://solscan.io/account/${address}`;
export const EXPLORER_TX_URL = (signature: string) =>
  IS_DEVNET ? `https://explorer.solana.com/tx/${signature}?cluster=devnet` : `https://solscan.io/tx/${signature}`;
export const EXPLORER_NAME = IS_DEVNET ? 'Solana Explorer' : 'Solscan';

/** Mainnet Lantern program address, shown in the footer and on How it works with copy + explorer link. */
export const PROGRAM_ID: string | null = IS_MAINNET && DEPLOYMENT_READY ? mainnet.programId : null;

/** Test deployment on Solana devnet (test USDC, no real money), shown on devnet and in previews. */
export const DEVNET_PROGRAM_ID: string | null = IS_MAINNET ? null : devnet.programId;
export const DEVNET_EXPLORER_ACCOUNT_URL = (address: string) => `https://explorer.solana.com/address/${address}?cluster=devnet`;

/** Protocol constants shown in the UI. Must match PARAMS in src/protocol/ledger.ts and the program's Config. */
export const TRADE_FEE = 0.015;
export const LP_FEE_SHARE = 0.8;
export const PROPOSAL_BOND = 25;
export const CHALLENGE_BOND = 100;
/**
 * The smallest vault target a market can be proposed with. Must match min_target in the on-chain Config
 * (and PARAMS.minTarget in src/protocol/ledger.ts). Lowered from 1,000: set it on-chain first with
 * scripts/config-min-target.ts, then deploy, or proposals between the two would fail with InvalidTarget.
 */
export const MIN_FUNDING_TARGET = 100;
export const MAX_FUNDING_TARGET = 1_000_000;
/** The protocol's part of every trade (the rest of the fee stays in the market's vault). */
export const PROTOCOL_FEE = TRADE_FEE * (1 - LP_FEE_SHARE);

/**
 * Where the $LANTERN balance is read (src/config/lanternToken.ts has the mint, tiers and Early LP
 * threshold). The token lives on mainnet, so only a mainnet build reads it, through its own RPC. Devnet
 * and preview builds have no mainnet RPC a browser may use (the public endpoint answers web pages with
 * HTTP 403, and mainnet keys stay out of those bundles): they say balances show on the mainnet app.
 */
export const LANTERN_TOKEN_RPC: string = IS_MAINNET ? RPC_ENDPOINT : '';

/**
 * True on the preview ledger: success toasts say "Simulated transaction" and nothing is sent.
 * False on mainnet and devnet, where every action is a real transaction signed in the wallet.
 */
export const SIMULATED_TX = !ON_CHAIN;

/** Mainnet runs on real USDC; devnet and the preview ledger on test USDC. */
export const USDC_LABEL = IS_MAINNET ? 'USDC' : 'test USDC';

/** Devnet: how much test USDC one press of "Get test USDC" mints (the faucet allows up to 10,000). */
export const FAUCET_USDC = 1_000;
/** Devnet: where to get SOL for network fees. */
export const SOL_FAUCET_URL = 'https://faucet.solana.com';
/** On-chain: below this SOL balance, the wallet menu says to top up for fees. */
export const LOW_SOL = 0.01;
/** On-chain: below this (one network fee), actions are disabled until the wallet gets some SOL. */
export const NO_SOL = 0.000_005;

/**
 * Preview tools: the ?state= switch, plus the demo wallet (preview ledger) or a burner wallet
 * (devnet). On in `npm run dev` and in preview builds; off in a normal production build.
 */
export const PREVIEW_TOOLS = import.meta.env.DEV || import.meta.env.VITE_PREVIEW_TOOLS === '1';
/** Preview-ledger-only tools: the demo wallet and the clock that jumps to deadlines. */
export const LEDGER_TOOLS = PREVIEW_TOOLS && SIMULATED_TX;
/** Devnet + preview tools: a throwaway keypair kept in this browser, for trying devnet without a wallet extension. Never on mainnet. */
export const BURNER_WALLET = PREVIEW_TOOLS && IS_DEVNET;
export const DEMO_ADDRESS = 'E4229j6hfuhSNgvLcnqwLpXBZaEReLc5TQCuDbvphHHV';
export const DEMO_USDC = 1250;
