"use client";

import Link from "next/link";
import React, { useMemo, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import type { LiveRollupSummary, LiveSentinelOverview } from "../lib/qore-sentinel-engine";
import { Pill, Skeleton, cx, shortHex, type Tone } from "./ui";
import { fmt } from "./use-network";

const anchorTone: Record<LiveRollupSummary["anchorStatus"], Tone> = {
  verified: "ok",
  unanchored: "bad",
  "no-batches": "idle",
  unknown: "warn",
};

type Filter = "all" | "unanchored" | "active";

export function fleetStats(o: LiveSentinelOverview | null) {
  if (!o) return null;
  const r = o.rollups;
  return {
    total: r.length,
    active: r.filter((x) => x.status === "active").length,
    verified: r.filter((x) => x.anchorStatus === "verified").length,
    unanchored: r.filter((x) => x.anchorStatus === "unanchored").length,
    batches: r.reduce((a, x) => a + x.batchCount, 0),
    windowsOpen: r.filter((x) => x.challengeWindowOpen).length,
  };
}

export function FleetTable({
  overview,
  loading,
  error,
  onReload,
  onAudit,
  limit,
  pageSize,
  auditHref = (id: string) => `/console?view=watchtower&rollup=${encodeURIComponent(id)}`,
}: {
  overview: LiveSentinelOverview | null;
  loading: boolean;
  error: string | null;
  onReload?: () => void;
  onAudit?: (rollupId: string) => void;
  limit?: number;
  /** Show this many rows per page with a pager underneath (instead of a fixed `limit`). */
  pageSize?: number;
  auditHref?: (id: string) => string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const tip = overview?.network.consensusHeight ?? 0;

  const allRows = useMemo(() => {
    if (!overview) return [];
    let r = [...overview.rollups];
    if (filter === "unanchored") r = r.filter((x) => x.anchorStatus === "unanchored");
    if (filter === "active") r = r.filter((x) => x.status === "active");
    // Most recently active first
    r.sort((a, b) => (b.latestBatch?.submittedAt ?? 0) - (a.latestBatch?.submittedAt ?? 0));
    return limit ? r.slice(0, limit) : r;
  }, [overview, filter, limit]);

  const pages = pageSize ? Math.max(1, Math.ceil(allRows.length / pageSize)) : 1;
  const current = Math.min(page, pages - 1);
  const rows = pageSize ? allRows.slice(current * pageSize, current * pageSize + pageSize) : allRows;

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-paper-2">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex gap-1 rounded-md border border-line p-0.5">
          {(["all", "active", "unanchored"] as Filter[]).map((f) => (
            <button
              key={f}
              onClick={() => {
                setFilter(f);
                setPage(0);
              }}
              className={cx(
                "rounded px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] transition-colors",
                filter === f ? "bg-surface-muted text-fg" : "text-fg-faint hover:text-fg-muted"
              )}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-fg-faint">
          {overview && <span>source · x/rdk · tip #{fmt(tip)}</span>}
          {onReload && (
            <button onClick={onReload} className="inline-flex items-center gap-1 hover:text-fg" disabled={loading}>
              <RefreshCw className={cx("h-3 w-3", loading && "animate-spin")} /> refresh
            </button>
          )}
        </div>
      </div>

      {error && !overview ? (
        <div className="flex items-center justify-between gap-4 px-4 py-8">
          <div>
            <Pill tone="bad">Testnet unreachable</Pill>
            <p className="mt-3 max-w-lg text-[13px] text-fg-faint">{error}</p>
          </div>
          {onReload && (
            <button onClick={onReload} className="text-[13px] text-fg-muted underline underline-offset-4 hover:text-fg">
              Try again
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
                <th className="px-4 py-2.5 font-normal">Rollup</th>
                <th className="px-4 py-2.5 font-normal">Creator</th>
                <th className="px-4 py-2.5 font-normal">VM · exec</th>
                <th className="px-4 py-2.5 text-right font-normal">Batches</th>
                <th className="px-4 py-2.5 text-right font-normal">Last batch</th>
                <th className="px-4 py-2.5 font-normal">Challenge</th>
                <th className="px-4 py-2.5 font-normal">PQC anchor</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {loading && !overview
                ? Array.from({ length: pageSize ?? limit ?? 8 }).map((_, i) => (
                    <tr key={i} className="border-b border-line last:border-b-0">
                      {Array.from({ length: 8 }).map((__, j) => (
                        <td key={j} className="px-4 py-3.5">
                          <Skeleton className="h-3 w-full max-w-[110px]" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((r) => {
                    const age = r.latestBatch && tip ? tip - r.latestBatch.submittedAt : null;
                    const isQorva = r.rollupId.startsWith("qorva");
                    return (
                      <tr
                        key={r.rollupId}
                        className={cx(
                          "group border-b border-line transition-colors last:border-b-0 hover:bg-surface",
                          isQorva && "bg-surface/60"
                        )}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="text-[13.5px] text-fg">{r.rollupId}</span>
                            {r.status !== "active" && (
                              <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-fg-faint">{r.status}</span>
                            )}
                          </div>
                          <div className="font-mono text-[10.5px] text-fg-faint">
                            {r.settlementMode} · {r.privacy}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="hex">{shortHex(r.creator, 8, 4)}</span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[12px] text-fg-muted">
                          {r.vmType} · {r.executionVm}
                        </td>
                        <td className="num px-4 py-3 text-right text-[13px] text-fg">{fmt(r.batchCount)}</td>
                        <td className="num px-4 py-3 text-right font-mono text-[12px] text-fg-muted">
                          {age === null ? "—" : `${fmt(age)} blk ago`}
                        </td>
                        <td className="px-4 py-3">
                          {r.latestBatch ? (
                            <span className={cx("font-mono text-[11px] uppercase tracking-[0.08em]", r.challengeWindowOpen ? "text-warn" : "text-fg-faint")}>
                              {r.challengeWindowOpen ? "open" : "closed"}
                            </span>
                          ) : (
                            <span className="text-fg-faint">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Pill tone={anchorTone[r.anchorStatus]}>{r.anchorStatus.replace("-", " ")}</Pill>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {r.batchCount > 0 &&
                            (onAudit ? (
                              <button
                                onClick={() => onAudit(r.rollupId)}
                                className="inline-flex items-center gap-1 text-[12.5px] text-fg-faint transition-colors group-hover:text-fg"
                              >
                                Audit <ArrowUpRight className="h-3 w-3" />
                              </button>
                            ) : (
                              <Link
                                href={auditHref(r.rollupId)}
                                className="inline-flex items-center gap-1 text-[12.5px] text-fg-faint transition-colors group-hover:text-fg"
                              >
                                Audit <ArrowUpRight className="h-3 w-3" />
                              </Link>
                            ))}
                        </td>
                      </tr>
                    );
                  })}
              {overview && rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[13px] text-fg-faint">
                    No rollups match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {pageSize && allRows.length > pageSize && (
        <div className="flex items-center justify-between gap-4 border-t border-line px-4 py-3">
          <span className="num font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">
            {current * pageSize + 1}–{Math.min(allRows.length, (current + 1) * pageSize)} of {allRows.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setPage(current - 1)}
              disabled={current === 0}
              className="h-8 rounded-md border border-line-strong px-3 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-muted transition-colors hover:border-line-bold hover:text-fg disabled:cursor-not-allowed disabled:opacity-35"
            >
              Previous
            </button>
            <span className="num px-2 font-mono text-[11px] text-fg-faint">
              {current + 1} / {pages}
            </span>
            <button
              onClick={() => setPage(current + 1)}
              disabled={current >= pages - 1}
              className="h-8 rounded-md border border-line-strong px-3 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-muted transition-colors hover:border-line-bold hover:text-fg disabled:cursor-not-allowed disabled:opacity-35"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
