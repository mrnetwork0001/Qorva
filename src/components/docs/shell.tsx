"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { clsx } from "clsx";
import { QorvaMark } from "../chrome";
import { Button } from "../ui";
import { DOC_GROUPS } from "./nav";

const TOP_LINKS = [
  { href: "/console", label: "App" },
  { href: "/network", label: "Network" },
  { href: "/receipt", label: "Receipts" },
  { href: "/", label: "Home" },
];

const norm = (p: string | null) => (p && p !== "/" ? p.replace(/\/+$/, "") : p ?? "");

function SideNav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="Documentation" className="space-y-8">
      {DOC_GROUPS.map((g) => (
        <div key={g.label}>
          <div className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.2em] text-fg/60">{g.label}</div>
          <ul className="border-l border-line">
            {g.items.map((d) => {
              const active = pathname === d.href;
              return (
                <li key={d.href}>
                  <Link
                    href={d.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "-ml-px block border-l px-4 py-[7px] text-[14px] leading-snug transition-colors",
                      active
                        ? "border-fg bg-fg/[0.06] text-fg"
                        : "border-transparent text-fg-muted hover:border-line-bold hover:text-fg"
                    )}
                  >
                    {d.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function DocsShell({ children }: { children: React.ReactNode }) {
  const pathname = norm(usePathname());
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const burgerRef = useRef<HTMLButtonElement | null>(null);

  // Close on navigation.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Esc closes; body does not scroll behind the drawer; focus moves in and back out.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const burger = burgerRef.current;
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      burger?.focus();
    };
  }, [open]);

  return (
    <div className="relative min-h-screen">
      {/* The app's anchor field stays visible behind the docs, dimmed so text stays quiet. */}
      <div aria-hidden className="pointer-events-none fixed inset-0 bg-paper/[0.84]" />

      <header className="sticky top-0 z-40 h-16 border-b border-line bg-paper/75 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[calc(75vw+310px)] items-center gap-3 px-6">
          <button
            ref={burgerRef}
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open documentation menu"
            aria-expanded={open}
            aria-controls="docs-drawer"
            className="-ml-2 flex h-9 w-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface hover:text-fg min-[901px]:hidden"
          >
            <Menu className="h-[18px] w-[18px]" />
          </button>
          <Link href="/" className="flex items-center gap-2.5 text-fg transition-opacity hover:opacity-75" aria-label="Qorva home">
            <QorvaMark />
            <span className="text-[15px] font-medium tracking-[-0.01em]">Qorva</span>
          </Link>
          <span aria-hidden className="mx-1 h-5 w-px bg-line-strong" />
          <Link href="/docs" className="font-mono text-[11px] uppercase tracking-[0.18em] text-fg-muted hover:text-fg">
            Docs
          </Link>
          <nav aria-label="Site" className="ml-auto hidden items-center gap-7 sm:flex">
            {TOP_LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="font-mono text-[11px] uppercase tracking-[0.16em] text-fg-muted transition-colors hover:text-fg"
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <div className="relative mx-auto flex max-w-page gap-12 px-6 xl:gap-16">
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-[250px] shrink-0 overflow-y-auto overscroll-contain py-10 pr-2 min-[901px]:block">
          <SideNav pathname={pathname} />
        </aside>
        <main className="min-w-0 flex-1 pb-24 pt-10 md:pt-14">{children}</main>
      </div>

      {/* Mobile drawer (<= 900px) */}
      <div className="min-[901px]:hidden">
        <div
          aria-hidden
          onClick={() => setOpen(false)}
          className={clsx(
            "fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] transition-opacity duration-300",
            open ? "opacity-100" : "pointer-events-none opacity-0"
          )}
        />
        <div
          id="docs-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Documentation"
          inert={!open}
          className={clsx(
            "fixed inset-y-0 left-0 z-50 flex w-[300px] max-w-[86vw] flex-col border-r border-line bg-paper shadow-elev-3 transition-transform duration-300 ease-thread",
            open ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
            <span className="flex items-center gap-2.5">
              <QorvaMark />
              <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-fg-muted">Docs</span>
            </span>
            <button
              ref={closeRef}
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close documentation menu"
              className="-mr-2 flex h-9 w-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface hover:text-fg"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6">
            <SideNav pathname={pathname} onNavigate={() => setOpen(false)} />
            <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-5">
              {TOP_LINKS.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="font-mono text-[11px] uppercase tracking-[0.16em] text-fg-muted hover:text-fg"
                >
                  {l.label}
                </Link>
              ))}
            </div>
          </div>
          <div className="shrink-0 border-t border-line p-5">
            <Button href="/console" className="w-full">
              Open the console
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
