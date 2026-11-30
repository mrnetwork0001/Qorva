"use client";

import React from "react";
import type { HealthBoard } from "../../lib/network-health";
import { Skeleton, cx } from "../ui";
import { fmt, timeAgo } from "../use-network";

function Cell({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: "ok" | "bad" | "warn";
}) {
  return (
    <div className="flex flex-col gap-2 bg-paper-2 px-5 py-5 max-md:last:col-span-2">
      <div className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{label}</div>
      <div
        className={cx(
          "num text-[clamp(1.6rem,2.6vw,2.25rem)] font-light leading-none tracking-[-0.03em]",
          tone === "ok" ? "text-ok" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-fg"
        )}
      >
        {value}
      </div>
      {note && <div className="text-[12px] text-fg-faint">{note}</div>}
    </div>
  );
}

export function TotalsStrip({ board }: { board: HealthBoard | null }) {
  const t = board?.totals;
  const sk = <Skeleton className="h-8 w-20" />;
  const allMatched = t && t.batches > 0 && t.matched === t.batches;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-5">
      <Cell label="Rollups" value={t ? fmt(t.rollups) : sk} note="registered on testnet" />
      <Cell
        label="qledger-v1"
        value={t ? fmt(t.qledgerRollups) : sk}
        note={t ? `${fmt(t.rollups - t.qledgerRollups)} custom VM, not replayable` : undefined}
      />
      <Cell
        label="Batches reproduced"
        value={
          t ? (
            <>
              {fmt(t.matched)}
              <span className="text-fg-faint">/{fmt(t.batches)}</span>
            </>
          ) : (
            sk
          )
        }
        tone={allMatched ? "ok" : undefined}
        note={t ? `${fmt(t.rollupsReproduced)} of ${fmt(t.qledgerRollups)} rollups fully reproduced` : undefined}
      />
      <Cell
        label="Diverged"
        value={t ? fmt(t.diverged) : sk}
        tone={t ? (t.diverged > 0 ? "bad" : undefined) : undefined}
        note={
          t
            ? t.diverged > 0
              ? `in ${fmt(t.rollupsDiverged)} rollup${t.rollupsDiverged === 1 ? "" : "s"}`
              : t.skipped > 0
                ? `${fmt(t.skipped)} batches could not be replayed`
                : "batches with a different state root"
            : undefined
        }
      />
      <Cell
        label="Last full sweep"
        value={board ? timeAgo(board.generatedAt) : sk}
        note={board ? `took ${(board.sweepMs / 1000).toFixed(1)} s · ${board.chainId}` : undefined}
      />
    </div>
  );
}
