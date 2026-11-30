import { NextRequest, NextResponse } from "next/server";
import { isRestNotFound } from "@qorechain/rdk";
import { decodeScenario, simulate, ScenarioError, WHATIF_LIMITS } from "../../../lib/whatif";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BODY_BYTES = 64 * 1024;

/**
 * POST /api/whatif — run a hypothetical scenario on a fork of a qledger-v1 rollup.
 *
 * Body: `{ rollupId, atBatch?, seed?, ops: [...] }` or `{ scenario: "w1.…" }` (a shared link).
 * Read-only: Qorva signs only for simulation accounts and never posts anything.
 */
export async function POST(req: NextRequest) {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return bad(`Request body over ${MAX_BODY_BYTES} bytes.`, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return bad("Body must be JSON.");
  }
  try {
    const b = body as Record<string, unknown> | null;
    const input = b && typeof b.scenario === "string" ? decodeScenario(b.scenario) : body;
    const data = await simulate(input);
    return NextResponse.json({ ok: true, data }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof ScenarioError) return bad(err.message, /no settled batch|qledger-v1 rollups only/.test(err.message) ? 404 : 400);
    const rollupId = (body as { rollupId?: string } | null)?.rollupId;
    if (isRestNotFound(err)) return bad(`No rollup "${rollupId ?? ""}" on qorechain-diana.`, 404);
    return bad(err instanceof Error ? err.message : String(err), 502);
  }
}

/** GET /api/whatif — limits, for clients building scenarios. */
export async function GET() {
  return NextResponse.json({ ok: true, data: { ...WHATIF_LIMITS, posts: false } });
}

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status, headers: { "cache-control": "no-store" } });
}
