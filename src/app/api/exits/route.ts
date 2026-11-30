import { NextRequest, NextResponse } from "next/server";
import { assertQorAddress, findExits } from "../../../lib/exits";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET ?address=qor1…[&wait=ms] : every withdrawal owed to the address on every qledger-v1 rollup
 * (pending, claimable, claimed), replayed from the chain. `complete: false` means some rollups were
 * still being replayed when the answer was cut off at `wait` (default 20 s, max 60 s); ask again.
 */
export async function GET(req: NextRequest) {
  let address: string;
  try {
    address = assertQorAddress(req.nextUrl.searchParams.get("address"));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
  const wait = Number(req.nextUrl.searchParams.get("wait") ?? 20_000);
  const waitMs = Number.isFinite(wait) ? Math.min(Math.max(wait, 0), 60_000) : 20_000;
  try {
    return NextResponse.json({ ok: true, data: await findExits(address, { waitMs }) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
