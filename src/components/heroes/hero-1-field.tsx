"use client";

import Link from "next/link";
import React, { useMemo } from "react";

import { Button } from "../ui";
import { fmt } from "../use-network";
import { AnchorField } from "./anchor-field";
import { Accent, RiseWords, useLiveReceipt, useRollups, type ReceiptResult } from "./shared";

const CHECK_LABEL: Record<string, string> = {
  rollupLayerBinding: "Rollup ↔ layer",
  batchStateRoot: "Batch state root",
  anchorOnChain: "Anchor on chain",
  creatorAuthority: "Signer key from chain",
  pqcSignature: "ML-DSA-87 signature",
  chainBinding: "Chain binding",
};

const short = (h: string, a = 8, b = 6) => (h.length > a + b + 1 ? `${h.slice(0, a)}…${h.slice(-b)}` : h);

/** A settlement receipt on ivory paper that prints itself from the live chain. */
function ReceiptPaper({ res }: { res: ReceiptResult | null }) {
  const r = res?.receipt;
  const v = res?.verification;
  const rows: [string, string][] = r
    ? [
        ["Rollup", r.rollupId],
        ["Batch", `#${r.batchIndex}`],
        ["State root", short(r.stateRoot.replace(/^0x/, ""), 10, 8)],
        ["Signature", `${r.algorithm} · ${fmt(r.pqcSignature.length / 2)} B`],
        ["Anchored", `block ${fmt(r.mainChainHeight)}`],
      ]
    : [];
  const checks = v ? Object.entries(v.checks) : [];
  return (
    <div className="relative">
      <div className="hx-float relative">
        <div className="relative bg-[#ecebe6] px-7 pb-6 pt-5 text-[#121212] shadow-[0_30px_60px_-30px_rgba(0,0,0,0.9)]">
          <div className="hx-perf absolute -top-[7px] left-0 right-0 text-[#ecebe6]" />
          <div className="hx-scan" />
          <div className="flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#4b4b4b]">
            <span>Qorva · settlement receipt</span>
            <span>{r ? `v2 · ${r.chainId ?? "qorechain-diana"}` : "building…"}</span>
          </div>
          <div className="mt-2 h-px bg-[#121212]" />
          <div className="mt-4 text-[22px] font-medium tracking-[-0.02em]">Anchored with ML-DSA-87</div>
          <div className="mt-1 font-mono text-[11px] text-[#5a5a5a]">
            {r ? new Date(r.anchoredAt * 1000).toISOString().replace("T", " · ").slice(0, 21) + " UTC" : "reading the testnet…"}
          </div>
          <dl className="mt-4">
            {(r ? rows : Array.from({ length: 5 }, () => ["", ""] as [string, string])).map(([k, val], i) => (
              <div
                key={i}
                className="hx-print flex items-baseline justify-between gap-4 border-b border-[#121212]/10 py-2"
                style={{ "--i": i } as React.CSSProperties}
              >
                <dt className="text-[13px]">{k || <span className="inline-block h-3 w-20 bg-[#121212]/10" />}</dt>
                <dd className="font-mono text-[12px] text-[#2a2a2a]">{val || <span className="inline-block h-3 w-28 bg-[#121212]/10" />}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1">
            {checks.map(([k, ok], i) => (
              <li key={k} className="hx-print flex items-center gap-2 font-mono text-[11px]" style={{ "--i": i, "--base": "700ms" } as React.CSSProperties}>
                <span className={ok ? "text-[#15803d]" : "text-[#b91c1c]"}>{ok ? "✓" : "✗"}</span>
                <span className="text-[#333]">{CHECK_LABEL[k] ?? k}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex items-end justify-between border-t border-[#121212] pt-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#4b4b4b]">
            <span>Signer {r ? short(r.creator, 8, 4) : "—"}</span>
            <span>{v?.signBytesVersion ? `sign bytes ${v.signBytesVersion}` : ""}</span>
          </div>
          {v && (
            <div
              className={`hx-stamp absolute right-6 top-[44%] rounded-sm border-[2.5px] px-3 py-1 font-mono text-[15px] font-medium uppercase tracking-[0.18em] ${v.valid ? "border-[#15803d] text-[#15803d]" : "border-[#b91c1c] text-[#b91c1c]"}`}
              style={{ "--d": "1700ms" } as React.CSSProperties}
            >
              {v.valid ? "Valid on chain" : "Not valid"}
            </div>
          )}
        </div>
      </div>
      <div className="hx-float-shadow" />
      <p className="mt-10 text-[12.5px] leading-relaxed text-fg-faint">
        Built from the testnet a moment ago and verified field by field.{" "}
        {r && (
          <Link href={`/receipt/${r.rollupId}/${r.batchIndex}`} className="hx-link text-fg-muted">
            Open this receipt
          </Link>
        )}
      </p>
    </div>
  );
}

/** Marks the field types where a pulse lands: real rollup ids, batch numbers, state roots and anchor facts. */
export function useFieldMarks() {
  const { rollups } = useRollups();
  return useMemo(() => {
    const out: { text: string; ok?: boolean }[] = [];
    for (const r of rollups) {
      if (!r.latestBatch) continue;
      out.push({ text: `${r.rollupId} #${r.latestBatch.batchIndex}` });
      out.push({ text: `root ${r.latestBatch.stateRoot.slice(0, 6)}…${r.latestBatch.stateRoot.slice(-4)}` });
      if (r.anchorStatus === "verified") out.push({ text: "ANCHORED · ML-DSA-87", ok: true });
      if (r.executionVm === "qledger-v1") out.push({ text: "RE-EXECUTABLE · qledger-v1" });
    }
    return out;
  }, [rollups]);
}

/** The page-wide field, fixed behind every section (the landing page renders this once). */
export function PageField() {
  const marks = useFieldMarks();
  return <AnchorField marks={marks} fixed className="z-0" />;
}

export function HeroField({ withField = true }: { withField?: boolean }) {
  const { rollups } = useRollups();
  const res = useLiveReceipt();
  const marks = useFieldMarks();
  const batches = rollups.reduce((s, r) => s + (r.batchCount || 0), 0);

  return (
    <section className="relative min-h-[100svh] overflow-hidden">
      {withField && <AnchorField marks={marks} />}
      <div className="relative mx-auto grid max-w-page items-center gap-16 px-6 pb-24 pt-16 lg:grid-cols-12 lg:pt-24">
        <div className="lg:col-span-7">
          <div className="hx-in font-mono text-[11px] uppercase tracking-[0.16em] text-fg-faint" style={{ "--d": "60ms" } as React.CSSProperties}>
            Rollup devtools · QoreChain testnet
          </div>
          <h1 className="mt-6 text-[clamp(3rem,7vw,6.4rem)] font-light leading-[0.98] tracking-[-0.04em] text-fg">
            <RiseWords text="Every rollup," start={120} />
            <br />
            <RiseWords text="re-executed." start={260} className="text-fg-faint" />
            <br />
            <RiseWords text="Every root" start={400} />{" "}
            <span className="hx-rw">
              <span style={{ "--d": "520ms" } as React.CSSProperties}>
                <Accent className="text-ok">proven.</Accent>
              </span>
            </span>
          </h1>
          <p className="hx-in mt-8 max-w-[34rem] text-[17px] leading-[1.6] text-fg-muted" style={{ "--d": "700ms" } as React.CSSProperties}>
            Qorva forks any QoreChain rollup from its L1 inbox, replays it batch by batch and checks every state root and
            ML-DSA-87 anchor against the chain. Quantum-safe settlement you can verify yourself.
          </p>
          <div className="hx-in mt-9 flex flex-wrap items-center gap-3" style={{ "--d": "820ms" } as React.CSSProperties}>
            <Button href="/console">
              Open the console
            </Button>
            <Button href="/receipt" variant="secondary">
              Verify a receipt
            </Button>
          </div>
          <div className="hx-in mt-12 grid max-w-[34rem] grid-cols-3 border-t border-line pt-5" style={{ "--d": "940ms" } as React.CSSProperties}>
            {[
              ["Rollups watched", rollups.length ? fmt(rollups.length) : "—"],
              ["Batches settled", batches ? fmt(batches) : "—"],
              ["Anchors verified", rollups.length ? fmt(rollups.filter((r) => r.anchorStatus === "verified").length) : "—"],
            ].map(([k, v]) => (
              <div key={k}>
                <div className="num text-[26px] font-light tracking-[-0.02em]">{v}</div>
                <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-fg-faint">{k}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="hx-in lg:col-span-5" style={{ "--d": "400ms" } as React.CSSProperties}>
          <ReceiptPaper res={res} />
        </div>
      </div>
    </section>
  );
}
