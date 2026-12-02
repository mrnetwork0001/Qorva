"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { BookOpen, Bug, ChevronRight, Ellipsis, Eye, GitFork, House, RefreshCw, Scale, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import { PulsePill, QorvaMark } from "../chrome";
import { cx } from "../ui";
import { fmt, useOverview } from "../use-network";
import type { Icon } from "./sidebar";
import { shortAddr, useQorex } from "../wallet/wallet";

/* Phone shell for the console (≤ 900px): bottom bar, a Today screen that answers "what now?",
   and a More screen of plain rows. Desktop never renders these. */

export type PhoneTab = "today" | "replay" | "debugger" | "watchtower" | "more";

const BAR: { id: PhoneTab; label: string; icon: Icon }[] = [
  { id: "today", label: "Today", icon: House },
  { id: "replay", label: "Replay", icon: GitFork },
  { id: "debugger", label: "Debug", icon: Bug },
  { id: "watchtower", label: "Watch", icon: ShieldCheck },
  { id: "more", label: "More", icon: Ellipsis },
];

export function BottomBar({ active, onChange, alarm }: { active: string; onChange: (t: PhoneTab) => void; alarm?: number }) {
  return (
    <nav
      aria-label="Console"
      className="fixed inset-x-0 bottom-0 z-[45] grid grid-cols-5 border-t border-line bg-paper/90 backdrop-blur-md min-[901px]:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      {BAR.map((b) => {
        const on = active === b.id;
        return (
          <button
            key={b.id}
            onClick={() => onChange(b.id)}
            aria-current={on ? "page" : undefined}
            className={cx(
              "relative flex flex-col items-center gap-1 px-1 pb-2.5 pt-3 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors",
              on ? "text-fg" : "text-fg-faint"
            )}
          >
            <span className={cx("absolute -top-px left-[24%] right-[24%] h-[3px] bg-fg transition-transform", on ? "scale-x-100" : "scale-x-0")} />
            <span className="relative">
              <b.icon className="h-6 w-6" />
              {b.id === "watchtower" && !!alarm && (
                <span className="absolute -right-2.5 -top-1.5 min-w-[18px] rounded-full bg-bad px-1 text-center text-[10px] font-semibold leading-[18px] text-paper">
                  {alarm}
                </span>
              )}
            </span>
            {b.label}
          </button>
        );
      })}
    </nav>
  );
}

function Row({
  icon: I,
  title,
  line,
  href,
  onClick,
  tone,
}: {
  icon: Icon;
  title: string;
  line: string;
  href?: string;
  onClick?: () => void;
  tone?: "ok" | "bad";
}) {
  const inner = (
    <>
      <span
        className={cx(
          "grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full border",
          tone === "bad" ? "border-bad/40 text-bad" : tone === "ok" ? "border-ok/40 text-ok" : "border-line-strong text-fg-muted"
        )}
      >
        <I className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] text-fg">{title}</span>
        <span className="block truncate text-[13px] text-fg-faint">{line}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-fg-faint" />
    </>
  );
  const cls = "flex min-h-[68px] w-full items-center gap-3.5 px-4 py-3 text-left transition-colors active:bg-surface";
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <button onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-paper-2/80">{children}</div>;
}

function Pill({ children, onClick, href, solid }: { children: React.ReactNode; onClick?: () => void; href?: string; solid?: boolean }) {
  const cls = cx(
    "inline-flex min-h-[46px] items-center justify-center rounded-full px-5 text-[14.5px] font-medium transition-transform active:scale-[0.97]",
    solid ? "bg-fg text-paper" : "border border-line-strong text-fg"
  );
  return href ? (
    <Link href={href} className={cls}>
      {children}
    </Link>
  ) : (
    <button onClick={onClick} className={cls}>
      {children}
    </button>
  );
}

