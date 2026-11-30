"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import type { CheckStatus, Evidence, HygieneBoard, HygieneCheck, HygieneResult } from "../../lib/pqc-hygiene";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx, type Tone } from "../ui";

/* ------------------------------------------------------------------------ */
/* Status vocabulary                                                        */
/* ------------------------------------------------------------------------ */

const TONE: Record<CheckStatus, Tone> = { pass: "ok", partial: "warn", fail: "bad", unknown: "idle" };
const SWATCH: Record<CheckStatus, string> = {
  pass: "bg-ok",
  partial: "bg-warn",
  fail: "bg-bad",
  unknown: "border border-line-strong bg-transparent",
};

const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
};

/* ------------------------------------------------------------------------ */
/* Data                                                                     */
/* ------------------------------------------------------------------------ */

function useHygiene() {
  const [board, setBoard] = useState<HygieneBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch("/api/pqc-hygiene", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setBoard(j as HygieneBoard);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const remeasure = useCallback(async (rollupId: string) => {
    setBusy(rollupId);
    setError(null);
    try {
      const r = await fetch(`/api/pqc-hygiene?rollup=${encodeURIComponent(rollupId)}&fresh=1`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setBoard((b) =>
        b
          ? {
              ...b,
              rollups: [...b.rollups.filter((x) => x.rollupId !== rollupId), j as HygieneResult].sort(
                (x, y) => y.score - x.score || x.rollupId.localeCompare(y.rollupId)
              ),
            }
          : b
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { board, error, busy, remeasure };
}

/* ------------------------------------------------------------------------ */
/* View                                                                     */
/* ------------------------------------------------------------------------ */

export function HygieneView({ initialRollup }: { initialRollup?: string }) {
  const { board, error, busy, remeasure } = useHygiene();
  const [selectedId, setSelectedId] = useState<string | undefined>(initialRollup);

  const rollups = useMemo(() => board?.rollups ?? [], [board]);
  const selected = rollups.find((r) => r.rollupId === selectedId) ?? rollups[0];

  return (
    <div className="flex flex-col gap-6">
      <HygieneIntro board={board} />

      {error && <Notice tone="bad">{error}</Notice>}

      <div className="grid gap-6 lg:grid-cols-12">
        <Panel
          className="lg:col-span-5"
          kicker="qorechain-diana · every rollup"
          title="Leaderboard"
          padded={false}
          actions={board && <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{rollups.length} rollups</span>}
        >
          <Leaderboard rollups={rollups} loading={!board && !error} selectedId={selected?.rollupId} onSelect={setSelectedId} />
          {board?.errors.length ? (
            <div className="border-t border-line px-4 py-3 text-[12px] text-fg-faint">
              Not scored: {board.errors.map((e) => `${e.rollupId} (${e.error})`).join("; ")}
            </div>
          ) : null}
        </Panel>

        <div className="lg:col-span-7">
          {selected ? (
            <RollupDetail result={selected} busy={busy === selected.rollupId} onRemeasure={() => remeasure(selected.rollupId)} />
          ) : (
            <Panel title="Detail">
              <p className="text-[13px] text-fg-faint">{board ? "No rollups scored." : "Measuring…"}</p>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function HygieneIntro({ board }: { board: HygieneBoard | null }) {
  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
      <div className="lg:col-span-8">
        <Kicker index="PQC">Hygiene score</Kicker>
        <h1 className="display-m mt-4 text-balance text-fg">
          Post-quantum posture, per rollup. <span className="text-fg-faint">Every point links to the fact that earned it.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[14px] leading-relaxed text-fg-muted">
          Nine checks read live from qorechain-diana: ML-DSA-87 identity (FIPS 204), ML-KEM-1024 (FIPS 203), x/multilayer
          anchoring, settlement receipts, hybrid-signed settlement txs, and whether settlement rests on quantum-breakable
          proofs. A check that cannot be read is shown as unknown and earns nothing; it is never counted as a fail.
        </p>
      </div>
      <div className="lg:col-span-4">
        <div className="flex flex-wrap gap-2 lg:justify-end">
          {(["pass", "partial", "fail", "unknown"] as CheckStatus[]).map((s) => (
            <Pill key={s} tone={TONE[s]}>
              {s}
            </Pill>
          ))}
        </div>
        <p className="mt-3 text-[12px] text-fg-faint lg:text-right">
          {board && board.rollups.length
            ? `Oldest measurement ${ago(board.rollups.reduce((m, r) => (r.measuredAt < m ? r.measuredAt : m), board.measuredAt))} · cached 10 min`
            : "First run measures every rollup live; this can take a few minutes."}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Leaderboard                                                              */
/* ------------------------------------------------------------------------ */

function Leaderboard({
  rollups,
  loading,
  selectedId,
  onSelect,
}: {
  rollups: HygieneResult[];
  loading: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="max-h-[760px] overflow-auto">
      <table className="w-full border-collapse text-left">
        <thead className="sticky top-0 z-10 bg-paper-2">
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            <th className="px-4 py-2 font-normal">Rollup</th>
            <th className="px-2 py-2 font-normal">Grade</th>
            <th className="px-2 py-2 font-normal">Score</th>
            <th className="px-4 py-2 font-normal">Checks</th>
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 8 }).map((_, i) => (
              <tr key={i} className="border-b border-line">
                <td colSpan={4} className="px-4 py-3">
                  <span className="block h-3 w-full animate-pulse rounded bg-surface-muted" />
                </td>
              </tr>
            ))}
          {rollups.map((r) => (
            <LeaderRow key={r.rollupId} r={r} selected={r.rollupId === selectedId} onSelect={() => onSelect(r.rollupId)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LeaderRow({ r, selected, onSelect }: { r: HygieneResult; selected: boolean; onSelect: () => void }) {
  return (
    <tr
      onClick={onSelect}
      className={cx(
        "cursor-pointer border-b border-line transition-colors last:border-b-0 hover:bg-surface",
        selected && "bg-surface"
      )}
    >
      <td className="px-4 py-2.5">
        <div className="font-mono text-[12.5px] text-fg">{r.rollupId}</div>
        <div className="mt-0.5 font-mono text-[10.5px] text-fg-faint">
          {r.executionVm}
          {r.status !== "active" && ` · ${r.status}`}
          {r.stale && " · refreshing"}
        </div>
      </td>
      <td className="px-2 py-2.5">
        <span className="num text-[18px] font-light text-fg">{r.grade}</span>
      </td>
      <td className="px-2 py-2.5">
        <ScoreBar score={r.score} />
      </td>
      <td className="px-4 py-2.5">
        <CheckSwatches checks={r.checks} />
      </td>
    </tr>
  );
}

function ScoreBar({ score, wide }: { score: number; wide?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className={cx("h-1.5 overflow-hidden rounded-full bg-surface-muted", wide ? "w-40" : "w-16")}>
        <div className="h-full rounded-full bg-fg/80" style={{ width: `${score}%` }} />
      </div>
      <span className="num w-7 text-right text-[12.5px] text-fg">{score}</span>
    </div>
  );
}

function CheckSwatches({ checks }: { checks: HygieneCheck[] }) {
  return (
    <div className="flex gap-[3px]">
      {checks.map((c) => (
        <span
          key={c.id}
          title={`${c.label}: ${c.status} (${fmtPts(c.earned)}/${c.weight})`}
          className={cx("h-2.5 w-2.5 rounded-[2px]", SWATCH[c.status])}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Detail                                                                   */
/* ------------------------------------------------------------------------ */

function RollupDetail({ result, busy, onRemeasure }: { result: HygieneResult; busy: boolean; onRemeasure: () => void }) {
  const counts = result.checks.reduce<Record<CheckStatus, number>>(
    (m, c) => ({ ...m, [c.status]: m[c.status] + 1 }),
    { pass: 0, partial: 0, fail: 0, unknown: 0 }
  );
  return (
    <Panel
      kicker={`${result.executionVm} · ${result.status}`}
      title={result.rollupId}
      actions={
        <Button variant="secondary" size="sm" onClick={onRemeasure} disabled={busy}>
          <RefreshCw className={cx("h-3.5 w-3.5", busy && "animate-spin")} /> {busy ? "Measuring" : "Re-measure"}
        </Button>
      }
    >
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <div className="flex items-baseline gap-3">
            <span className="num text-[56px] font-light leading-none tracking-[-0.03em] text-fg">{result.grade}</span>
            <span className="num text-[22px] font-light text-fg-muted">{result.score}/100</span>
          </div>
          <div className="mt-3">
            <ScoreBar score={result.score} wide />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(Object.keys(counts) as CheckStatus[])
              .filter((s) => counts[s] > 0)
              .map((s) => (
                <Pill key={s} tone={TONE[s]}>
                  {counts[s]} {s}
                </Pill>
              ))}
          </div>
        </div>
        <div>
          <Spec label="Creator">
            <Hex value={result.creator} head={12} tail={8} />
          </Spec>
          <Spec label="Unmeasured">{result.unmeasured ? `${result.unmeasured} pts` : "0"}</Spec>
          <Spec label="Measured">
            {ago(result.measuredAt)}
            {result.stale ? " · refreshing" : ""}
          </Spec>
          <Spec label="Took">{(result.ms / 1000).toFixed(1)} s</Spec>
        </div>
      </div>

      <ol className="mt-6 flex flex-col gap-3">
        {result.checks.map((c) => (
          <CheckCard key={c.id} c={c} />
        ))}
      </ol>
    </Panel>
  );
}

function CheckCard({ c }: { c: HygieneCheck }) {
  const [open, setOpen] = useState(c.status !== "pass");
  return (
    <li className="rounded-lg border border-line bg-paper">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
        aria-expanded={open}
      >
        <Pill tone={TONE[c.status]} className="w-[84px] justify-center">
          {c.status}
        </Pill>
        <span className="min-w-0 flex-1 truncate text-[13.5px] text-fg">{c.label}</span>
        <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{c.group}</span>
        <span className="num w-14 text-right text-[13px] text-fg">
          {fmtPts(c.earned)}
          <span className="text-fg-faint">/{c.weight}</span>
        </span>
      </button>
      {open && (
        <div className="border-t border-line px-4 py-3">
          <p className="text-[13px] leading-relaxed text-fg-muted">{c.why}</p>
          {c.error && (
            <p
              className={cx(
                "mt-2 break-words font-mono text-[11.5px]",
                c.status === "unknown" || c.status === "fail" ? "text-bad" : "text-fg-faint"
              )}
            >
              {c.error}
            </p>
          )}
          <div className="mt-3 flex flex-col gap-2">
            <EvidenceBlock e={c.evidence} />
            {c.extra?.map((e, i) => <EvidenceBlock key={i} e={e} />)}
          </div>
        </div>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------------ */
/* Evidence                                                                 */
/* ------------------------------------------------------------------------ */

function curlFor(e: Evidence): string | null {
  if (e.kind === "eth_call" && e.call) {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: e.call.to, data: e.call.data }, "latest"] });
    return `curl -s -X POST -H 'content-type: application/json' --data '${body}' ${e.call.rpc}`;
  }
  if (e.url) return `curl -s '${e.url}'`;
  return null;
}

function EvidenceBlock({ e }: { e: Evidence }) {
  const curl = curlFor(e);
  const value = e.value === null || e.value === undefined ? null : JSON.stringify(e.value, null, 2);
  return (
    <div className="rounded-md border border-line bg-paper-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="rounded border border-line-strong px-1.5 py-[1px] font-mono text-[10px] uppercase tracking-[0.1em] text-fg-muted">
          {e.kind === "eth_call" ? "eth_call" : e.kind}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted">{e.label}</span>
        {curl && <CopyButton text={curl} label="curl" />}
      </div>

      <div className="mt-2 flex flex-col gap-1">
        {e.url && <EvidenceLine label="GET" text={e.url} href={e.url} />}
        {e.urls?.map((u) => <EvidenceLine key={u} label="GET" text={u} href={u.includes("{") ? undefined : u} />)}
        {e.call && (
          <>
            <EvidenceLine label="RPC" text={e.call.rpc} />
            <EvidenceLine label="TO" text={e.call.to} />
            <EvidenceLine label="DATA" text={e.call.data} hex />
          </>
        )}
        {e.raw && <EvidenceLine label="RET" text={e.raw} hex />}
      </div>

      {value && (
        <pre className="mt-2 max-h-56 overflow-auto rounded bg-paper px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-muted">
          {value}
        </pre>
      )}
    </div>
  );
}

function EvidenceLine({ label, text, href, hex }: { label: string; text: string; href?: string; hex?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
      <span className="w-9 shrink-0 text-fg-faint">{label}</span>
      {hex ? (
        <Hex value={text} head={26} tail={12} className="min-w-0 text-fg" />
      ) : (
        <>
          <span className="min-w-0 truncate text-fg" title={text}>
            {text}
          </span>
          <CopyButton text={text} />
          {href && (
            <a href={href} target="_blank" rel="noreferrer" className="text-fg-faint hover:text-fg" aria-label="Open">
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </>
      )}
      {hex && <span className="shrink-0 text-fg-faint">{(text.length - 2) / 2} B</span>}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label ? `Copy ${label}` : "Copy"}
      className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-faint transition-colors hover:text-fg"
      onClick={(ev) => {
        ev.stopPropagation();
        void navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
      {label}
    </button>
  );
}

function Notice({ tone, children }: { tone: "bad" | "warn"; children: React.ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-lg border px-4 py-3 text-[13px]",
        tone === "bad" ? "border-bad/30 bg-bad-soft text-bad" : "border-warn/30 bg-warn-soft text-warn"
      )}
    >
      {children}
    </div>
  );
}
