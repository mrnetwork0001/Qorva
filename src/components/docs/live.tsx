"use client";

import React, { useEffect, useState } from "react";
import type { HealthBoardResponse } from "../../lib/network-health";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ok"; data: HealthBoardResponse };

const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US"));

/**
 * The network board's current totals, read from /api/health-board?wait=0 when the page
 * opens. Never estimates: until a sweep exists it shows a dash.
 */
export function LiveBoardTotals() {
  const [s, setS] = useState<State>({ kind: "loading" });
  useEffect(() => {
    let alive = true;
    fetch("/api/health-board?wait=0", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: HealthBoardResponse & { ok?: boolean; error?: string }) => {
        if (!alive) return;
        if (j.ok === false) setS({ kind: "error", message: j.error ?? "unknown error" });
        else setS({ kind: "ok", data: j });
      })
      .catch((e) => alive && setS({ kind: "error", message: String(e) }));
    return () => {
      alive = false;
    };
  }, []);

  const board = s.kind === "ok" ? s.data.board : null;
  const t = board?.totals;
  const cells: [string, string][] = [
    ["Rollups", n(t?.rollups)],
    ["qledger-v1", n(t?.qledgerRollups)],
    ["Batches replayed", n(t?.replayed)],
    ["Matched", n(t?.matched)],
    ["Diverged", n(t?.diverged)],
    ["Fully reproduced", t ? `${n(t.rollupsReproduced)} of ${n(t.qledgerRollups)}` : "—"],
  ];
  const caption =
    s.kind === "loading"
      ? "Reading /api/health-board…"
      : s.kind === "error"
        ? `Could not read the board: ${s.message}`
        : board
          ? `Live from this server · sweep at ${board.generatedAt.replace("T", " ").slice(0, 19)} UTC${s.data.refreshing ? " · refreshing" : s.data.stale ? " · older than 5 min" : ""}`
          : "No sweep has finished on this server yet.";

  return (
    <figure className="hx-fig mt-6 bg-paper-2/80">
      <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-3">
        {cells.map(([k, v]) => (
          <div key={k} className="bg-paper-2 px-4 py-3.5">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">{k}</div>
            <div
              className={`num mt-1.5 text-[22px] font-light tracking-[-0.02em] ${
                k === "Diverged" && t && t.diverged > 0 ? "text-bad" : "text-fg"
              }`}
            >
              {v}
            </div>
          </div>
        ))}
      </div>
      <figcaption className="border-t border-line px-4 py-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">
        {caption}
      </figcaption>
    </figure>
  );
}
