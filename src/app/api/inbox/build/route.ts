import { NextRequest, NextResponse } from "next/server";
import { InboxInputError, buildInboxPost } from "../../../../lib/inbox";
import { assertAddress } from "../../../../lib/wallet-actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST {address, envelope}: an UNSIGNED MsgPostRollupData carrying an envelope that was sealed in
 * the visitor's browser (base64). Qorva never receives the message text or any key, only the
 * sealed bytes that will be public on chain anyway. The browser checks that the returned message
 * carries exactly those bytes before handing it to QoreX.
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
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 32_768) return NextResponse.json({ ok: false, error: "Body too large for a qledger-v1 post." }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }
  let address: string;
  try {
    address = assertAddress(body.address);
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, tx: await buildInboxPost(address, body.envelope) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: e instanceof InboxInputError ? 422 : 502 });
  }
}
