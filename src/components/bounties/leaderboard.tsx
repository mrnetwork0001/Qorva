"use client";

import React from "react";
import type { ChallengerRow } from "../../lib/bounties";
import { Hex, Skeleton, cx } from "../ui";
import { fmt, timeAgo } from "../use-network";
import { qor, utc } from "./format";

const EXPLORER_TX = "https://dashboard.qorechain.io/explorer/tx/";
const COLS = ["#", "Challenger", "Wins", "Rewards (QOR)", "Fees (QOR)", "Net (QOR)", "Rollups", "Last win"];
const RIGHT = new Set([2, 3, 4, 5]);

export function Leaderboard({ rows, loading }: { rows: ChallengerRow[] | null; loading: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[920px] border-collapse text-left">
        <thead>
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            {COLS.map((c, i) => (
              <th key={c} className={cx("whitespace-nowrap px-3 py-2.5 font-normal", RIGHT.has(i) && "text-right")}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className="border-b border-line last:border-b-0">
                  {COLS.map((_c, j) => (
                    <td key={j} className="px-3 py-3.5">
                      <Skeleton className="h-3 w-full max-w-[110px]" />
                    </td>
                  ))}
                </tr>
              ))
            : (rows ?? []).map((r, i) => (
                <tr key={r.challenger} className="border-b border-line text-[13px] last:border-b-0 hover:bg-surface/40">
                  <td className="num px-3 py-3 font-mono text-[12px] text-fg-faint">{i + 1}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Hex value={r.challenger} head={12} tail={6} className="text-[12.5px] text-fg" />
                      {r.isQorvaHunter && (
                        <span className="rounded border border-line-strong px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.08em] text-fg-muted">
                          Qorva hunter
                        </span>
                      )}
                      {r.selfChallenges > 0 && (
                        <span
                          className="rounded border border-line px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.08em] text-fg-faint"
                          title="This account challenged a batch it submitted itself: it lost its bond and got half back."
                        >
                          {r.selfChallenges} self
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="num px-3 py-3 text-right font-mono text-[12.5px] text-fg">{fmt(r.wins)}</td>
                  <td className="num px-3 py-3 text-right font-mono text-[12.5px] text-fg">{qor(r.rewardUqor)}</td>
                  <td className="num px-3 py-3 text-right font-mono text-[12.5px] text-fg-faint">{qor(r.feesUqor)}</td>
                  <td className="num px-3 py-3 text-right font-mono text-[12.5px] text-fg-muted">{qor(r.netUqor)}</td>
                  <td className="px-3 py-3 text-[12.5px] text-fg-muted">
                    <span title={r.rollups.join(", ")}>
                      {r.rollups.slice(0, 3).join(", ")}
                      {r.rollups.length > 3 && <span className="text-fg-faint"> +{r.rollups.length - 3}</span>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-[12.5px]">
                    <a
                      href={`${EXPLORER_TX}${r.lastTx}`}
                      target="_blank"
                      rel="noreferrer"
                      title={`${utc(r.lastAt)} · tx ${r.lastTx}`}
                      className="text-fg-muted underline decoration-line-strong underline-offset-4 transition-colors hover:text-fg"
                    >
                      {r.lastAt ? timeAgo(r.lastAt) : "tx"}
                    </a>
                  </td>
                </tr>
              ))}
          {rows && rows.length === 0 && (
            <tr>
              <td colSpan={COLS.length} className="px-4 py-10 text-center text-[13px] text-fg-faint">
                No fraud challenge has been upheld on testnet yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
