"use client";

import Link from "next/link";
import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Copy } from "lucide-react";
import type { HealthVerdict, ReceiptStatus, RollupHealthReport } from "../../lib/network-health";
import { Pill, Skeleton, cx, shortHex, type Tone } from "../ui";
import { fmt, timeAgo } from "../use-network";

/* ------------------------------------------------------------------------ */
/* Cells                                                                    */
/* ------------------------------------------------------------------------ */

const verdictRank: Record<HealthVerdict, number> = {
  diverged: 0,
  error: 1,
  partial: 2,
  reproduced: 3,
  "no-batches": 4,
  "not-replayable": 5,
};

const receiptTone: Record<ReceiptStatus, Tone> = { valid: "ok", invalid: "bad", unanchored: "warn", error: "idle" };

/** Matched (green) · diverged (red) · not replayed (amber) over the settled batch count. */
export function ReproducedBar({ r }: { r: RollupHealthReport }) {
  if (!r.replayable) return <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-fg-faint">custom VM</span>;
  if (r.verdict === "error" && r.replayed === null)
    return (
      <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-fg-faint" title={r.error}>
        check failed
      </span>
    );
  const total = r.batchCount ?? 0;
  if (total === 0) return <span className="text-fg-faint">—</span>;
  const m = r.matched ?? 0;
  const d = r.diverged ?? 0;
  const rest = Math.max(0, total - m - d);
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className="flex items-center gap-3 whitespace-nowrap">
      <div className="flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
        <span className="bg-ok" style={{ width: pct(m) }} />
        <span className="bg-bad" style={{ width: pct(d) }} />
        <span className="bg-warn/70" style={{ width: pct(rest) }} />
      </div>
      <span
        className={cx("num font-mono text-[12px]", d > 0 ? "text-bad" : m === total ? "text-fg" : "text-warn")}
        title={
          r.note ??
          r.skipReason ??
          (d > 0 ? `Diverged at batch ${r.divergedBatches.join(", ")}` : `${m} of ${total} settled batches re-executed to the same state root`)
        }
      >
        {fmt(m)}/{fmt(total)}
      </span>
    </div>
  );
}

function ReceiptCell({ r }: { r: RollupHealthReport }) {
  if (!r.receipt) return <span className="text-fg-faint">—</span>;
  const { status, batchIndex, reason } = r.receipt;
  return (
    <Pill tone={receiptTone[status]} title={reason ?? `Latest batch #${batchIndex} receipt verified against chain`}>
      {status === "error" ? "unchecked" : status} · #{batchIndex}
    </Pill>
  );
}

