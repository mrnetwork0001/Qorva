/**
 * Plain-language messages for the chain's "not found" answers, which otherwise reach the user as
 * "REST GET /qorechain/rdk/v1/rollup/<id> failed: 404 Not Found".
 */
export function plainChainError(e: unknown): { message: string; notFound: boolean } {
  const msg = e instanceof Error ? e.message : String(e);
  const rollup = /\/rdk\/v1\/rollup\/([^/\s]+) failed: 404/.exec(msg);
  if (rollup) return { message: `No rollup "${decodeURIComponent(rollup[1])}" is registered on QoreChain testnet.`, notFound: true };
  const batch = /\/rdk\/v1\/batch\/([^/\s]+)\/(\d+) failed: 404/.exec(msg);
  if (batch) {
    return {
      message: `${decodeURIComponent(batch[1])} has no batch #${batch[2]} on chain: it was never settled, or an upheld fraud proof removed it.`,
      notFound: true,
    };
  }
  return { message: msg, notFound: false };
}
