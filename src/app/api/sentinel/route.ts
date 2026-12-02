import { NextRequest, NextResponse } from "next/server";
import {
  fetchLiveSentinelOverview,
  verifyRollupBatchOnChain,
  runQoreSealWatchtowerWorkflow,
  simulateRdkRollupAndQledgerBatch,
  inspectPqcIdentityAndEvmWindow,
} from "../../../lib/qore-sentinel-engine";
import type { ProfileName, VmType } from "@qorechain/rdk";

export const dynamic = "force-dynamic";

// The overview fans out to ~45 testnet requests; share one result across
// visitors for a few seconds instead of hammering the RPC on every page load.
const OVERVIEW_TTL_MS = 15_000;
let overviewCache: { at: number; data: Awaited<ReturnType<typeof fetchLiveSentinelOverview>> } | null =
  null;
let overviewInflight: Promise<Awaited<ReturnType<typeof fetchLiveSentinelOverview>>> | null = null;

/** One retry: a single failed RPC call among the ~45 should not fail the whole overview. */
async function loadOverview() {
  try {
    return await fetchLiveSentinelOverview();
  } catch {
    await new Promise((r) => setTimeout(r, 800));
    return fetchLiveSentinelOverview();
  }
}

/** The overview, shared for a few seconds. If a refresh fails, the last good one is served, marked stale. */
async function cachedOverview(fresh: boolean): Promise<{ data: Awaited<ReturnType<typeof fetchLiveSentinelOverview>>; stale: boolean }> {
  if (!fresh && overviewCache && Date.now() - overviewCache.at < OVERVIEW_TTL_MS) {
    return { data: overviewCache.data, stale: false };
  }
  if (!overviewInflight) {
    overviewInflight = loadOverview()
      .then((data) => {
        overviewCache = { at: Date.now(), data };
        return data;
      })
      .finally(() => {
        overviewInflight = null;
      });
  }
  try {
    return { data: await overviewInflight, stale: false };
  } catch (e) {
    if (overviewCache) return { data: overviewCache.data, stale: true };
    throw e;
  }
}

export async function GET(req: NextRequest) {
  try {
    const action = req.nextUrl.searchParams.get("action") ?? "overview";

    if (action === "overview") {
      const { data, stale } = await cachedOverview(req.nextUrl.searchParams.get("fresh") === "1");
      return NextResponse.json({ ok: true, data, ...(stale ? { stale: true } : {}) });
    }

    if (action === "verify-batch") {
      const rollupId = req.nextUrl.searchParams.get("rollupId") ?? "ledgerpump";
      const batchIndexParam = req.nextUrl.searchParams.get("batchIndex");
      const batchIndex =
        batchIndexParam !== null && batchIndexParam !== ""
          ? Number(batchIndexParam)
          : undefined;
      const data = await verifyRollupBatchOnChain(rollupId, batchIndex);
      return NextResponse.json({ ok: true, data });
    }

    if (action === "inspect-identity") {
      const address =
        req.nextUrl.searchParams.get("address") ??
        "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv";
      const data = await inspectPqcIdentityAndEvmWindow(address);
      return NextResponse.json({ ok: true, data });
    }

    return NextResponse.json(
      { ok: false, error: `Unknown GET action: ${action}` },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action as string;

    if (action === "verify-batch") {
      const data = await verifyRollupBatchOnChain(
        body.rollupId ?? "ledgerpump",
        body.batchIndex !== undefined ? Number(body.batchIndex) : undefined
      );
      return NextResponse.json({ ok: true, data });
    }

    if (action === "qoreseal-incident") {
      const data = await runQoreSealWatchtowerWorkflow({
        rollupId: body.rollupId ?? "quill-ledger-1",
        batchIndex: Number(body.batchIndex ?? 2),
        severity: body.severity ?? "CRITICAL",
        incidentSummary:
          body.incidentSummary ??
          "Unanchored settlement batch detected by QoreSentinel Watchtower; sealing fraud-proof & transition root to Sequencer + Auditor via ML-KEM-1024.",
        claimedStateRoot: body.claimedStateRoot,
        honestStateRoot: body.honestStateRoot,
        mode: body.mode ?? "hybrid",
      });
      return NextResponse.json({ ok: true, data });
    }

    if (action === "simulate-rdk") {
      const data = await simulateRdkRollupAndQledgerBatch({
        rollupId: body.rollupId ?? "qore-sentinel-l2",
        profile: (body.profile as ProfileName) ?? "custom",
        vmType: (body.vmType as VmType) ?? "evm",
        stakeQor: String(body.stakeQor ?? "10000"),
        depositAmountUqor: String(body.depositAmountUqor ?? "50000000"),
        transferAmountUqor: String(body.transferAmountUqor ?? "15000000"),
        withdrawAmountUqor: String(body.withdrawAmountUqor ?? "10000000"),
        creatorAddress: body.creatorAddress,
      });
      return NextResponse.json({ ok: true, data });
    }

    if (action === "inspect-identity") {
      const data = await inspectPqcIdentityAndEvmWindow(body.address);
      return NextResponse.json({ ok: true, data });
    }

    return NextResponse.json(
      { ok: false, error: `Unknown POST action: ${action}` },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
