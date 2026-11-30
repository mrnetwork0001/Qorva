import { NextRequest, NextResponse } from "next/server";
import { assertQorAddress, buildClaim } from "../../../../lib/exits";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * POST {address, rollupId, batchIndex, withdrawalIndex}: an UNSIGNED MsgExecuteWithdrawal for the
 * visitor's QoreX wallet to review, sign and broadcast. The submitter is the address itself, and
 * Qorva refuses unless the batch is finalized, the withdrawal pays that address, it has not been
 * paid, and its Merkle proof verifies against the batch's stored withdrawals root.
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  try {
    if (!origin || new URL(origin).host !== req.headers.get("host")) {
      return NextResponse.json({ ok: false, error: "Requests must come from Qorva's own pages." }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Bad Origin header." }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }
  let address: string;
  try {
    address = assertQorAddress(body.address);
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
  const rollupId = String(body.rollupId ?? "");
  const batchIndex = Number(body.batchIndex);
  const withdrawalIndex = String(body.withdrawalIndex ?? "");
  if (!ID_RE.test(rollupId) || !Number.isInteger(batchIndex) || batchIndex < 0 || !/^\d{1,20}$/.test(withdrawalIndex)) {
    return NextResponse.json(
      { ok: false, error: "rollupId, a non-negative integer batchIndex and a non-negative integer withdrawalIndex are required." },
      { status: 400 }
    );
  }
  try {
    return NextResponse.json({ ok: true, tx: await buildClaim(address, rollupId, batchIndex, withdrawalIndex) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }
}
