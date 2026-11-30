import { NextRequest, NextResponse } from "next/server";
import { getBountyBoard } from "../../../lib/bounties";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET — every fraud challenge QoreChain testnet upheld (`rdk_fraud_upheld`), with totals,
 * a per-challenger leaderboard and per-rollup slashes. Cached for two minutes
 * (stale-while-revalidate); `?fresh=1` re-reads the chain and waits.
 */
export async function GET(req: NextRequest) {
  try {
    const data = await getBountyBoard({ fresh: req.nextUrl.searchParams.get("fresh") === "1" });
    return NextResponse.json({ ok: true, ...data }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }
}
