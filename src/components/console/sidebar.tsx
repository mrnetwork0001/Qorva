"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { Eye, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { PulsePill, QorvaMark } from "../chrome";
import { cx } from "../ui";

export type Icon = React.ComponentType<{ className?: string }>;

export interface SideItem {
  id: string;
  label: string;
  icon: Icon;
  /** A view inside the console, or a route elsewhere in the app. */
  href?: string;
}

export interface SideGroup {
  label: string;
  ids: string[];
}

export type Counts = Record<string, { neutral?: number; alarm?: number; alarmLabel?: string; neutralLabel?: string }>;

const KEY = "qorva.sidebar";

function useMedia(query: string, initial: boolean) {
  const [match, setMatch] = useState(initial);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/**
 * Full-height console sidebar that folds into an icon rail.
 * Open 272px / rail 72px; remembered in localStorage; `[` toggles; forced to the rail below 1024px.
 * Below 901px the console renders the phone shell instead (see mobile-shell.tsx).
 */
export function ConsoleSidebar({
  items,
  groups,
  active,
  onSelect,
  counts = {},
}: {
  items: SideItem[];
  groups: SideGroup[];
  active: string;
  onSelect: (id: string) => void;
  counts?: Counts;
}) {
  const [userCollapsed, setUserCollapsed] = useState(false);
  const wide = useMedia("(min-width: 1024px)", true);
  const collapsed = userCollapsed || !wide;

  // Restore after mount so server and client render the same markup.
  useEffect(() => {
    setUserCollapsed(localStorage.getItem(KEY) === "collapsed");
  }, []);

  const toggle = () =>
    setUserCollapsed((c) => {
      localStorage.setItem(KEY, c ? "open" : "collapsed");
      return !c;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      setUserCollapsed((c) => {
        localStorage.setItem(KEY, c ? "open" : "collapsed");
        return !c;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <aside
      aria-label="Console navigation"
      className="q-sidebar sticky top-0 z-40 hidden h-screen shrink-0 flex-col border-r border-line bg-paper-2/80 backdrop-blur-md min-[901px]:flex"
      style={{ width: collapsed ? 72 : 272 }}
    >
      {/* Brand + toggle: the toggle stays at the top in both states */}
      <div className={cx("flex border-b border-line", collapsed ? "flex-col items-center gap-2 py-3" : "h-16 items-center justify-between px-5")}>
        <Link href="/" aria-label="Qorva home" className="flex items-center gap-2.5 text-fg transition-opacity hover:opacity-75">
          <QorvaMark />
          {!collapsed && <span className="text-[15px] font-medium">Qorva</span>}
        </Link>
        {wide && (
          <button
            onClick={toggle}
            aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
            title={`${collapsed ? "Expand" : "Collapse"}  [`}
            className="flex h-8 w-8 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-surface hover:text-fg"
          >
            {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
          </button>
        )}
      </div>

      {/* The rail (9 items) never scrolls, so it can let tooltips overflow its edge; the open list scrolls. */}
      <nav className={cx("flex-1 py-3", collapsed ? "overflow-visible" : "overflow-y-auto overflow-x-hidden")}>
        {groups.map((g) => {
          const list = items.filter((i) => g.ids.includes(i.id));
          if (!list.length) return null;
          return (
            <div key={g.label || "top"} className="mb-3">
              {g.label &&
                (collapsed ? (
                  <div className="mx-auto my-2 w-6 border-t border-line-strong" />
                ) : (
                  <p className="flex items-center gap-2 px-5 pb-1.5 pt-1 font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint">
                    {g.label}
                    <span className="h-px flex-1 bg-line" />
                  </p>
                ))}
              <ul className="space-y-0.5 px-2">
                {list.map((it) => {
                  const on = it.id === active;
                  const c = counts[it.id] ?? {};
                  const tip = `${it.label}${c.alarm ? ` · ${c.alarm} ${c.alarmLabel ?? "alerts"}` : c.neutral ? ` · ${c.neutral} ${c.neutralLabel ?? ""}` : ""}`;
                  const inner = (
                    <>
                      {on && <span aria-hidden className="q-anchor absolute left-0 top-1.5 h-[calc(100%-12px)] w-[3px] bg-fg" />}
                      <span className="relative">
                        <it.icon className={cx("h-5 w-5", on ? "text-fg" : "text-fg-faint group-hover:text-fg-muted")} />
                        {collapsed && !!c.alarm && <span className="live-dot absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-bad" />}
                        {collapsed && !c.alarm && !!c.neutral && <span className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full bg-fg-faint" />}
                      </span>
                      {!collapsed && <span className="flex-1 truncate text-left text-[13.5px]">{it.label}</span>}
                      {!collapsed && !!c.alarm && (
                        <span className="rounded-full border border-bad/30 bg-bad-soft px-1.5 font-mono text-[10.5px] text-bad">{c.alarm}</span>
                      )}
                      {!collapsed && !c.alarm && !!c.neutral && (
                        <span className="rounded-full border border-line-strong px-1.5 font-mono text-[10.5px] text-fg-muted">{c.neutral}</span>
                      )}
                    </>
                  );
                  const cls = cx(
                    "group relative flex w-full items-center gap-3 rounded-md transition-colors",
                    collapsed ? "h-11 justify-center" : "px-3.5 py-2.5",
                    on ? "bg-surface-muted text-fg" : "text-fg-muted hover:bg-surface hover:text-fg"
                  );
                  return (
                    <li key={it.id} className="group/tip relative">
                      {it.href ? (
                        <Link href={it.href} aria-current={on ? "page" : undefined} className={cls}>
                          {inner}
                        </Link>
                      ) : (
                        <button onClick={() => onSelect(it.id)} aria-current={on ? "page" : undefined} className={cls}>
                          {inner}
                        </button>
                      )}
                      {collapsed && (
                        <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-line-strong bg-paper px-2.5 py-1.5 text-[12.5px] text-fg opacity-0 shadow-elev-2 transition-opacity group-hover/tip:opacity-100">
                          {tip}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Pinned footer: network status, then who is using it (read-only until a wallet is connected) */}
      <div className={cx("border-t border-line", collapsed ? "flex flex-col items-center gap-3 py-3" : "space-y-3 p-4")}>
        {collapsed ? (
          <span title="QoreChain testnet status" className="flex h-8 w-8 items-center justify-center">
            <span className="h-2 w-2 rounded-full bg-ok live-dot" />
          </span>
        ) : (
          <PulsePill compact />
        )}
        <div
          className={cx("flex items-center gap-2.5 text-fg-muted", collapsed && "justify-center")}
          title="Read-only: Qorva reads the chain. No wallet is connected."
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line-strong">
            <Eye className="h-3.5 w-3.5" />
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block text-[13px] text-fg">Read-only</span>
              <span className="block truncate font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">qorechain-diana</span>
            </span>
          )}
        </div>
      </div>

      <style>{`
        .q-sidebar { transition: width .28s cubic-bezier(.2,.7,.2,1); }
        .q-anchor::before { content: ""; position: absolute; left: 0; top: -3px; width: 7px; height: 7px; background: rgb(var(--fg)); }
        @media (prefers-reduced-motion: reduce) { .q-sidebar { transition: none; } }
      `}</style>
    </aside>
  );
}
