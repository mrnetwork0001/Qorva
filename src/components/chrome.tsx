"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Button, Pill, cx } from "./ui";
import { fmt, usePulse } from "./use-network";
import { LEGAL } from "../lib/legal";

/** Lattice mark: ML-DSA and ML-KEM are lattice schemes, so the mark is a lattice with one signed path. */
export function QorvaMark({ className = "h-5 w-5" }: { className?: string }) {
  const pts = [4, 12, 20];
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      {pts.map((y) =>
        pts.map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.35} fill="currentColor" opacity={0.45} />)
      )}
      <path d="M4 20 L12 12 L20 12 L20 4" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={20} cy={4} r={2.2} fill="currentColor" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <Link href="/" className="flex items-center gap-2.5 text-fg">
      <QorvaMark />
      <span className="text-[15px] font-medium tracking-[-0.01em]">Qorva</span>
    </Link>
  );
}

/**
 * The live testnet tip. `labeled` puts "QoreChain testnet" on the same line, left of the pill
 * (hidden on phones, where the header has no room for it).
 */
export function PulsePill({ compact = false, labeled = false }: { compact?: boolean; labeled?: boolean }) {
  const pill = <PulseBadge compact={compact} />;
  if (!labeled) return pill;
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap">
      <span className="hidden font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint min-[901px]:inline">QoreChain testnet</span>
      {pill}
    </span>
  );
}

function PulseBadge({ compact }: { compact: boolean }) {
  const pulse = usePulse(5000);
  if (!pulse) {
    return (
      <Pill tone="checking" title="Contacting rpc-testnet.qore.host">
        Testnet · checking
      </Pill>
    );
  }
  if (!pulse.reachable) {
    return (
      <Pill tone="bad" title={pulse.error}>
        Testnet · unreachable
      </Pill>
    );
  }
  return (
    <Pill tone="ok" live title={`${pulse.network} · ${pulse.latencyMs} ms from ${pulse.source}`}>
      {compact ? `#${fmt(pulse.height)}` : `${pulse.network} · #${fmt(pulse.height)}`}
    </Pill>
  );
}

const NAV = [
  { href: "/#problem", label: "Why" },
  { href: "/#how", label: "How it works" },
  { href: "/#fleet", label: "Watchtower" },
  { href: "/network", label: "Network" },
  { href: "/receipt", label: "Receipts" },
  { href: "/console", label: "Console" },
  { href: "/docs", label: "Docs" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // The drawer closes on Esc, and the page behind it does not scroll while it is open. The lock goes
  // on <html>, not <body>: html has overflow-x: clip, so a body lock would stop the header sticking.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = prev;
    };
  }, [open]);

  return (
    <header
      className={cx(
        "sticky top-0 z-40 border-b transition-colors duration-300",
        scrolled || open ? "border-line bg-paper/85 backdrop-blur-md" : "border-transparent bg-transparent"
      )}
    >
      <div className="mx-auto flex h-16 max-w-[calc(75vw+310px)] items-center justify-between gap-6 px-6">
        <Wordmark />
        {/* The menu sits on the right, next to the phone menu button (which only shows below 901px). */}
        <div className="flex items-center gap-7">
          <nav className="hidden items-center gap-7 min-[901px]:flex">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="text-[13.5px] text-fg-muted transition-colors hover:text-fg">
                {n.label}
              </Link>
            ))}
          </nav>
          <button
            className={cx("q-burger min-[901px]:hidden", open && "open")}
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="site-drawer"
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </div>

      {/* Rendered into <body>: inside the header, its backdrop blur would make "fixed" position against the header. */}
      {mounted && createPortal(<>
      {/* Phone menu: a left drawer with a backdrop (closes on backdrop, Esc, the close button and navigation) */}
        <button
          aria-label="Close menu"
          tabIndex={open ? 0 : -1}
          className={cx("fixed inset-0 z-[44] bg-black/60 transition-opacity duration-200 min-[901px]:hidden", open ? "opacity-100" : "pointer-events-none opacity-0")}
          onClick={() => setOpen(false)}
        />
        <div
          id="site-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className={cx(
            "fixed inset-y-0 left-0 z-[45] flex h-[100dvh] w-[min(88vw,320px)] flex-col border-r border-line bg-paper transition-transform duration-[250ms] ease-thread min-[901px]:hidden",
            open ? "translate-x-0 shadow-elev-3" : "-translate-x-full"
          )}
        >
          <div className="flex h-16 items-center justify-between border-b border-line px-5">
            <Wordmark />
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="flex h-9 w-9 items-center justify-center rounded-md text-fg-muted hover:bg-surface hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          </div>
          <nav className="flex-1 overflow-y-auto px-3 py-4">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                className="flex min-h-[48px] items-center rounded-md px-3 text-[16px] text-fg-muted transition-colors hover:bg-surface hover:text-fg"
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="border-t border-line p-4" style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
            <Button href="/console" className="w-full" onClick={() => setOpen(false)}>
              Open the console
            </Button>
          </div>
        </div>
      </>, document.body)}
    </header>
  );
}

