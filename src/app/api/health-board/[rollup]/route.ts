import { NextRequest, NextResponse } from "next/server";
import { getRollupHealth } from "../../../../lib/network-health";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/** GET — one rollup's health: replay counts, inbox checks and the latest batch's receipt status. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ rollup: string }> }) {
  const { rollup } = await params;
  const id = decodeURIComponent(rollup);
  if (!ID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid rollup id." }, { status: 400 });
  }
  try {
    const report = await getRollupHealth(id, { fresh: req.nextUrl.searchParams.get("fresh") === "1" });
    if (!report) {
      return NextResponse.json({ ok: false, error: `No rollup "${id}" on QoreChain testnet.` }, { status: 404 });
    }
    return NextResponse.json({ ok: true, rollup: report }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
