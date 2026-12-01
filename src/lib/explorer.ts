/**
 * QoreChain's explorer. `?network=testnet` makes a link open on testnet for anyone, whatever network
 * their last visit used (the explorer otherwise opens on mainnet, where these hashes do not exist).
 */
export const EXPLORER_BASE = "https://explore.qore.network";
export const explorerTx = (hash: string): string => `${EXPLORER_BASE}/tx/${hash}?network=testnet`;
