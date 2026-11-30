"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect } from "react";
import { Activity, Atom, Bell, BookOpen, Trophy, Bug, FileCheck2, Gauge, GitFork, Layers, LogOut, Mail, Radio, ShieldCheck, Split, Wallet } from "lucide-react";
import { PulsePill, QorvaMark } from "../chrome";
import { useOverview } from "../use-network";
import { ReplayView } from "./replay-view";
import { SequencerView } from "./sequencer-view";
import { TestnetView } from "./testnet-view";
import { HygieneView } from "../pqc/hygiene-view";
import { DebuggerView } from "./debugger-view";
import { WatchtowerView } from "./watchtower-view";
import { ConsoleSidebar, type Counts, type SideGroup, type SideItem } from "./sidebar";
import { BottomBar, MoreView, TodayView, type PhoneTab } from "./mobile-shell";
import { AccountView } from "../wallet/account-view";
import { InboxView } from "../inbox/inbox-view";
import { WhatIfView } from "./whatif-view";
import { ReliabilityView } from "./reliability-view";
import { ExitsView } from "./exits-view";
import { NetworkGuard, WalletChip } from "../wallet/wallet-ui";

type DeskView = "replay" | "debugger" | "watchtower" | "hygiene" | "sequencer" | "testnet" | "account" | "inbox" | "whatif" | "reliability" | "exits";
/** `today` and `more` exist on phones only; a wide window shows Replay for them. */
type View = DeskView | "today" | "more";

const DESK: DeskView[] = ["replay", "debugger", "watchtower", "hygiene", "sequencer", "testnet", "account", "inbox", "whatif", "reliability", "exits"];
const ALL: View[] = [...DESK, "today", "more"];

const LABEL: Record<View, string> = {
  replay: "Replay",
  debugger: "Debugger",
  watchtower: "Watchtower",
  hygiene: "PQC hygiene",
  sequencer: "Sequencer sandbox",
  testnet: "Testnet rollup",
  account: "My account",
  inbox: "Inbox",
  whatif: "What-if",
  reliability: "Reliability",
  exits: "Exits",
  today: "Today",
  more: "More",
};

const ITEMS: SideItem[] = [
  { id: "replay", label: "Replay", icon: GitFork },
  { id: "debugger", label: "Debugger", icon: Bug },
  { id: "whatif", label: "What-if", icon: Split },
  { id: "receipts", label: "Receipts", icon: FileCheck2, href: "/receipt" },
  { id: "watchtower", label: "Watchtower", icon: ShieldCheck },
  { id: "hygiene", label: "PQC hygiene", icon: Atom },
  { id: "reliability", label: "Reliability", icon: Gauge },
  { id: "network", label: "Network board", icon: Activity, href: "/network" },
  { id: "alerts", label: "Alerts", icon: Bell, href: "/alerts" },
  { id: "bounties", label: "Bounties", icon: Trophy, href: "/bounties" },
  { id: "sequencer", label: "Sequencer sandbox", icon: Layers },
  { id: "testnet", label: "Testnet rollup", icon: Radio },
  { id: "account", label: "My account", icon: Wallet },
  { id: "exits", label: "Exits", icon: LogOut },
  { id: "inbox", label: "Inbox", icon: Mail },
  { id: "docs", label: "Docs", icon: BookOpen, href: "/docs" },
];

// Ordered the way a session runs: check a rollup, watch the network, then build on QoreChain.
const GROUPS: SideGroup[] = [
  { label: "Verify", ids: ["replay", "debugger", "whatif", "receipts"] },
  { label: "Watch", ids: ["watchtower", "hygiene", "reliability", "network", "alerts", "bounties"] },
  { label: "Build", ids: ["sequencer", "testnet"] },
  { label: "You", ids: ["account", "exits", "inbox"] },
  { label: "Learn", ids: ["docs"] },
];

const MORE_TOOLS = [
  { id: "hygiene", label: "PQC hygiene", line: "Post-quantum score for every rollup, with evidence.", icon: Atom },
  { id: "receipts", label: "Verify a receipt", line: "Check a settlement receipt against the chain.", icon: FileCheck2, href: "/receipt" },
  { id: "network", label: "Network board", line: "Every rollup re-executed, batch by batch.", icon: Activity, href: "/network" },
  { id: "testnet", label: "Testnet rollup", line: "qorva-l2 on diana and its drills.", icon: Radio },
  { id: "sequencer", label: "Sequencer sandbox", line: "A local qledger-v1 node; nothing is posted.", icon: Layers },
  { id: "exits", label: "Exits", line: "Withdrawals owed to you on any rollup; claim in one signature.", icon: LogOut },
  { id: "inbox", label: "Inbox", line: "Messages sealed with ML-KEM-1024, opened only by you.", icon: Mail },
  { id: "reliability", label: "Reliability", line: "Cadence, anchoring, finality and liveness per rollup.", icon: Gauge },
  { id: "whatif", label: "What-if", line: "Fork a rollup, add hypothetical entries, see the root.", icon: Split },
  { id: "alerts", label: "Alerts", line: "Telegram or signed webhooks when a rollup misbehaves.", icon: Bell, href: "/alerts" },
  { id: "bounties", label: "Bounties", line: "Every upheld fraud challenge, and who earned the bond.", icon: Trophy, href: "/bounties" },
];