/** Today: one action card chosen by a priority ladder, then the busiest rollups as rows. */
export function TodayView({ go }: { go: (view: string, rollup?: string) => void }) {
  const { data, error, loading, reload } = useOverview();
  const [hello, setHello] = useState({ date: "", greet: "Hello" });
  useEffect(() => {
    const d = new Date();
    const h = d.getHours();
    setHello({
      date: d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }),
      greet: h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening",
    });
  }, []);

  const rollups = data?.rollups ?? [];
  const withBatches = rollups.filter((r) => r.latestBatch);
  const unanchored = withBatches.filter((r) => r.anchorStatus === "unanchored");
  const recent = [...withBatches].sort((a, b) => (b.latestBatch?.submittedAt ?? 0) - (a.latestBatch?.submittedAt ?? 0)).slice(0, 4);
  const status = error
    ? "The testnet is not answering right now."
    : loading && !data
      ? "Reading QoreChain testnet…"
      : unanchored.length
        ? `${unanchored.length} rollup${unanchored.length > 1 ? "s have" : " has"} a latest batch with no ML-DSA-87 anchor.`
        : `All ${withBatches.length} active rollups have an anchored latest batch.`;

  return (
    <div className="space-y-6 pb-4">
      <header className="flex items-start justify-between gap-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">{hello.date || " "}</div>
          <h1 className="mt-2 text-[32px] font-light leading-[1.05] tracking-[-0.03em]">{hello.greet}.</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-fg-muted">{status}</p>
        </div>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-line-strong">
          <QorvaMark />
        </span>
      </header>

      {/* The one thing to do now */}
      {error ? (
        <ActionCard tone="bad" title="Testnet unreachable" body={error}>
          <Pill solid onClick={reload}>
            <RefreshCw className="mr-2 h-4 w-4" /> Try again
          </Pill>
        </ActionCard>
      ) : !data ? (
        <div className="h-[168px] animate-pulse rounded-2xl border border-line bg-paper-2/80" />
      ) : unanchored.length ? (
        <ActionCard
          tone="bad"
          title={`Audit ${unanchored[0].rollupId}`}
          body={`Batch #${unanchored[0].latestBatch?.batchIndex} has no ML-DSA-87 anchor on QoreChain, so no settlement receipt can prove it.`}
        >
          <Pill solid onClick={() => go("watchtower", unanchored[0].rollupId)}>
            Audit it now
          </Pill>
          {unanchored.length > 1 && <Pill onClick={() => go("watchtower")}>See all {unanchored.length}</Pill>}
        </ActionCard>
      ) : (
        <ActionCard tone="ok" title="Every latest batch is anchored" body="Replay a rollup to check its state roots too.">
          <Pill onClick={() => go("replay")}>Replay a rollup</Pill>
        </ActionCard>
      )}

      {recent.length > 0 && (
        <section>
          <div className="mb-2.5 flex items-baseline justify-between px-1">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">Most recent batches</h2>
            <button onClick={() => go("watchtower")} className="text-[13px] text-fg-muted">
              See all
            </button>
          </div>
          <List>
            {recent.map((r) => (
              <Row
                key={r.rollupId}
                icon={r.anchorStatus === "unanchored" ? ShieldAlert : ShieldCheck}
                tone={r.anchorStatus === "unanchored" ? "bad" : r.anchorStatus === "verified" ? "ok" : undefined}
                title={r.rollupId}
                line={`${fmt(r.batchCount)} batches · ${r.anchorStatus === "verified" ? "anchored" : r.anchorStatus}`}
                onClick={() => (r.executionVm === "qledger-v1" ? go("replay", r.rollupId) : go("watchtower", r.rollupId))}
              />
            ))}
          </List>
        </section>
      )}
    </div>
  );
}

function ActionCard({ tone, title, body, children }: { tone: "ok" | "bad"; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className={cx("rounded-2xl border p-5", tone === "ok" ? "border-ok/30 bg-ok-soft" : "border-bad/30 bg-bad-soft")}>
      <div className={cx("font-mono text-[10.5px] uppercase tracking-[0.14em]", tone === "ok" ? "text-ok" : "text-bad")}>
        {tone === "ok" ? "All clear" : "Needs a look"}
      </div>
      <div className="mt-2 text-[20px] font-medium tracking-[-0.01em] text-fg">{title}</div>
      <p className="mt-1.5 text-[14px] leading-relaxed text-fg-muted">{body}</p>
      <div className="mt-4 flex flex-wrap gap-2.5">{children}</div>
    </div>
  );
}

/** More: everything the bar does not show, as plain rows. */
export function MoreView({ go, tools }: { go: (view: string) => void; tools: { id: string; label: string; line: string; icon: Icon; href?: string }[] }) {
  return (
    <div className="space-y-6 pb-4">
      <h1 className="text-[32px] font-light tracking-[-0.03em]">More</h1>
      <List>
        <WalletRow onOpen={() => go("account")} />
      </List>
      <section>
        <h2 className="mb-2.5 px-1 font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">Tools</h2>
        <List>
          {tools.map((t) => (
            <Row key={t.id} icon={t.icon} title={t.label} line={t.line} href={t.href} onClick={t.href ? undefined : () => go(t.id)} />
          ))}
        </List>
      </section>
      <section>
        <h2 className="mb-2.5 px-1 font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">Help</h2>
        <List>
          <Row icon={BookOpen} title="Docs" line="How every tool works, the API and the limits." href="/docs" />
          <Row icon={Scale} title="Terms & privacy" line="Terms of use, privacy, disclaimer and security." href="/terms" />
          <Row icon={House} title="Back to the site" line="The Qorva landing page." href="/" />
        </List>
      </section>
      <div className="flex flex-col items-center gap-3 pt-2">
        <PulsePill compact />
        <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">qorechain-diana · testnet</span>
      </div>
    </div>
  );
}

/** The account row on More: connect, or open My account once connected. */
function WalletRow({ onOpen }: { onOpen: () => void }) {
  const w = useQorex();
  if (w.status === "connected")
    // "My account" as the title (where the row leads, like every other row), the address underneath:
    // a long address as the title pushed the description off the edge on phones.
    return <Row icon={Wallet} tone="ok" title="My account" line={`${shortAddr(w.address)} · connected`} onClick={onOpen} />;
  return (
    <Row
      icon={Eye}
      title={w.status === "absent" ? "Read-only · QoreX not installed" : "Connect QoreX"}
      line="Check your own keys and challenge bad batches. Only your public address is shared."
      onClick={onOpen}
    />
  );
}
