import { NextRequest, NextResponse } from "next/server";
import { scoreAll, scoreRollup } from "../../../lib/pqc-hygiene";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * PQC hygiene scores.
 *   GET /api/pqc-hygiene               every rollup (cached 10 min; stale entries refresh in the background)
 *   GET /api/pqc-hygiene?rollup=<id>   one rollup
 *   &fresh=1                           bypass the cache and re-measure now
 *   &replay=0                          skip the Replay check (it then reports "unknown")
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rollup = sp.get("rollup");
  const opts = { fresh: sp.get("fresh") === "1", replay: sp.get("replay") !== "0" };
  const headers = { "cache-control": "no-store" };
  try {
    if (rollup !== null) {
      if (!ID_RE.test(rollup)) return NextResponse.json({ error: "Invalid rollup id." }, { status: 400, headers });
      return NextResponse.json(await scoreRollup(rollup, opts), { headers });
    }
    return NextResponse.json(await scoreAll(opts), { headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /\b404\b|not found/i.test(message) ? 404 : 502;
    return NextResponse.json({ error: message }, { status, headers });
  }
}
