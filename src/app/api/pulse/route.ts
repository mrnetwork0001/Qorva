import { NextResponse } from "next/server";
import { QORE_TESTNET_ENDPOINTS } from "../../../lib/qore-sentinel-engine";

export const dynamic = "force-dynamic";

/**
 * Lightweight liveness probe for the header and hero.
 * Reads CometBFT /status straight from the QoreChain testnet RPC.
 * Never invents a value: on failure it reports `reachable: false`.
 */
export async function GET() {
  const started = Date.now();
  try {
    const res = await fetch(`${QORE_TESTNET_ENDPOINTS.rpc}/status`, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`RPC responded ${res.status}`);
    const json = await res.json();
    const sync = json.result.sync_info;
    return NextResponse.json({
      reachable: true,
      network: json.result.node_info.network as string,
      height: Number(sync.latest_block_height),
      blockTime: sync.latest_block_time as string,
      blockHash: sync.latest_block_hash as string,
      appHash: sync.latest_app_hash as string,
      catchingUp: Boolean(sync.catching_up),
      latencyMs: Date.now() - started,
      source: `${QORE_TESTNET_ENDPOINTS.rpc}/status`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        reachable: false,
        error: err instanceof Error ? err.message : String(err),
        latencyMs: Date.now() - started,
        source: `${QORE_TESTNET_ENDPOINTS.rpc}/status`,
      },
      { status: 200 }
    );
  }
}
