"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useCallback } from "react";
import { Activity, ArrowLeft, Atom, Bug, GitFork, Layers, Radio, ShieldCheck } from "lucide-react";
import { PulsePill, QorvaMark } from "../chrome";
import { cx } from "../ui";
import { ReplayView } from "./replay-view";
import { SequencerView } from "./sequencer-view";
import { TestnetView } from "./testnet-view";
import { HygieneView } from "../pqc/hygiene-view";
import { DebuggerView } from "./debugger-view";
import { WatchtowerView } from "./watchtower-view";

type View = "replay" | "debugger" | "watchtower" | "hygiene" | "sequencer" | "testnet";

const NAV: { id: View; n: string; label: string; sub: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "replay", n: "01", label: "Replay", sub: "Fork any rollup", icon: GitFork },
  { id: "debugger", n: "02", label: "Debugger", sub: "Step through a batch", icon: Bug },
  { id: "watchtower", n: "03", label: "Watchtower", sub: "Dual-lane audit", icon: ShieldCheck },
  { id: "hygiene", n: "04", label: "PQC hygiene", sub: "Score every rollup", icon: Atom },
  { id: "sequencer", n: "05", label: "Sequencer", sub: "Local sandbox", icon: Layers },
  { id: "testnet", n: "06", label: "Testnet rollup", sub: "qorva-l2 on diana", icon: Radio },
];

export function Console() {
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get("view");
  const VIEWS: View[] = ["replay", "debugger", "watchtower", "hygiene", "sequencer", "testnet"];
  const view: View = VIEWS.includes(raw as View) ? (raw as View) : "replay";
  const batchParam = params.get("batch");
  const batch = batchParam !== null && /^\d{1,9}$/.test(batchParam) ? Number(batchParam) : undefined;
  const rollup = params.get("rollup") ?? undefined;

  const go = useCallback(
    (v: View, r?: string) => {
      const q = new URLSearchParams({ view: v });
      if (r) q.set("rollup", r);
      router.push(`/console?${q.toString()}`, { scroll: false });
    },
    [router]
  );

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-line bg-paper-2/80 backdrop-blur-md lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-line px-5">
          <Link href="/" aria-label="Qorva home" className="flex items-center gap-2.5 text-fg transition-opacity hover:opacity-75">
            <QorvaMark />
            <span className="text-[15px] font-medium">Qorva</span>
          </Link>
          <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.1em] text-fg-faint">console</span>
        </div>
        <nav className="flex-1 space-y-0.5 p-3">
          {NAV.map((n) => {
            const active = view === n.id;
            const Icon = n.icon;
            return (
              <button
                key={n.id}
                onClick={() => go(n.id)}
                className={cx(
                  "flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors",
                  active ? "bg-surface-muted text-fg" : "text-fg-muted hover:bg-surface hover:text-fg"
                )}
              >
                <Icon className={cx("h-4 w-4", active ? "text-fg" : "text-fg-faint")} />
                <span className="flex-1">
                  <span className="block text-[13.5px]">{n.label}</span>
                  <span className="block text-[11.5px] text-fg-faint">{n.sub}</span>
                </span>
                <span className="font-mono text-[10px] text-fg-faint">{n.n}</span>
              </button>
            );
          })}
        </nav>
        <div className="space-y-3 border-t border-line p-4">
          <PulsePill compact />
          <Link href="/network" className="flex items-center gap-1.5 text-[12.5px] text-fg-faint hover:text-fg">
            <Activity className="h-3.5 w-3.5" /> Network health board
          </Link>
          <Link href="/" className="flex items-center gap-1.5 text-[12.5px] text-fg-faint hover:text-fg">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to site
          </Link>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-line bg-paper/85 px-6 backdrop-blur-md">
          <div className="flex items-center gap-3 lg:hidden">
            <Link href="/">
              <QorvaMark />
            </Link>
            <div className="flex gap-1">
              {NAV.map((n) => (
                <button
                  key={n.id}
                  onClick={() => go(n.id)}
                  className={cx(
                    "rounded px-2.5 py-1 text-[12.5px]",
                    view === n.id ? "bg-surface-muted text-fg" : "text-fg-muted"
                  )}
                >
                  {n.label}
                </button>
              ))}
            </div>
          </div>
          <div className="hidden items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint lg:flex">
            <span>qorechain-diana</span>
            <span className="text-fg-dim">/</span>
            <span className="text-fg-muted">{NAV.find((n) => n.id === view)?.label}</span>
            {rollup && (
              <>
                <span className="text-fg-dim">/</span>
                <span className="normal-case tracking-normal text-fg">{rollup}</span>
              </>
            )}
          </div>
          <div className="lg:hidden">
            <PulsePill compact />
          </div>
        </header>
        <main className="mx-auto max-w-[calc(50%+640px)] px-6 py-10">
          {view === "replay" && <ReplayView key={rollup ?? "replay"} initialRollup={rollup} />}
          {view === "watchtower" && (
            <WatchtowerView key={rollup ?? "wt"} initialRollup={rollup} onReplay={(id) => go("replay", id)} />
          )}
          {view === "sequencer" && <SequencerView />}
          {view === "debugger" && (
            <DebuggerView
              key="debugger"
              initialRollup={rollup}
              initialBatch={batch}
              onSelect={(r, b) =>
                router.replace(`/console?view=debugger&rollup=${r}${b === null ? "" : `&batch=${b}`}`, { scroll: false })
              }
            />
          )}
          {view === "hygiene" && <HygieneView key={rollup ?? "hy"} initialRollup={rollup} />}
          {view === "testnet" && <TestnetView onReplay={(id) => go("replay", id)} />}
        </main>
      </div>
    </div>
  );
}
