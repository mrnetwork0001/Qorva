import { NextRequest, NextResponse } from "next/server";
import { assertAddress, buildChallenge, buildKemRegister } from "../../../../lib/wallet-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/**
 * POST {action, address, …}: an UNSIGNED transaction for the visitor's QoreX wallet to review,
 * sign (hybrid secp256k1 + ML-DSA-87) and broadcast. Nothing here can move funds on its own.
 *   kem-register  {publicKeyHex}          register an ML-KEM-1024 key made in the browser
 *   challenge     {rollupId, batchIndex}  challenge a batch whose settled root is provably wrong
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
  try {
    const address = assertAddress(body.address);
    if (body.action === "kem-register") {
      return NextResponse.json({ ok: true, tx: buildKemRegister(address, String(body.publicKeyHex ?? "")) });
    }
    if (body.action === "challenge") {
      const rollupId = String(body.rollupId ?? "");
      const batchIndex = Number(body.batchIndex);
      if (!ID_RE.test(rollupId) || !Number.isInteger(batchIndex) || batchIndex < 0) {
        return NextResponse.json({ ok: false, error: "rollupId and a non-negative integer batchIndex are required." }, { status: 400 });
      }
      return NextResponse.json({ ok: true, tx: await buildChallenge(address, rollupId, batchIndex) });
    }
    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }
}
