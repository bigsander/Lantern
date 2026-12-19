/** Types for txVersion.js (plain JavaScript, shared with the server and the keeper). */

/** The newest transaction version the history readers ask the RPC for. */
export declare const MAX_TX_VERSION: 1;

/** True when `e` is the RPC refusing a transaction newer than MAX_TX_VERSION: retrying can't help. */
export declare function isUnsupportedVersion(e: unknown): boolean;
