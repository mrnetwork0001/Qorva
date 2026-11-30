import { NextRequest, NextResponse } from "next/server";
import { scoreAllReliability, scoreRollupReliability } from "../../../lib/reliability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * Rollup reliability scorecard (src/lib/reliability.ts).
 *   GET /api/reliability               every rollup (cached 10 min; stale entries refresh in the background)
 *   GET /api/reliability?rollup=<id>   one rollup
 *   &fresh=1                           bypass the cache and re-measure now
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rollup = sp.get("rollup");
  const opts = { fresh: sp.get("fresh") === "1" };
  const headers = { "cache-control": "no-store" };
  try {
    if (rollup !== null) {
      if (!ID_RE.test(rollup)) return NextResponse.json({ error: "Invalid rollup id." }, { status: 400, headers });
      return NextResponse.json(await scoreRollupReliability(rollup, opts), { headers });
    }
    return NextResponse.json(await scoreAllReliability(opts), { headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /\b404\b|not found/i.test(message) ? 404 : 502;
    return NextResponse.json({ error: message }, { status, headers });
  }
}