export function Console() {
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get("view");
  const view: View = ALL.includes(raw as View) ? (raw as View) : "replay";
  const deskView: DeskView = view === "today" || view === "more" ? "replay" : view;
  const batchParam = params.get("batch");
  const batch = batchParam !== null && /^\d{1,9}$/.test(batchParam) ? Number(batchParam) : undefined;
  const rollup = params.get("rollup") ?? undefined;
  const { data } = useOverview();
  const unanchored = (data?.rollups ?? []).filter((r) => r.anchorStatus === "unanchored").length;
  const counts: Counts = unanchored ? { watchtower: { alarm: unanchored, alarmLabel: "unanchored" } } : {};

  const go = useCallback(
    (v: string, r?: string) => {
      const q = new URLSearchParams({ view: v });
      if (r) q.set("rollup", r);
      router.push(`/console?${q.toString()}`, { scroll: false });
      window.scrollTo({ top: 0 });
    },
    [router]
  );

  // Phones open on Today, decided after mount (never during render) and only without a deep link.
  useEffect(() => {
    if (!raw && window.matchMedia("(max-width: 900px)").matches) router.replace("/console?view=today", { scroll: false });
  }, [raw, router]);

  const phoneOnly = view === "today" || view === "more";

  return (
    <div className="flex min-h-screen">
      <ConsoleSidebar items={ITEMS} groups={GROUPS} active={deskView} onSelect={(id) => go(id)} counts={counts} />

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-line bg-paper/85 px-4 backdrop-blur-md min-[901px]:h-16 min-[901px]:px-8">
          <Link href="/" aria-label="Qorva home" className="flex items-center gap-2.5 min-[901px]:hidden">
            <QorvaMark />
            <span className="text-[15px] font-medium">Qorva</span>
          </Link>
          <div className="hidden items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint min-[901px]:flex">
            <span>qorechain-diana</span>
            <span className="text-fg-dim">/</span>
            <span className="text-fg-muted">{LABEL[deskView]}</span>
            {rollup && (
              <>
                <span className="text-fg-dim">/</span>
                <span className="normal-case tracking-normal text-fg">{rollup}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <span className="min-[901px]:hidden">
              <WalletChip compact />
            </span>
            <PulsePill compact labeled />
          </div>
        </header>

        <main className="mx-auto max-w-[calc(50%+640px)] px-4 pb-28 pt-6 min-[901px]:px-8 min-[901px]:pb-12 min-[901px]:pt-10">
          {/* Only while QoreX is on mainnet: Qorva runs on the testnet and QoreX cannot be switched by a site. */}
          <div className="mb-6 empty:hidden">
            <NetworkGuard />
          </div>

          {/* Phone-only screens */}
          {view === "today" && (
            <div className="min-[901px]:hidden">
              <TodayView go={go} />
            </div>
          )}
          {view === "more" && (
            <div className="min-[901px]:hidden">
              <MoreView go={go} tools={MORE_TOOLS} />
            </div>
          )}

          {/* The same tool views on every width (hidden on phones while Today or More is open) */}
          <div className={phoneOnly ? "max-[900px]:hidden" : ""}>
            {deskView === "replay" && <ReplayView key={rollup ?? "replay"} initialRollup={rollup} />}
            {deskView === "debugger" && (
              <DebuggerView
                key="debugger"
                initialRollup={rollup}
                initialBatch={batch}
                onSelect={(r, b) =>
                  router.replace(`/console?view=debugger&rollup=${r}${b === null ? "" : `&batch=${b}`}`, { scroll: false })
                }
              />
            )}
            {deskView === "watchtower" && (
              <WatchtowerView key={rollup ?? "wt"} initialRollup={rollup} onReplay={(id) => go("replay", id)} />
            )}
            {deskView === "hygiene" && <HygieneView key={rollup ?? "hy"} initialRollup={rollup} />}
            {deskView === "sequencer" && <SequencerView />}
            {deskView === "testnet" && <TestnetView onReplay={(id) => go("replay", id)} />}
            {deskView === "account" && <AccountView />}
            {deskView === "inbox" && <InboxView />}
            {deskView === "exits" && <ExitsView />}
            {deskView === "reliability" && <ReliabilityView key={rollup ?? "rel"} initialRollup={rollup} />}
            {deskView === "whatif" && <WhatIfView key={rollup ?? "wi"} initialRollup={rollup} />}
          </div>
        </main>
      </div>

      <BottomBar
        active={view === "hygiene" || view === "sequencer" || view === "testnet" || view === "account" || view === "inbox" || view === "whatif" || view === "reliability" || view === "exits" ? "more" : view}
        onChange={(t: PhoneTab) => go(t)}
        alarm={unanchored || undefined}
      />
    </div>
  );
}
