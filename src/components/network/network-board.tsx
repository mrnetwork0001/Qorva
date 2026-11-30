"use client";

import { HeroBand } from "../hero-band";
import React, { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, Headline, Kicker, Pill, cx } from "../ui";
import { fmt, timeAgo } from "../use-network";
import { TotalsStrip } from "./totals-strip";
import { HealthTable } from "./health-table";
import { BadgeBox } from "./badge-box";
import { badgeMarkdown, useBaseUrl, useHealthBoard } from "./use-health-board";

function BoardStatus({
  generatedAt,
  refreshing,
  stale,
  progress,
  error,
}: {
  generatedAt?: string;
  refreshing: boolean;
  stale: boolean;
  progress: { done: number; total: number } | null;
  error: string | null;
}) {
  if (error && !generatedAt) return <Pill tone="bad" title={error}>Board unavailable</Pill>;
  if (refreshing)
    return (
      <Pill tone="checking" live>
        Replaying{progress ? ` ${progress.done}/${progress.total}` : "…"}
      </Pill>
    );
  if (!generatedAt) return <Pill tone="checking">Checking</Pill>;
  return (
    <Pill tone={stale ? "idle" : "ok"} live={!stale} title={`Last full sweep ${generatedAt}`}>
      {stale ? "Stale" : "Live"} · swept {timeAgo(generatedAt)}
    </Pill>
  );
}

export function NetworkBoard() {
  const { data, error, loading, reload } = useHealthBoard(60_000);
  const base = useBaseUrl();
  const [picked, setPicked] = useState<string | null>(null);
  const board = data?.board ?? null;

  const replayableIds = useMemo(
    () =>
      (board?.rollups ?? [])
        .filter((r) => r.replayable && (r.batchCount ?? 0) > 0)
        // Best example first: fully reproduced with a valid receipt, then by batch count.
        .sort(
          (a, b) =>
            Number(b.verdict === "reproduced" && b.receipt?.status === "valid") -
              Number(a.verdict === "reproduced" && a.receipt?.status === "valid") ||
            (b.batchCount ?? 0) - (a.batchCount ?? 0)
        )
        .map((r) => r.rollupId),
    [board]
  );
  const diverged = board?.rollups.filter((r) => r.verdict === "diverged") ?? [];
  const firstSweep = !board && (data?.refreshing || loading);

  return (
    <div className="mx-auto max-w-page px-6 pb-12 pt-14">
      <HeroBand src="/images/network.webp" imageClassName="object-bottom">
      <Kicker index="N">Network health</Kicker>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
        <Headline
          as="h1"
          size="l"
          lead="Every rollup on QoreChain, re-executed."
          muted="Batch by batch."
          className="max-w-3xl"
        />
        <div className="flex items-center gap-3">
          <BoardStatus
            generatedAt={board?.generatedAt}
            refreshing={!!data?.refreshing}
            stale={!!data?.stale}
            progress={data?.progress ?? null}
            error={error}
          />
          <Button variant="secondary" size="sm" onClick={reload} disabled={!!data?.refreshing || loading}>
            <RefreshCw className={cx("h-3.5 w-3.5", (data?.refreshing || loading) && "animate-spin")} /> Re-run sweep
          </Button>
        </div>
      </div>
      <p className="body-l mt-5 max-w-3xl text-pretty">
        Qorva pulls each qledger-v1 rollup&apos;s real L1 inbox, re-executes it with the same rules QoreChain uses for
        fraud proofs, and compares every state root with the one the sequencer settled. It also rebuilds and verifies the
        latest batch&apos;s post-quantum settlement receipt. Rollups on a custom VM are listed but cannot be replayed.
      </p>

      </HeroBand>

      <div className="mt-10">
        <TotalsStrip board={board} />
      </div>

      {diverged.length > 0 && (
        <div className="mt-6 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">
          {diverged.map((r) => (
            <div key={r.rollupId}>
              <span className="font-medium">{r.rollupId}</span> diverged at batch {r.divergedBatches.join(", ")} —{" "}
              {fmt(r.diverged)} of {fmt(r.batchCount)} settled batches re-execute to a different state root.
            </div>
          ))}
        </div>
      )}

      <section className="mt-6 overflow-hidden rounded-xl border border-line bg-paper-2">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 font-mono text-[11px] text-fg-faint">
          <span>
            source · x/rdk inbox + batches · {board?.chainId ?? "qorechain-diana"}
            {data?.source === "disk" && " · restored from last sweep"}
          </span>
          <span>auto-refreshes every 60 s · full sweep every 5 min</span>
        </div>

        {error && !board ? (
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-8">
            <div>
              <Pill tone="bad">Health board unavailable</Pill>
              <p className="mt-3 max-w-lg text-[13px] text-fg-faint">{error}</p>
            </div>
            <button onClick={reload} className="text-[13px] text-fg-muted underline underline-offset-4 hover:text-fg">
              Try again
            </button>
          </div>
        ) : (
          <>
            {firstSweep && (
              <div className="border-b border-line px-4 py-3 text-[13px] text-fg-muted">
                First sweep in progress — replaying every qledger-v1 rollup from genesis
                {data?.progress ? ` (${data.progress.done} of ${data.progress.total} rollups checked)` : ""}. This takes
                under a minute; results are kept for later visits.
              </div>
            )}
            <HealthTable
              rows={board?.rollups ?? null}
              loading={loading || !!firstSweep}
              badgeMarkdown={(id) => badgeMarkdown(base, id)}
              onPickBadge={setPicked}
            />
          </>
        )}
      </section>

      <div className="mt-10">
        <BadgeBox base={base} rollupIds={replayableIds} selected={picked} onSelect={setPicked} />
      </div>
    </div>
  );
}
