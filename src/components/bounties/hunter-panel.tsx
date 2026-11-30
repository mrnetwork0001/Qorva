"use client";

import React from "react";
import type { BountyBoard, HunterStatus } from "../../lib/bounties";
import { Pill, Spec, shortHex } from "../ui";
import { fmt, timeAgo } from "../use-network";

const LIMITS: [string, string][] = [
  ["Proof first", "Challenges only when rebuildBatchContext rebuilds the batch from chain and isFraud decides FRAUD, exactly as the chain will."],
  ["Window", "Skips finalized, rejected and removed batches, and any batch with under 30 s of its window left."],
  ["Hourly cap", "At most 3 challenge broadcasts in any rolling hour (HUNTER_MAX_PER_HOUR)."],
  ["Balance floor", "Refuses to send below 2 QOR (HUNTER_MIN_BALANCE_QOR); a challenge costs about 0.2 QOR in gas."],
  ["No double send", "Each attempt is written to its state file before it is broadcast; a restart never re-sends it."],
  ["Dry-run default", "Live only with HUNTER_LIVE=1 and its own QORVA_HUNTER_MNEMONIC; --dry-run always wins."],
];

export function HunterPanel({ board, hunter }: { board: BountyBoard | null; hunter: HunterStatus | null }) {
  const c = hunter?.lastCycle as
    | { watched?: number; withOpenBatches?: number; openBatches?: number; candidates?: number; plans?: number; ms?: number }
    | null
    | undefined;
  return (
    <section className="grid gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-12">
      <div className="bg-paper-2 p-6 lg:col-span-7">
        <div className="kicker">Bounty hunter</div>
        <h2 className="mt-2 text-[18px] font-medium text-fg">Run your own watchtower and claim the bounty.</h2>
        <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-fg-muted">
          Qorva ships a worker that watches every qledger-v1 rollup, replays each batch still inside its challenge window
          from the rollup&apos;s real L1 inbox, and when a settled root does not reproduce, challenges it with its own key.
          It starts in dry-run and logs every decision as a JSON line.
        </p>
        <pre className="mt-5 overflow-x-auto rounded-lg border border-line bg-paper px-4 py-3 font-mono text-[12.5px] leading-relaxed text-fg">
          {`# watch once, send nothing
npx tsx workers/bounty-hunter.mts --once --dry-run

# long-running, live (its own funded key)
HUNTER_LIVE=1 QORVA_HUNTER_MNEMONIC="…" npx tsx workers/bounty-hunter.mts`}
        </pre>
        <dl className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {LIMITS.map(([k, v]) => (
            <div key={k}>
              <dt className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{k}</dt>
              <dd className="mt-1 text-[13px] leading-relaxed text-fg-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="bg-paper-2 p-6 lg:col-span-5">
        <div className="flex items-center justify-between gap-3">
          <div className="kicker">This deployment</div>
          {hunter ? (
            <Pill tone={hunter.mode === "live" ? "ok" : "idle"}>{hunter.mode ?? "unknown"}</Pill>
          ) : (
            <Pill tone="idle">not running here</Pill>
          )}
        </div>
        <div className="mt-4">
          <Spec label="Hunter account">{hunter?.address ? <span className="hex">{shortHex(hunter.address, 12, 6)}</span> : "no key (dry-run)"}</Spec>
          <Spec label="Last sweep">{hunter?.lastCycleAt ? timeAgo(hunter.lastCycleAt) : "—"}</Spec>
          <Spec label="Rollups watched">{c?.watched !== undefined ? fmt(c.watched) : "—"}</Spec>
          <Spec label="Open batches checked">
            {c?.openBatches !== undefined ? `${fmt(c.openBatches)} in ${fmt(c.withOpenBatches ?? 0)} rollups` : "—"}
          </Spec>
          <Spec label="Fraud found (last sweep)">{c?.plans !== undefined ? fmt(c.plans) : "—"}</Spec>
          <Spec label="Challenges sent">{hunter ? fmt(hunter.sent) : "—"}</Spec>
          <Spec label="Upheld on testnet">{board ? fmt(board.totals.challenges) : "—"}</Spec>
        </div>
        <p className="mt-4 text-[12px] leading-relaxed text-fg-faint">
          Status comes from the hunter&apos;s state file, which holds no keys. Rewards on this page are read only from the
          chain, never from the hunter.
        </p>
      </div>
    </section>
  );
}
