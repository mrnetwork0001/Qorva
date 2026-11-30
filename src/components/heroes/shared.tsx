"use client";

import React, { useEffect, useState } from "react";
import { Instrument_Serif } from "next/font/google";
import { cx } from "../ui";
import { useOverview } from "../use-network";

/** The italic serif used for one accent word per headline. */
export const serif = Instrument_Serif({ weight: "400", style: ["italic"], subsets: ["latin"], display: "swap" });

/** Words rise out of their own line masks, staggered (Truvian-style). */
export function RiseWords({ text, start = 0, step = 55, className }: { text: string; start?: number; step?: number; className?: string }) {
  return (
    <>
      {text.split(" ").map((w, i) => (
        <React.Fragment key={i}>
          {i > 0 && " "}
          <span className={cx("hx-rw", className)}>
            <span style={{ "--d": `${start + i * step}ms` } as React.CSSProperties}>{w}</span>
          </span>
        </React.Fragment>
      ))}
    </>
  );
}

/** Words arrive out of a blur, staggered (Solum-style). */
export function BlurWords({ text, start = 0, step = 70, className }: { text: string; start?: number; step?: number; className?: string }) {
  return (
    <>
      {text.split(" ").map((w, i) => (
        <React.Fragment key={i}>
          {i > 0 && " "}
          <span className={cx("hx-blur", className)} style={{ "--d": `${start + i * step}ms` } as React.CSSProperties}>
            {w}
          </span>
        </React.Fragment>
      ))}
    </>
  );
}

export function Accent({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cx(serif.className, "font-normal tracking-[-0.01em]", className)}>{children}</span>;
}

export interface RollupLite {
  rollupId: string;
  executionVm: string;
  batchCount: number;
  anchorStatus: string;
  latestBatch: { batchIndex: number; stateRoot: string; txCount: number } | null;
}

/** Real rollups from the shared testnet overview. */
export function useRollups() {
  const { data, loading, error } = useOverview();
  const rollups = ((data?.rollups ?? []) as unknown as RollupLite[]).filter(Boolean);
  return { rollups, loading, error, height: data?.network?.consensusHeight as number | undefined };
}

export interface ReceiptResult {
  ok: boolean;
  receipt?: {
    rollupId: string;
    batchIndex: number;
    stateRoot: string;
    creator: string;
    algorithm: string;
    pqcSignature: string;
    mainChainHeight: number;
    anchoredAt: number;
    chainId?: string;
  };
  verification?: { valid: boolean; checks: Record<string, boolean>; signBytesVersion?: string };
  error?: string;
}

/** The latest anchored batch of a busy rollup, built into a settlement receipt and verified against the chain. */
export function useLiveReceipt(prefer = ["setoff-1", "vigil-pay-1", "wicketgate-pay"]) {
  const { rollups } = useRollups();
  const [res, setRes] = useState<ReceiptResult | null>(null);
  useEffect(() => {
    if (!rollups.length || res) return;
    const pick =
      prefer.map((id) => rollups.find((r) => r.rollupId === id && r.latestBatch && r.anchorStatus === "verified")).find(Boolean) ??
      rollups.find((r) => r.latestBatch && r.anchorStatus === "verified");
    if (!pick?.latestBatch) return;
    fetch(`/api/receipt?rollup=${pick.rollupId}&batch=${pick.latestBatch.batchIndex}`, { cache: "no-store" })
      .then((r) => r.json())
      .then(setRes)
      .catch((e) => setRes({ ok: false, error: String(e) }));
  }, [rollups, res, prefer]);
  return res;
}

export const HERO_OPTIONS = [
  { id: "1", name: "Evidence field", from: "Truvian", note: "Live grid canvas behind the page and a receipt that prints itself." },
  { id: "2", name: "Strata", from: "Solum", note: "Every settled batch on the testnet as a grain, layered by how far it is proven." },
  { id: "3", name: "Replay tape", from: "Both", note: "Centered and cinematic: a real rollup replays under the headline." },
  { id: "4", name: "Lattice", from: "Both", note: "A post-quantum lattice that flashes on every L1 block, with a CLI that types real output." },
] as const;
