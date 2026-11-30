import { NextRequest, NextResponse } from "next/server";
import { ALERT_KINDS, AlertStore, KIND_INFO, alertsConfig, publicFeedEntry, telegramBotHandle } from "../../../lib/alerts";

export const dynamic = "force-dynamic";

/**
 * GET — recent alerts and the alert worker's heartbeat. Public: carries chain events and
 * aggregate worker state only, never who is subscribed. `?limit=` (1–200, default 50),
 * `?rollup=` to filter.
 */
export async function GET(req: NextRequest) {
  const cfg = alertsConfig();
  const store = new AlertStore(cfg.dataDir);
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(200, Math.max(1, Number(sp.get("limit")) || 50));
  const rollup = sp.get("rollup");
  try {
    const [feed, status] = await Promise.all([store.feed(), store.status()]);
    const rows = (rollup ? feed.filter((e) => e.rollupId === rollup) : feed).slice(0, limit).map(publicFeedEntry);
    const ageMs = status?.lastCycleAt ? Date.now() - new Date(status.lastCycleAt).getTime() : null;
    return NextResponse.json(
      {
        ok: true,
        alerts: rows,
        worker: status
          ? {
              lastCycleAt: status.lastCycleAt,
              // Considered down after three missed polls.
              healthy: ageMs !== null && ageMs < status.pollSeconds * 3000 + 60_000,
              pollSeconds: status.pollSeconds,
              quietHours: status.quietHours,
              telegram: status.telegram,
              replay: status.replay,
              rollups: status.rollups,
              boardGeneratedAt: status.boardGeneratedAt,
              open: status.open,
              lastError: status.lastError ? "The last check reported an error; see the worker log." : null,
            }
          : null,
        telegramBot: telegramBotHandle(),
        kinds: ALERT_KINDS.map((k) => KIND_INFO[k]),
      },
      { headers: { "cache-control": "no-store" } }
    );
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500, headers: { "cache-control": "no-store" } }
    );
  }
}
