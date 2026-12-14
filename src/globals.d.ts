/** Fixed at build time by vite.config.ts (`define`), so code for other networks drops out of the bundle. */
declare const __LANTERN_NETWORK__: 'mainnet' | 'devnet' | 'preview';
/** The RPC URL for that network ('' for the cluster's public RPC). */
declare const __LANTERN_RPC__: string;
