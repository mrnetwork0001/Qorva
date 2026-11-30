"use client";

import React, { useMemo, useState } from "react";
import type { UpheldChallenge } from "../../lib/bounties";
import { Hex, Skeleton, cx } from "../ui";
import { fmt } from "../use-network";
import { qor, shortAddr, utc } from "./format";

const COLS: { label: string; right?: boolean }[] = [
  { label: "Time (UTC)" },
  { label: "Rollup" },
  { label: "Batch", right: true },
  { label: "Challenger" },
  { label: "Submitter slashed" },
  { label: "Slashed", right: true },
  { label: "Reward", right: true },
  { label: "Burned", right: true },
  { label: "Block", right: true },
  { label: "Transaction" },
];

const PAGE = 25;

export function ChallengesTable({ rows, loading }: { rows: UpheldChallenge[] | null; loading: boolean }) {
  const [rollup, setRollup] = useState<string>("");
  const [shown, setShown] = useState(PAGE);
  const rollups = useMemo(() => [...new Set((rows ?? []).map((r) => r.rollupId))].sort(), [rows]);
  const filtered = useMemo(() => (rows ?? []).filter((r) => !rollup || r.rollupId === rollup), [rows, rollup]);

  return (
    <>
      {rows && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">Rollup</span>
          {["", ...rollups].map((id) => (
            <button
              key={id || "all"}
              type="button"
              onClick={() => {
                setRollup(id);
                setShown(PAGE);
              }}
              className={cx(
                "rounded-full border px-2.5 py-[3px] font-mono text-[11px] transition-colors",
                rollup === id ? "border-line-bold bg-surface text-fg" : "border-line text-fg-faint hover:text-fg"
              )}
            >
              {id || `all · ${rows.length}`}
            </button>
          ))}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1180px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
              {COLS.map((c) => (
                <th key={c.label} className={cx("whitespace-nowrap px-3 py-2.5 font-normal", c.right && "text-right")}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && !rows
              ? Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} className="border-b border-line last:border-b-0">
                    {COLS.map((_c, j) => (
                      <td key={j} className="px-3 py-3.5">
                        <Skeleton className="h-3 w-full max-w-[100px]" />
                      </td>
                    ))}
                  </tr>
                ))
              : filtered.slice(0, shown).map((r) => (
                  <tr key={`${r.tx}#${r.rollupId}#${r.batchIndex}`} className="border-b border-line text-[12.5px] last:border-b-0 hover:bg-surface/40">
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[12px] text-fg-muted">{utc(r.time).replace(" UTC", "")}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-fg">{r.rollupId}</td>
                    <td className="num px-3 py-3 text-right font-mono text-fg">#{r.batchIndex}</td>
                    <td className="px-3 py-3">
                      <Hex value={r.challenger} head={10} tail={5} className="text-[12px] text-fg" />
                    </td>
                    <td className="px-3 py-3">
                      <span className="hex text-[12px] text-fg-muted" title={r.submitter}>
                        {shortAddr(r.submitter, 10, 5)}
                      </span>
                      {r.selfChallenge && (
                        <span className="ml-2 rounded border border-line px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.08em] text-fg-faint">
                          self
                        </span>
                      )}
                    </td>
                    <td className="num px-3 py-3 text-right font-mono text-fg">{qor(r.slashedUqor)}</td>
                    <td className="num px-3 py-3 text-right font-mono text-fg">{qor(r.rewardUqor)}</td>
                    <td className="num px-3 py-3 text-right font-mono text-fg-faint">{qor(r.burnedUqor)}</td>
                    <td className="num px-3 py-3 text-right font-mono text-fg-muted">{fmt(r.height)}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <a
                        href={r.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={r.tx}
                        className="hex text-[12px] text-fg-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-fg"
                      >
                        {shortAddr(r.tx, 8, 6)}
                      </a>
                    </td>
                  </tr>
                ))}
            {rows && filtered.length === 0 && (
              <tr>
                <td colSpan={COLS.length} className="px-4 py-10 text-center text-[13px] text-fg-faint">
                  No upheld challenges{rollup ? ` on ${rollup}` : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {filtered.length > shown && (
        <div className="border-t border-line px-4 py-3 text-center">
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE)}
            className="text-[13px] text-fg-muted underline underline-offset-4 hover:text-fg"
          >
            Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length - shown}
          </button>
        </div>
      )}
    </>
  );
}
