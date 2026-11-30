"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Button, Pill, cx } from "./ui";
import { fmt, usePulse } from "./use-network";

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

export function PulsePill({ compact = false }: { compact?: boolean }) {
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

  return (
    <header
      className={cx(
        "sticky top-0 z-40 border-b transition-colors duration-300",
        scrolled ? "border-line bg-paper/80 backdrop-blur-md" : "border-transparent bg-transparent"
      )}
    >
      <div className="mx-auto grid h-16 max-w-[calc(75vw+310px)] grid-cols-[1fr_auto_1fr] items-center gap-6 px-6">
        <div className="justify-self-start">
          <Wordmark />
        </div>
        <nav className="hidden items-center gap-8 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="text-[13.5px] text-fg-muted transition-colors hover:text-fg">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="col-start-3 justify-self-end">
          <button
            className="flex h-9 w-9 items-center justify-center rounded-md text-fg-muted hover:bg-surface hover:text-fg md:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-label="Menu"
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {open && (
        <div className="border-t border-line bg-paper px-6 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="text-[15px] text-fg-muted">
                {n.label}
              </Link>
            ))}
            <Button href="/console" size="sm" className="mt-2 self-start">
              Launch console
            </Button>
          </div>
        </div>
      )}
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
            A post-quantum app-chain and public watchtower for QoreChain. Built for the Developer Fest, Expert track.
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
      <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-4 border-t border-line px-6 py-6 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">
        <span>qorva-l2 · qorechain-diana · evm 9800</span>
        <span>Testnet only. Not audited. No value at risk.</span>
      </div>
    </footer>
  );
}
