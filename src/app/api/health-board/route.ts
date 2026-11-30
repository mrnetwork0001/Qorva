import { NextRequest, NextResponse } from "next/server";
import { getHealthBoard } from "../../../lib/network-health";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET — the network health board: every rollup on QoreChain testnet, every qledger-v1
 * rollup replayed batch by batch. `?fresh=1` forces a new sweep; `?wait=0` returns at
 * once (board may be null while the first sweep runs, with `progress`).
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    const data = await getHealthBoard({ fresh: sp.get("fresh") === "1", wait: sp.get("wait") !== "0" });
    return NextResponse.json({ ok: true, ...data }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 502, headers: { "cache-control": "no-store" } }
    );
  }
}
