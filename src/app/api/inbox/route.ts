import { NextRequest, NextResponse } from "next/server";
import { listInbox, lookupRecipient } from "../../../lib/inbox";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Post-quantum inbox, read-only. Everything returned is public chain data.
 *   GET ?recipient=qor1…  the address's ML-KEM-1024 key from QoreChain's KEM registry, plus the
 *                         rollup's epoch and posted-data pricing (what the browser needs to seal)
 *   GET ?address=qor1…    envelopes on the inbox rollup whose header names this address as a
 *                         recipient (with the envelope bytes, opened only in the browser), and
 *                         the ones it posted
 */
export async function GET(req: NextRequest) {
  const recipient = req.nextUrl.searchParams.get("recipient");
  const address = req.nextUrl.searchParams.get("address");
  const target = recipient ?? address;
  if (!target || !/^qor1[02-9ac-hj-np-z]{38,90}$/.test(target)) {
    return NextResponse.json({ ok: false, error: "Pass ?recipient=qor1… or ?address=qor1… (a canonical qor1 address)." }, { status: 400 });
  }
  try {
    const data = recipient ? await lookupRecipient(recipient) : await listInbox(target);
    return NextResponse.json({ ok: true, data }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const bad = /canonical qor1/i.test(msg);
    return NextResponse.json({ ok: false, error: msg }, { status: bad ? 400 : 502 });
  }
}
