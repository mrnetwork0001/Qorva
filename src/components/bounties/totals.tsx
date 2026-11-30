"use client";

import React from "react";
import type { BountyBoard } from "../../lib/bounties";
import { Skeleton } from "../ui";
import { fmt } from "../use-network";
import { qor } from "./format";

function Cell({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 bg-paper-2 px-5 py-5 max-md:last:col-span-2">
      <div className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{label}</div>
      <div className="num text-[clamp(1.6rem,2.6vw,2.25rem)] font-light leading-none tracking-[-0.03em] text-fg">{value}</div>
      {note && <div className="text-[12px] text-fg-faint">{note}</div>}
    </div>
  );
}

export function BountyTotalsStrip({ board }: { board: BountyBoard | null }) {
  const t = board?.totals;
  const sk = <Skeleton className="h-8 w-20" />;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-5">
      <Cell
        label="Upheld challenges"
        value={t ? fmt(t.challenges) : sk}
        note={t ? `on ${fmt(t.rollups)} rollup${t.rollups === 1 ? "" : "s"}` : undefined}
      />
      <Cell
        label="Bonds slashed"
        value={t ? qor(t.slashedUqor, 0) : sk}
        note={t ? `QOR from ${fmt(t.submittersSlashed)} submitter${t.submittersSlashed === 1 ? "" : "s"}` : undefined}
      />
      <Cell label="Paid to challengers" value={t ? qor(t.rewardUqor, 0) : sk} note={t ? "QOR, 50% of each slash" : undefined} />
      <Cell label="Burned" value={t ? qor(t.burnedUqor, 0) : sk} note={t ? "QOR, the other 50%" : undefined} />
      <Cell
        label="Challengers"
        value={t ? fmt(t.challengers) : sk}
        note={t ? `paid ${qor(t.feesUqor)} QOR in challenge fees` : undefined}
      />
    </div>
  );
}