export function SiteFooter() {
  const cols: { title: string; links: { label: string; href: string }[] }[] = [
    {
      title: "Product",
      links: [
        { label: "Console", href: "/console" },
        { label: "Network health", href: "/network" },
        { label: "Alerts", href: "/alerts" },
        { label: "Bounties", href: "/bounties" },
        { label: "Verify a receipt", href: "/receipt" },
        { label: "PQC hygiene", href: "/console?view=hygiene" },
        { label: "Watchtower", href: "/#fleet" },
        { label: "JSON-RPC", href: "/#build" },
      ],
    },
    {
      title: "Built on",
      links: [
        { label: "QoreChain RDK", href: "https://www.npmjs.com/package/@qorechain/rdk" },
        { label: "QoreSeal", href: "https://www.npmjs.com/package/@qorechain/qoreseal" },
        { label: "QoreChain EVM", href: "https://www.npmjs.com/package/@qorechain/evm" },
      ],
    },
    {
      title: "Standards",
      links: [
        { label: "FIPS 204 · ML-DSA", href: "https://csrc.nist.gov/pubs/fips/204/final" },
        { label: "FIPS 203 · ML-KEM", href: "https://csrc.nist.gov/pubs/fips/203/final" },
        { label: "NIST IR 8547", href: "https://csrc.nist.gov/pubs/ir/8547/ipd" },
      ],
    },
    {
      title: "Network",
      links: [
        { label: "Testnet RPC", href: "https://rpc-testnet.qore.host/status" },
        { label: "Testnet EVM", href: "https://evm-testnet.qore.host" },
        { label: "Build Before Q-Day", href: "https://build.qorechain.io/p/qorva" },
      ],
    },
  ];
  return (
    <footer className="mt-32 border-t border-line">
      <div className="mx-auto grid max-w-page gap-12 px-6 py-16 md:grid-cols-12">
        <div className="md:col-span-4">
          <Wordmark />
          <p className="mt-4 max-w-xs text-[14px] leading-relaxed text-fg-faint">
            Rollup devtools for QoreChain: replay any rollup from its L1 inbox, verify every state root and ML-DSA-87
            anchor, and fail CI the moment one diverges.
          </p>
          <div className="mt-6">
            <PulsePill />
          </div>
        </div>
        {cols.map((c) => (
          <div key={c.title} className="md:col-span-2">
            <div className="kicker">{c.title}</div>
            <ul className="mt-4 space-y-2.5">
              {c.links.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    className="inline-flex items-center gap-1 text-[13.5px] text-fg-muted transition-colors hover:text-fg"
                    {...(l.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}
                  >
                    {l.label}
                    {l.href.startsWith("http") && <ArrowUpRight className="h-3 w-3 opacity-50" />}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-line px-6 py-6 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">
        <span>© 2026 Qorva · code under Apache-2.0</span>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-6 gap-y-2">
          {[
            ["Terms", "/terms"],
            ["Privacy", "/privacy"],
            ["Disclaimer", "/disclaimer"],
            ["Security", "/security"],
          ].map(([l, h]) => (
            <Link key={h} href={h} className="transition-colors hover:text-fg">
              {l}
            </Link>
          ))}
          {LEGAL.status === "draft" && <span className="text-warn/80">Drafts · updating soon</span>}
        </nav>
        <span>Testnet only · not audited · no value at risk</span>
      </div>
    </footer>
  );
}