function CopyBadge({ markdown }: { markdown: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(markdown);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      title={markdown}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12.5px] text-fg-faint transition-colors hover:text-fg"
    >
      {done ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
      {done ? "Copied" : "Badge"}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/* Table                                                                    */
/* ------------------------------------------------------------------------ */

type SortKey = "status" | "rollup" | "batches" | "reproduced" | "inbox" | "receipt" | "checked";

const sorters: Record<SortKey, (a: RollupHealthReport, b: RollupHealthReport) => number> = {
  status: (a, b) => verdictRank[a.verdict] - verdictRank[b.verdict] || (b.batchCount ?? -1) - (a.batchCount ?? -1),
  rollup: (a, b) => a.rollupId.localeCompare(b.rollupId),
  batches: (a, b) => (a.batchCount ?? -1) - (b.batchCount ?? -1),
  reproduced: (a, b) => ratio(a.matched, a.batchCount) - ratio(b.matched, b.batchCount) || (a.matched ?? -1) - (b.matched ?? -1),
  inbox: (a, b) => ratio(a.inboxVerified, a.inboxChecked) - ratio(b.inboxVerified, b.inboxChecked),
  receipt: (a, b) => receiptRank(a) - receiptRank(b),
  checked: (a, b) => a.checkedAt.localeCompare(b.checkedAt),
};
function ratio(n: number | null, d: number | null) {
  return n === null || !d ? -1 : n / d;
}
function receiptRank(r: RollupHealthReport) {
  return r.receipt ? { invalid: 0, error: 1, unanchored: 2, valid: 3 }[r.receipt.status] : 4;
}

const COLUMNS: { key: SortKey | null; label: string; align?: "right" }[] = [
  { key: "rollup", label: "Rollup" },
  { key: "batches", label: "Batches", align: "right" },
  { key: "reproduced", label: "Reproduced" },
  { key: "inbox", label: "Inbox verified", align: "right" },
  { key: "receipt", label: "Latest receipt" },
  { key: "checked", label: "Last checked", align: "right" },
  { key: null, label: "" },
];

export function HealthTable({
  rows,
  loading,
  badgeMarkdown,
  onPickBadge,
}: {
  rows: RollupHealthReport[] | null;
  loading: boolean;
  badgeMarkdown: (id: string) => string;
  onPickBadge?: (id: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "status", dir: 1 });

  const sorted = useMemo(() => {
    if (!rows) return [];
    return [...rows].sort((a, b) => sorters[sort.key](a, b) * sort.dir || a.rollupId.localeCompare(b.rollupId));
  }, [rows, sort]);

  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "rollup" ? 1 : -1 }));

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] border-collapse text-left">
        <thead>
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            {COLUMNS.map((c) => (
              <th
                key={c.label || "actions"}
                className={cx("whitespace-nowrap px-3 py-2.5 font-normal", c.align === "right" && "text-right")}
                aria-sort={c.key && sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
              >
                {c.key ? (
                  <button
                    type="button"
                    onClick={() => toggle(c.key!)}
                    className={cx(
                      "inline-flex items-center gap-1 uppercase tracking-[0.1em] transition-colors hover:text-fg",
                      sort.key === c.key && "text-fg-muted"
                    )}
                  >
                    {c.label}
                    {sort.key === c.key &&
                      (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-b border-line last:border-b-0">
                  {COLUMNS.map((_c, j) => (
                    <td key={j} className="px-3 py-3.5">
                      <Skeleton className="h-3 w-full max-w-[110px]" />
                    </td>
                  ))}
                </tr>
              ))
            : sorted.map((r) => <Row key={r.rollupId} r={r} markdown={badgeMarkdown(r.rollupId)} onPickBadge={onPickBadge} />)}
          {rows && rows.length === 0 && (
            <tr>
              <td colSpan={COLUMNS.length} className="px-4 py-10 text-center text-[13px] text-fg-faint">
                No rollups are registered on QoreChain testnet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Row({
  r,
  markdown,
  onPickBadge,
}: {
  r: RollupHealthReport;
  markdown: string;
  onPickBadge?: (id: string) => void;
}) {
  const canReplay = r.replayable && (r.batchCount ?? 0) > 0;
  return (
    <tr
      id={r.rollupId}
      className={cx(
        "group scroll-mt-24 border-b border-line transition-colors last:border-b-0 hover:bg-surface target:bg-surface",
        !r.replayable && "text-fg-muted"
      )}
    >
      <td className="px-3 py-3">
        <div className="flex items-center gap-2">
          <span className={cx("whitespace-nowrap text-[13.5px]", r.replayable ? "text-fg" : "text-fg-muted")}>{r.rollupId}</span>
          {r.status !== "active" && (
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-fg-faint">{r.status}</span>
          )}
          {r.verdict === "diverged" && <Pill tone="bad">diverged</Pill>}
        </div>
        <div className="whitespace-nowrap font-mono text-[10.5px] text-fg-faint">
          {r.replayable ? `qledger-v1 · ${r.sequencing || "sequencer"}` : "custom VM · not replayable"} ·{" "}
          <span title={r.creator}>{shortHex(r.creator, 8, 4)}</span>
        </div>
      </td>
      <td className="num px-3 py-3 text-right text-[13px] text-fg">
        {fmt(r.batchCount)}
        {r.latestBatch && (
          <div className="whitespace-nowrap font-mono text-[10.5px] text-fg-faint" title={`Latest batch #${r.latestBatch.index}, submitted at block ${r.latestBatch.submittedAt}`}>latest #{r.latestBatch.index}</div>
        )}
      </td>
      <td className="px-3 py-3">
        <ReproducedBar r={r} />
      </td>
      <td className="num px-3 py-3 text-right font-mono text-[12px] text-fg-muted">
        {r.inboxVerified === null || !r.inboxChecked ? (
          "—"
        ) : (
          <span className={r.inboxVerified === r.inboxChecked ? "text-fg-muted" : "text-warn"}>
            {fmt(r.inboxVerified)}/{fmt(r.inboxChecked)}
          </span>
        )}
      </td>
      <td className="px-3 py-3">
        <ReceiptCell r={r} />
      </td>
      <td
        className="num px-3 py-3 text-right font-mono text-[12px] text-fg-faint"
        title={`batch list read ${r.checkedAt}${r.replayedAt ? ` · replayed ${r.replayedAt}` : ""}${r.reused ? (r.note ? ` · ${r.note}` : " (no new batches since)") : ""} · ${r.ms} ms${r.error ? ` · ${r.error}` : ""}`}
      >
        {timeAgo(r.checkedAt)}
        {r.error && <div className="text-bad">error</div>}
      </td>
      <td className="px-3 py-3">
        <div className="flex items-center justify-end gap-3.5 whitespace-nowrap">
          {canReplay ? (
            <Link
              href={`/console?view=replay&rollup=${encodeURIComponent(r.rollupId)}`}
              className="inline-flex items-center gap-1 text-[12.5px] text-fg-faint transition-colors hover:text-fg"
            >
              Replay <ArrowUpRight className="h-3 w-3" />
            </Link>
          ) : (
            <span className="text-[12.5px] text-fg-dim">Replay</span>
          )}
          {r.latestBatch ? (
            <Link
              href={`/receipt/${encodeURIComponent(r.rollupId)}/${r.latestBatch.index}`}
              className="inline-flex items-center gap-1 text-[12.5px] text-fg-faint transition-colors hover:text-fg"
            >
              Receipt <ArrowUpRight className="h-3 w-3" />
            </Link>
          ) : (
            <span className="text-[12.5px] text-fg-dim">Receipt</span>
          )}
          <span onClick={() => onPickBadge?.(r.rollupId)}>
            <CopyBadge markdown={markdown} />
          </span>
        </div>
      </td>
    </tr>
  );
}
