import { NextRequest, NextResponse } from "next/server";
import {
  ALL_ACTIONS,
  getTestnetStatus,
  refreshLedger,
  runAction,
  type ActionInput,
  type TestnetAction,
} from "../../../lib/testnet-sequencer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// setup · deposit · transfer · withdraw · batch · claim, plus the drills:
// cheat (fault injection) · challenge (watchtower) · kem-register · sealed-post · kem-open (read-only).
const ACTIONS: TestnetAction[] = ALL_ACTIONS;
const LABEL = /^[AB]$/;

/** GET: testnet sequencer status. `?replay=1` re-executes the rollup first so L2 balances are current. */
export async function GET(req: NextRequest) {
  let replayError: string | undefined;
  if (req.nextUrl.searchParams.get("replay") === "1") {
    try {
      await refreshLedger();
    } catch (e) {
      replayError = e instanceof Error ? e.message : String(e);
    }
  }
  const status = await getTestnetStatus();
  return NextResponse.json({ ...status, replayError });
}

/**
 * POST {action, account?, to?, amountQor?, batchIndex?, withdrawalIndex?, postTx?}: real testnet
 * transaction(s) — or, for kem-open, a read-only check. Returns {records, report, data}.
 */
export async function POST(req: NextRequest) {
  // Local-only control surface: the operator key signs these and spends real testnet funds.
  // 1. Only from this machine (unless QORVA_ALLOW_REMOTE_CONTROL=1 is set deliberately).
  // 2. Only from this app's own pages: a browser always sends Origin on a POST, so a missing
  //    Origin means a script or another tool, and a foreign Origin means another site.
  const host = req.headers.get("host") ?? "";
  const hostname = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const local = ["localhost", "127.0.0.1", "::1"].includes(hostname);
  if (!local && process.env.QORVA_ALLOW_REMOTE_CONTROL !== "1") {
    return NextResponse.json({ ok: false, error: "The testnet control API only answers on localhost." }, { status: 403 });
  }
  const origin = req.headers.get("origin");
  let sameOrigin = false;
  try {
    sameOrigin = !!origin && new URL(origin).host === host;
  } catch {
    sameOrigin = false;
  }
  if (!sameOrigin) {
    return NextResponse.json({ ok: false, error: "Refused: requests must come from the Qorva console on this host." }, { status: 403 });
  }
  let body: ActionInput;
  try {
    body = (await req.json()) as ActionInput;
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }
  if (!ACTIONS.includes(body.action)) {
    return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }
  if ((body.account && !LABEL.test(body.account)) || (body.to && !LABEL.test(body.to))) {
    return NextResponse.json({ ok: false, error: "Account must be A or B." }, { status: 400 });
  }
  if (body.batchIndex !== undefined && (!Number.isInteger(body.batchIndex) || body.batchIndex < 0)) {
    return NextResponse.json({ ok: false, error: "batchIndex must be a non-negative integer." }, { status: 400 });
  }
  if (body.postTx !== undefined && !/^[0-9A-Fa-f]{64}$/.test(String(body.postTx))) {
    return NextResponse.json({ ok: false, error: "postTx must be a 64-hex transaction hash." }, { status: 400 });
  }
  try {
    const { records, report, data } = await runAction(body);
    return NextResponse.json({ ok: true, records, report, data });
  } catch (e) {
    const err = e as Error & { record?: unknown };
    return NextResponse.json({ ok: false, error: err.message, record: err.record }, { status: 422 });
  }
}
