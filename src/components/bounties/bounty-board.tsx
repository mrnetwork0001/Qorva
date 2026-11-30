"use client";

import React from "react";
import { HeroBand } from "../hero-band";
import { Button, Headline, Kicker, Pill } from "../ui";
import { timeAgo } from "../use-network";
import { useBountyBoard } from "./use-bounty-board";
import { BountyTotalsStrip } from "./totals";
import { Leaderboard } from "./leaderboard";
import { ChallengesTable } from "./challenges-table";
import { HunterPanel } from "./hunter-panel";

export function BountyBoard() {
  const { data, error, loading, reload } = useBountyBoard(60_000);
  const board = data?.board ?? null;

  return (
    <div className="mx-auto max-w-page px-6 pb-12 pt-14">
      <HeroBand src="/images/featured.webp">
        <Kicker index="B">Bounties</Kicker>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
          <Headline
            as="h1"
            size="l"
            lead="Slashes and rewards."
            muted="Every fraud proof the chain upheld."
            className="max-w-3xl"
          />
          <div className="flex items-center gap-3">
            {error && !board ? (
              <Pill tone="bad" title={error}>
                Unavailable
              </Pill>
            ) : board ? (
              <Pill tone={data?.stale ? "idle" : "ok"} live={!data?.stale} title={`Read from chain ${board.generatedAt}`}>
                {data?.stale ? "Stale" : "Verified on chain"} · {timeAgo(board.generatedAt)}
              </Pill>
            ) : (
              <Pill tone="checking" live>
                Reading chain
              </Pill>
            )}
            <Button variant="secondary" size="sm" onClick={reload} disabled={loading} className="whitespace-nowrap">
              {loading ? "Reading…" : "Re-read chain"}
            </Button>
          </div>
        </div>
        <p className="body-l mt-5 max-w-3xl text-pretty">
          On QoreChain a qledger-v1 batch that does not re-execute to the root it published can be challenged by anyone
          while its window is open. The chain re-runs the fraud proof itself; if it holds, the batch is removed, the
          submitter&apos;s 1,000 QOR bond is slashed, half is burned and half goes to the challenger. This page lists every
          challenge the testnet upheld, straight from its <span className="font-mono text-[0.9em]">rdk_fraud_upheld</span>{" "}
          events.
        </p>
      </HeroBand>

      <div className="mt-10">
        <BountyTotalsStrip board={board} />
      </div>

      {error && !board && (
        <div className="mt-6 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">
          Could not read the chain: {error}
        </div>
      )}

      <section className="mt-6 overflow-hidden rounded-xl border border-line bg-paper-2">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <div className="kicker">Leaderboard</div>
            <h2 className="mt-1 text-[14px] font-medium text-fg">Challengers by rewards earned</h2>
          </div>
          <span className="font-mono text-[11px] text-fg-faint">net = rewards − challenge tx fees</span>
        </header>
        <Leaderboard rows={board?.leaderboard ?? null} loading={loading && !board} />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <section className="overflow-hidden rounded-xl border border-line bg-paper-2 lg:col-span-12">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <div className="kicker">Upheld challenges</div>
              <h2 className="mt-1 text-[14px] font-medium text-fg">Every slash, newest first</h2>
            </div>
            <span className="font-mono text-[11px] text-fg-faint">
              source · {board ? board.query : "rdk_fraud_upheld"} · {board?.chainId ?? "qorechain-diana"}
              {data?.source === "disk" && " · restored from last read"}
            </span>
          </header>
          <ChallengesTable rows={board?.challenges ?? null} loading={loading && !board} />
        </section>
      </div>

      <div className="mt-10">
        <HunterPanel board={board} hunter={data?.hunter ?? null} />
      </div>
    </div>
  );
}
