"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "../ui";
import { badgeMarkdown } from "./use-health-board";

function Snippet({ label, code }: { label: string; code: string }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
        <span>{label}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(code);
            setDone(true);
            setTimeout(() => setDone(false), 1400);
          }}
          className="inline-flex items-center gap-1 normal-case tracking-normal transition-colors hover:text-fg"
        >
          {done ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
          {done ? "copied" : "copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-md border border-line bg-paper px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-fg-muted">
        {code}
      </pre>
    </div>
  );
}

/** "Add the badge to your README": live previews plus copyable markdown for a chosen rollup. */
export function BadgeBox({
  base,
  rollupIds,
  selected,
  onSelect,
}: {
  base: string;
  rollupIds: string[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const id = selected ?? rollupIds[0] ?? "your-rollup-id";
  const shields = `https://img.shields.io/endpoint?url=${encodeURIComponent(`${base}/badge/${id}.json`)}`;
  return (
    <section className="rounded-xl border border-line bg-paper-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <div className="kicker mb-1">Embed</div>
          <h3 className="text-[14px] font-medium text-fg">Add the badge to your README</h3>
        </div>
        {rollupIds.length > 0 && (
          <label className="flex items-center gap-2 font-mono text-[11px] text-fg-faint">
            rollup
            <select
              value={id}
              onChange={(e) => onSelect(e.target.value)}
              className="rounded-md border border-line-strong bg-paper px-2 py-1 font-mono text-[12px] text-fg outline-none focus:border-line-bold"
            >
              {rollupIds.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      <div className="grid gap-6 p-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-4">
          <p className="text-[13px] leading-relaxed text-fg-muted">
            Each badge is checked live: Qorva re-executes your rollup&apos;s settled batches against the chain, or verifies
            the latest batch&apos;s settlement receipt, and caches the answer for five minutes.
          </p>
          <div className={cx("mt-5 flex flex-col items-start gap-2.5", !base && "invisible")}>
            {base && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/badge/${id}.svg`} alt={`qorva replay badge for ${id}`} height={20} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/badge/${id}.svg?type=receipt`} alt={`qorva receipt badge for ${id}`} height={20} />
              </>
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-8">
          <Snippet label="Replay badge · markdown" code={badgeMarkdown(base, id)} />
          <Snippet label="Receipt badge · markdown" code={badgeMarkdown(base, id, "receipt")} />
          <Snippet label="shields.io endpoint" code={`![qorva](${shields})`} />
        </div>
      </div>
    </section>
  );
}
