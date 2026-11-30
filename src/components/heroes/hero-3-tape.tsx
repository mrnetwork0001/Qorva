"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

import type { ReplayEvent } from "../../lib/replay-engine";
import { Button, cx } from "../ui";
import { fmt } from "../use-network";
import { Accent, RiseWords } from "./shared";

type BatchEv = Extract<ReplayEvent, { type: "batch" }>;
const ROLLUPS = ["setoff-1", "wicketgate-pay", "vigil-pay-1", "sdiqt-1", "skyproof-1"];

/** Streams a real replay from /api/replay and draws one cell per batch as its root is checked. */
export function useReplay(rollupId: string) {
  const [batches, setBatches] = useState<BatchEv[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [done, setDone] = useState<Extract<ReplayEvent, { type: "done" }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    setBatches([]); setTotal(null); setDone(null); setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/replay?rollup=${rollupId}&max=160`, { signal: ac.signal });
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        const queue: BatchEv[] = [];
        // Drip the cells in so the tape reads as a replay even when the server is fast.
        const drip = setInterval(() => {
          const next = queue.splice(0, 3);
          if (next.length) setBatches((b) => [...b, ...next]);
        }, 45);
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            if (!line.trim()) continue;
            const e = JSON.parse(line) as ReplayEvent;
            if (e.type === "start") setTotal(Math.min(e.batchCount, 160));
            if (e.type === "batch") queue.push(e);
            if (e.type === "done") {
              const wait = setInterval(() => { if (!queue.length) { clearInterval(wait); clearInterval(drip); setDone(e); } }, 60);
            }
            if (e.type === "error") setError(e.message);
          }
        }
      } catch (e) {
        if (!ac.signal.aborted) setError(String(e));
      }
    })();
    return () => ac.abort();
  }, [rollupId]);
  return { batches, total, done, error };
}

function TypedHex({ value, className }: { value: string; className?: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const id = setInterval(() => setN((x) => (x >= value.length ? (clearInterval(id), x) : x + 3)), 16);
    return () => clearInterval(id);
  }, [value]);
  return <span className={className}>{value.slice(0, n)}<span className="text-fg-dim">{value.slice(n).replace(/./g, "·")}</span></span>;
}

export function HeroTape() {
  const [idx, setIdx] = useState(0);
  const rollupId = ROLLUPS[idx];
  const { batches, total, done, error } = useReplay(rollupId);
  const last = batches[batches.length - 1];
  const matched = batches.filter((b) => b.match).length;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const next = useCallback(() => setIdx((i) => (i + 1) % ROLLUPS.length), []);
  useEffect(() => {
    if (done) timer.current = setTimeout(next, 6500);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [done, next]);

  return (
    <section className="relative min-h-[100svh] overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,rgb(255_255_255/0.07),transparent_70%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-line-bold to-transparent" />
      <div className="relative mx-auto flex max-w-[1100px] flex-col items-center px-6 pb-20 pt-20 text-center lg:pt-28">
        <div className="hx-in inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-muted" style={{ "--d": "40ms" } as React.CSSProperties}>
          <span className="h-1.5 w-1.5 rounded-full bg-ok live-dot" /> Replaying a real rollup right now
        </div>
        <h1 className="mt-8 text-[clamp(3rem,7.6vw,7rem)] font-light leading-[0.96] tracking-[-0.045em]">
          <RiseWords text="Don't trust the" start={100} />{" "}
          <span className="hx-rw"><span style={{ "--d": "280ms" } as React.CSSProperties}><Accent>sequencer.</Accent></span></span>
          <br />
          <RiseWords text="Replay it." start={420} className="text-fg-faint" />
        </h1>
        <p className="hx-in mt-8 max-w-[38rem] text-[17px] leading-[1.6] text-fg-muted" style={{ "--d": "620ms" } as React.CSSProperties}>
          Qorva rebuilds any QoreChain rollup from its L1 inbox, re-executes every batch with qledger-v1 and compares
          each state root with the one its sequencer anchored under ML-DSA-87.
        </p>
        <div className="hx-in mt-9 flex flex-wrap justify-center gap-3" style={{ "--d": "740ms" } as React.CSSProperties}>
          <Button href={`/console?view=replay&rollup=${rollupId}`}>
            Replay {rollupId} yourself
          </Button>
          <Button href="/receipt" variant="secondary">Verify a receipt</Button>
        </div>

        <div className="hx-in hx-fig mt-16 w-full bg-paper-2/70 p-6 text-left backdrop-blur" style={{ "--d": "860ms" } as React.CSSProperties}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">
              Fig. 01 · replay of <span className="text-fg">{rollupId}</span> from its L1 inbox
            </div>
            <div className="flex gap-1">
              {ROLLUPS.map((r, i) => (
                <button key={r} onClick={() => setIdx(i)} className={cx("rounded px-2 py-1 font-mono text-[10.5px]", i === idx ? "bg-surface-muted text-fg" : "text-fg-faint hover:text-fg")}>
                  {r}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-5 flex min-h-[64px] flex-wrap content-start gap-[3px]">
            {Array.from({ length: total ?? 60 }).map((_, i) => {
              const b = batches[i];
              return (
                <span
                  key={`${rollupId}-${i}`}
                  className={cx("h-[13px] w-[13px] rounded-[2px]", b ? (b.match ? "hx-cell bg-ok/80" : "hx-cell bg-bad") : "bg-surface-muted")}
                  title={b ? `#${b.batchIndex} ${b.match ? "MATCH" : "DIVERGES"}` : undefined}
                />
              );
            })}
          </div>
          <div className="mt-6 grid gap-3 border-t border-line pt-5 font-mono text-[12px] md:grid-cols-[110px_1fr_auto]">
            <span className="text-fg-faint">L1 anchored</span>
            <span className="truncate text-fg-muted">{last ? <TypedHex value={last.chainStateRoot} /> : "—"}</span>
            <span className="text-fg-faint">{last ? `batch #${last.batchIndex}` : ""}</span>
            <span className="text-fg-faint">Replayed</span>
            <span className="truncate">{last ? <TypedHex value={last.replayedStateRoot} className={last.match ? "text-ok" : "text-bad"} /> : "—"}</span>
            <span className={last?.match ? "text-ok" : "text-bad"}>{last ? (last.match ? "= MATCH" : "≠ DIVERGES") : ""}</span>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-fg-faint">
            <span>
              {error
                ? <span className="text-bad">{error}</span>
                : done
                  ? `${fmt(matched)} of ${fmt(batches.length)} batches reproduced exactly · inbox ranges checked against committed dataHash · ${(done.ms / 1000).toFixed(1)} s`
                  : `${fmt(batches.length)} of ${total === null ? "…" : fmt(total)} batches re-executed…`}
            </span>
            <span className="font-mono text-[10.5px] uppercase tracking-[0.12em]">every cell is a real batch on qorechain-diana</span>
          </div>
        </div>
      </div>
    </section>
  );
}
