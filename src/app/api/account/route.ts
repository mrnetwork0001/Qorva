import { NextRequest, NextResponse } from "next/server";
import { assertAddress, checkAccount } from "../../../lib/wallet-actions";

export const dynamic = "force-dynamic";

/** GET ?address=qor1… : the address's live post-quantum status (ML-DSA-87 key, possession proof, ML-KEM key, balance). */
export async function GET(req: NextRequest) {
  let address: string;
  try {
    address = assertAddress(req.nextUrl.searchParams.get("address"));
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, data: await checkAccount(address) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
