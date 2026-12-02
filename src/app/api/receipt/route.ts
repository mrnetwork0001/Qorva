import { NextRequest, NextResponse } from "next/server";
import { plainChainError } from "@/lib/chain-errors";
import {
  createRdkClient,
  buildSettlementReceipt,
  verifySettlementReceipt,
  receiptSchemaError,
  type SettlementReceipt,
} from "@qorechain/rdk";

export const dynamic = "force-dynamic";

const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const rdk = createRdkClient({ network: "testnet" });

/** Flip the last hex digit of the state root, to show that verification is not a rubber stamp. */
function tamper(r: SettlementReceipt): SettlementReceipt {
  const last = r.stateRoot.slice(-1);
  return { ...r, stateRoot: r.stateRoot.slice(0, -1) + (last === "0" ? "1" : "0") };
}

async function verifyBoth(receipt: SettlementReceipt) {
  const [verification, tampered] = await Promise.all([
    verifySettlementReceipt(receipt, { client: rdk }),
    verifySettlementReceipt(tamper(receipt), { client: rdk }),
  ]);
  return { verification, tampered: { valid: tampered.valid, checks: tampered.checks } };
}

/** GET ?rollup=&batch= — build a settlement receipt from chain state and verify it against the chain. */
export async function GET(req: NextRequest) {
  const rollup = req.nextUrl.searchParams.get("rollup") ?? "";
  const batch = Number(req.nextUrl.searchParams.get("batch"));
  if (!ID_RE.test(rollup) || !Number.isInteger(batch) || batch < 0) {
    return NextResponse.json({ ok: false, error: "Use ?rollup=<id>&batch=<index>." }, { status: 400 });
  }
  const t = Date.now();
  try {
    const receipt = await buildSettlementReceipt(rdk, rollup, batch);
    const { verification, tampered } = await verifyBoth(receipt);
    return NextResponse.json({ ok: true, receipt, verification, tampered, ms: Date.now() - t });
  } catch (e) {
    const { message, notFound } = plainChainError(e);
    return NextResponse.json({ ok: false, error: message }, { status: notFound ? 404 : 422 });
  }
}

/** POST {receipt} — verify a receipt someone handed you. Every field is re-read from the chain. */
export async function POST(req: NextRequest) {
  let receipt: SettlementReceipt;
  try {
    const body = await req.json();
    receipt = (body.receipt ?? body) as SettlementReceipt;
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be a JSON settlement receipt." }, { status: 400 });
  }
  const schema = receiptSchemaError(receipt);
  if (schema) return NextResponse.json({ ok: false, error: `Not a settlement receipt: ${schema}` }, { status: 400 });
  const t = Date.now();
  try {
    const { verification, tampered } = await verifyBoth(receipt);
    return NextResponse.json({ ok: true, receipt, verification, tampered, ms: Date.now() - t });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }
}
