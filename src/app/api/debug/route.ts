import { NextRequest, NextResponse } from "next/server";
import { isRestNotFound } from "@qorechain/rdk";
import { debugBatch, listDebuggableBatches } from "../../../lib/batch-debugger";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * GET /api/debug?rollup=<id>&batch=<n> — step through one settled qledger-v1 batch.
 * GET /api/debug?rollup=<id>              — the rollup's settled batches, for a picker.
 */
export async function GET(req: NextRequest) {
  const rollupId = req.nextUrl.searchParams.get("rollup") ?? "";
  const batchParam = req.nextUrl.searchParams.get("batch");
  if (!ID_RE.test(rollupId)) return NextResponse.json({ ok: false, error: "Invalid rollup id." }, { status: 400 });

  try {
    if (batchParam === null || batchParam === "") {
      const data = await listDebuggableBatches(rollupId);
      return NextResponse.json({ ok: true, data }, { headers: { "cache-control": "no-store" } });
    }
    if (!/^\d{1,9}$/.test(batchParam))
      return NextResponse.json({ ok: false, error: "batch must be a non-negative integer." }, { status: 400 });
    const data = await debugBatch(rollupId, Number(batchParam));
    return NextResponse.json({ ok: true, data }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    const notFound = isRestNotFound(err);
    const message = notFound ? `No rollup "${rollupId}" on qorechain-diana.` : err instanceof Error ? err.message : String(err);
    const status = notFound || /no settled batch|qledger-v1 rollups only/.test(message) ? 404 : 502;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
