"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import type {
  CheckStatus,
  LivenessState,
  ReliabilityBoard,
  ReliabilityResult,
  ScoreComponent,
  Source,
  Stats,
  TimelineRow,
} from "../../lib/reliability";
import { Select } from "../select";
import { Button, Kicker, Panel, Pill, Spec, cx, type Tone } from "../ui";

/* ------------------------------------------------------------------------ */
/* Vocabulary + formatting                                                  */
/* ------------------------------------------------------------------------ */

type CompStatus = CheckStatus | "info";
const TONE: Record<CompStatus, Tone> = { pass: "ok", partial: "warn", fail: "bad", unknown: "idle", info: "idle" };
const LIVE_TONE: Record<LivenessState, Tone> = { active: "ok", quiet: "warn", dormant: "bad", "no-batches": "bad", unknown: "idle" };

const DASH = "—";
const n0 = (x: number) => x.toLocaleString("en-US");
const pct = (r: number | null | undefined) => (r == null ? DASH : `${(r * 100).toFixed(r === 1 || r === 0 ? 0 : 1)}%`);
const pts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(n * 10 === Math.round(n * 10) ? 1 : 2));
function dur(s: number | null | undefined) {
  if (s == null) return DASH;
  const a = Math.abs(s);
  if (a < 120) return `${Math.round(s)} s`;
  if (a < 7200) return `${(s / 60).toFixed(a < 600 ? 1 : 0)} min`;
  if (a < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} d`;
}
const blk = (b: number | null | undefined) => (b == null ? DASH : `${n0(Math.round(b * 10) / 10)} blk`);
const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
};
const statTriple = (s: Stats, f: (x: number | null) => string) => (s.n ? `${f(s.median)} · ${f(s.p90)} · ${f(s.max)}` : DASH);

/* ------------------------------------------------------------------------ */
/* Data                                                                     */
/* ------------------------------------------------------------------------ */

function useReliability() {
  const [board, setBoard] = useState<ReliabilityBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch("/api/reliability", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setBoard(j as ReliabilityBoard);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const remeasure = useCallback(async (rollupId: string) => {
    setBusy(rollupId);
    setError(null);
    try {
      const r = await fetch(`/api/reliability?rollup=${encodeURIComponent(rollupId)}&fresh=1`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setBoard((b) =>
        b
          ? {
              ...b,
              rollups: [...b.rollups.filter((x) => x.rollupId !== rollupId), j as ReliabilityResult].sort(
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

export function ReliabilityView({ initialRollup }: { initialRollup?: string }) {
  const { board, error, busy, remeasure } = useReliability();
  const [selectedId, setSelectedId] = useState<string | undefined>(initialRollup);
  const rollups = useMemo(() => board?.rollups ?? [], [board]);
  const selected = rollups.find((r) => r.rollupId === selectedId) ?? rollups[0];

  return (
    <div className="flex flex-col gap-6">
      <Intro board={board} />
      {error && <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}

      <Panel
        kicker="qorechain-diana · every rollup"
        title="Leaderboard"
        padded={false}
        actions={board && <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{rollups.length} rollups</span>}
      >
        <Leaderboard rollups={rollups} loading={!board && !error} selectedId={selected?.rollupId} onSelect={setSelectedId} />
        {board?.errors.length ? (
          <div className="border-t border-line px-4 py-3 text-[12px] text-fg-faint">
            Not measured: {board.errors.map((e) => `${e.rollupId} (${e.error})`).join("; ")}
          </div>
        ) : null}
      </Panel>

      {selected ? (
        <Detail
          r={selected}
          options={rollups.map((x) => ({ value: x.rollupId, label: x.rollupId, hint: `${x.score}` }))}
          onSelect={setSelectedId}
          busy={busy === selected.rollupId}
          onRemeasure={() => remeasure(selected.rollupId)}
        />
      ) : (
        <Panel title="Detail">
          <p className="text-[13px] text-fg-faint">{board ? "No rollups measured." : "Measuring every rollup…"}</p>
        </Panel>
      )}
    </div>
  );
}

function Intro({ board }: { board: ReliabilityBoard | null }) {
  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
      <div className="lg:col-span-8">
        <Kicker index="REL">Reliability scorecard</Kicker>
        <h1 className="display-m mt-4 text-balance text-fg">
          How each rollup actually runs. <span className="text-fg-faint">Measured from chain data, never estimated.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[14px] leading-relaxed text-fg-muted">
          Batch cadence, submission-to-anchor latency on x/multilayer, finality versus fraud-proof removals, how much of the
          time a rollup is open to challenge, and liveness. Every value links to the REST read, RPC call or tx-index query
          it came from; a value that cannot be measured is shown as {DASH} and earns nothing.
        </p>
      </div>
      <div className="lg:col-span-4">
        <div className="flex flex-wrap gap-2 lg:justify-end">
          <Pill tone="ok">good</Pill>
          <Pill tone="warn">partial</Pill>
          <Pill tone="bad">bad</Pill>
          <Pill tone="idle">unknown</Pill>
        </div>
        <p className="mt-3 text-[12px] text-fg-faint lg:text-right">
          {board && board.rollups.length
            ? `Oldest measurement ${ago(board.rollups.reduce((m, r) => (r.measuredAt < m ? r.measuredAt : m), board.measuredAt))} · cached 10 min`
            : "First run measures every rollup live."}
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
  rollups: ReliabilityResult[];
  loading: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const th = "px-3 py-2 font-normal";
  return (
    <div className="max-h-[620px] overflow-auto">
      <table className="w-full min-w-[860px] border-collapse text-left">
        <thead className="sticky top-0 z-10 bg-paper-2">
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            <th className="px-4 py-2 font-normal">Rollup</th>
            <th className={th}>Score</th>
            <th className={th} title="Median and p90 interval between consecutive batches">Cadence</th>
            <th className={th} title="Share of batches with a matching x/multilayer anchor · median submission-to-anchor latency">Anchoring</th>
            <th className={th} title="Share of batches finalized rather than removed by an upheld fraud proof">Finality</th>
            <th className={th} title="Fraction of the observed period with at least one batch open to challenge">Window</th>
            <th className="px-4 py-2 font-normal">Liveness</th>
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 8 }).map((_, i) => (
              <tr key={i} className="border-b border-line">
                <td colSpan={7} className="px-4 py-3">
                  <span className="block h-3 w-full animate-pulse rounded bg-surface-muted" />
                </td>
              </tr>
            ))}
          {rollups.map((r) => (
            <Row key={r.rollupId} r={r} selected={r.rollupId === selectedId} onSelect={() => onSelect(r.rollupId)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ratioTone = (r: number | null | undefined): string =>
  r == null ? "text-fg-faint" : r >= 1 ? "text-ok" : r > 0 ? "text-warn" : "text-bad";

function Row({ r, selected, onSelect }: { r: ReliabilityResult; selected: boolean; onSelect: () => void }) {
  const m = r.metrics;
  const anchoredShare = m.anchoring.neverAnchoredShare == null ? null : 1 - m.anchoring.neverAnchoredShare;
  const sub = "mt-0.5 font-mono text-[10.5px] text-fg-faint";
  return (
    <tr onClick={onSelect} className={cx("cursor-pointer border-b border-line transition-colors last:border-b-0 hover:bg-surface", selected && "bg-surface")}>
      <td className="px-4 py-2.5">
        <div className="font-mono text-[12.5px] text-fg">{r.rollupId}</div>
        <div className={sub}>
          {r.executionVm} · {r.settlementMode}
          {r.status !== "active" && ` · ${r.status}`}
          {r.stale && " · refreshing"}
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <ScoreBar score={r.score} />
          <span className="num text-[14px] font-light text-fg-muted">{r.grade}</span>
        </div>
        {r.unmeasured > 0 && <div className={sub}>{r.unmeasured} pts unmeasured</div>}
      </td>
      <td className="px-3 py-2.5">
        <div className="num text-[12.5px] text-fg">{dur(m.cadence.secs.median)}</div>
        <div className={sub}>p90 {dur(m.cadence.secs.p90)}</div>
      </td>
      <td className="px-3 py-2.5">
        <div className={cx("num text-[12.5px]", ratioTone(anchoredShare))}>
          {pct(anchoredShare)}
          {m.anchoring.mode === "tx-index-fallback" && <span className="text-fg-faint"> (count)</span>}
        </div>
        <div className={sub}>{m.anchoring.latencyBlocks.n ? `${blk(m.anchoring.latencyBlocks.median)} median` : DASH}</div>
      </td>
      <td className="px-3 py-2.5">
        <div className={cx("num text-[12.5px]", ratioTone(m.finality.finalizedShare))}>{pct(m.finality.finalizedShare)}</div>
        <div className={sub}>
          {m.finality.removed ? `${m.finality.removed} removed` : "0 removed"}
          {m.finality.inWindow ? ` · ${m.finality.inWindow} open` : ""}
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="num text-[12.5px] text-fg">{m.window.mode === "none" ? "n/a" : pct(m.window.coverage)}</div>
        <div className={sub}>{m.window.upheld ? `${m.window.upheld} upheld` : "0 upheld"}</div>
      </td>
      <td className="px-4 py-2.5">
        <Pill tone={LIVE_TONE[m.liveness.state]}>{m.liveness.state}</Pill>
        <div className={sub}>{m.cadence.sinceLastSecs == null ? DASH : `last ${dur(m.cadence.sinceLastSecs)} ago`}</div>
      </td>
    </tr>
  );
}

function ScoreBar({ score, wide }: { score: number; wide?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className={cx("h-1.5 overflow-hidden rounded-full bg-surface-muted", wide ? "w-40" : "w-14")}>
        <div className="h-full rounded-full bg-fg/80" style={{ width: `${score}%` }} />
      </div>
      <span className="num w-7 text-right text-[12.5px] text-fg">{score}</span>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Detail                                                                   */
/* ------------------------------------------------------------------------ */

function Detail({
  r,
  options,
  onSelect,
  busy,
  onRemeasure,
}: {
  r: ReliabilityResult;
  options: { value: string; label: string; hint?: string }[];
  onSelect: (id: string) => void;
  busy: boolean;
  onRemeasure: () => void;
}) {
  return (
    <Panel
      kicker={`${r.executionVm} · ${r.settlementMode} · ${r.status}`}
      title={r.rollupId}
      actions={
        <>
          <Select value={r.rollupId} onChange={onSelect} options={options} size="sm" className="w-36 sm:w-56" aria-label="Rollup" />
          <Button variant="secondary" size="sm" onClick={onRemeasure} disabled={busy}>
            {busy ? "Measuring…" : "Re-measure"}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="flex items-baseline gap-3">
            <span className="num text-[56px] font-light leading-none tracking-[-0.03em] text-fg">{r.score}</span>
            <span className="num text-[22px] font-light text-fg-muted">/100 · {r.grade}</span>
          </div>
          <div className="mt-3">
            <ScoreBar score={r.score} wide />
          </div>
          <p className="mt-3 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            Tip {n0(r.tip.height)} · measured {ago(r.measuredAt)}
            {r.stale ? " · refreshing" : ""} · {(r.ms / 1000).toFixed(1)} s{r.unmeasured ? ` · ${r.unmeasured} pts unmeasured` : ""}
          </p>
          <ol className="mt-5 flex flex-col">
            {r.components.map((c) => (
              <ComponentRow key={c.id} c={c} />
            ))}
          </ol>
        </div>
        <div className="lg:col-span-7">
          <Timeline r={r} />
        </div>
      </div>

      <div className="mt-6 grid gap-4 xl:grid-cols-2">
        <CadenceCard r={r} />
        <AnchorCard r={r} />
        <FinalityCard r={r} />
        <WindowCard r={r} />
        <LivenessCard r={r} />
      </div>
    </Panel>
  );
}

function ComponentRow({ c }: { c: ScoreComponent }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-line last:border-b-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-3 py-2 text-left">
        <Pill tone={TONE[c.status]} className="w-[78px] justify-center">
          {c.status}
        </Pill>
        <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{c.label}</span>
        <span className="num w-16 text-right text-[12.5px] text-fg">
          {c.weight ? (
            <>
              {pts(c.earned)}
              <span className="text-fg-faint">/{c.weight}</span>
            </>
          ) : (
            <span className="text-fg-faint">weight 0</span>
          )}
        </span>
      </button>
      {open && (
        <p className="pb-3 pl-[90px] text-[12.5px] leading-relaxed text-fg-muted">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{c.basis} · </span>
          {c.why}
        </p>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------------ */
/* Timeline chart: submission → anchor → finality, per batch                */
/* ------------------------------------------------------------------------ */

const ROWS = 40;

function Timeline({ r }: { r: ReliabilityResult }) {
  const rows = r.timeline.slice(-ROWS);
  if (!rows.length) {
    return (
      <div className="flex h-full min-h-[200px] items-center justify-center rounded-lg border border-line bg-paper text-[13px] text-fg-faint">
        No batches to chart.
      </div>
    );
  }
  const endOf = (t: TimelineRow) => t.finalizedAt ?? t.removedAt ?? r.tip.height;
  const x0 = Math.min(...rows.map((t) => t.submittedAt));
  const x1 = Math.max(r.tip.height, ...rows.map(endOf));
  const span = Math.max(1, x1 - x0);
  const W = 640;
  const L = 52;
  const Rp = 12;
  const rowH = rows.length > 24 ? 9 : 14;
  const top = 8;
  const H = top + rows.length * rowH + 30;
  const x = (h: number) => L + ((h - x0) / span) * (W - L - Rp);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(x0 + f * span));

  return (
    <figure className="rounded-lg border border-line bg-paper p-3">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
        <span className="text-fg-muted">Latest {rows.length} batches · block height</span>
        <Legend shape="sub">submitted</Legend>
        <Legend shape="anchor">anchored</Legend>
        <Legend shape="final">finalized</Legend>
        <Legend shape="open">in window</Legend>
        <Legend shape="bad">removed / unanchored</Legend>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Batch timeline for ${r.rollupId}`}>
        {ticks.map((h, i) => (
          <g key={i}>
            <line x1={x(h)} x2={x(h)} y1={top - 4} y2={H - 24} className="stroke-line" strokeWidth={1} />
            <text x={x(h)} y={H - 10} textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"} className="fill-fg-faint font-mono" fontSize={9}>
              {n0(h)}
            </text>
          </g>
        ))}
        <line x1={x(r.tip.height)} x2={x(r.tip.height)} y1={top - 4} y2={H - 24} className="stroke-fg-faint" strokeDasharray="2 3" strokeWidth={1} />
        {rows.map((t, i) => {
          const y = top + i * rowH + rowH / 2;
          const xs = x(t.submittedAt);
          const xe = x(endOf(t));
          const lineCls =
            t.status === "removed" || t.status === "overdue" ? "stroke-bad" : t.status === "in-window" ? "stroke-warn" : "stroke-fg-faint";
          const tip = [
            `#${t.batchIndex} · ${t.status}`,
            `submitted at ${n0(t.submittedAt)}${t.submittedTime ? ` (${new Date(t.submittedTime * 1000).toISOString().replace(".000", "")})` : ""}`,
            t.anchor === "anchored" ? `anchored at ${n0(t.anchorHeight!)} (+${t.anchorHeight! - t.submittedAt} blk)` : t.anchor === "missing" ? "never anchored" : t.anchor === "n/a" ? "removed batch" : "anchor not determinable (outside the tx-index sample)",
            t.finalizedAt ? `finalized at ${n0(t.finalizedAt)} (+${n0(t.finalizedAt - t.submittedAt)} blk)` : t.removedAt ? `removed at ${n0(t.removedAt)} (upheld fraud proof)` : t.windowCloseTime ? `window closes ${new Date(t.windowCloseTime * 1000).toISOString().replace(".000", "")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
          return (
            <g key={`${t.batchIndex}-${t.submittedAt}`}>
              <title>{tip}</title>
              <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="transparent" />
              {(rowH > 10 || i % 2 === rows.length % 2 || i === rows.length - 1) && (
                <text x={L - 8} y={y + 3} textAnchor="end" className="fill-fg-faint font-mono" fontSize={rowH > 10 ? 9.5 : 8.5}>
                  #{t.batchIndex}
                </text>
              )}
              <line x1={xs} x2={Math.max(xe, xs + 1)} y1={y} y2={y} className={lineCls} strokeWidth={t.status === "finalized" ? 1 : 1.5} strokeDasharray={t.status === "in-window" ? "3 2" : undefined} />
              {t.finalizedAt != null && <rect x={xe - 2} y={y - 2.5} width={4} height={5} className="fill-ok" />}
              {t.removedAt != null && <path d={`M${xe - 2.5} ${y - 2.5} L${xe + 2.5} ${y + 2.5} M${xe + 2.5} ${y - 2.5} L${xe - 2.5} ${y + 2.5}`} className="stroke-bad" strokeWidth={1.4} />}
              <circle cx={xs} cy={y} r={2.2} className="fill-fg" />
              {t.anchor === "anchored" && t.anchorHeight != null && (
                <path d={`M${x(t.anchorHeight)} ${y - 3.2} L${x(t.anchorHeight) + 3.2} ${y} L${x(t.anchorHeight)} ${y + 3.2} L${x(t.anchorHeight) - 3.2} ${y} Z`} className="fill-none stroke-fg" strokeWidth={1} />
              )}
              {t.anchor === "missing" && <circle cx={xs} cy={y} r={4} className="fill-none stroke-bad" strokeWidth={1.2} />}
            </g>
          );
        })}
      </svg>
      <p className="mt-2 text-[11.5px] leading-relaxed text-fg-faint">
        Each row runs from submission to finality (green), removal (red ×) or the chain tip (dashed line, still open). The diamond
        marks the x/multilayer anchor; a red ring marks a batch with no anchor. Hover a row for heights and times.
      </p>
    </figure>
  );
}

function Legend({ shape, children }: { shape: "sub" | "anchor" | "final" | "open" | "bad"; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
        {shape === "sub" && <circle cx="7" cy="5" r="2.4" className="fill-fg" />}
        {shape === "anchor" && <path d="M7 1.5 L10.5 5 L7 8.5 L3.5 5 Z" className="fill-none stroke-fg" strokeWidth={1} />}
        {shape === "final" && <rect x="5" y="2.5" width="4" height="5" className="fill-ok" />}
        {shape === "open" && <line x1="1" x2="13" y1="5" y2="5" className="stroke-warn" strokeWidth={1.5} strokeDasharray="3 2" />}
        {shape === "bad" && <circle cx="7" cy="5" r="3.6" className="fill-none stroke-bad" strokeWidth={1.2} />}
      </svg>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* Metric cards                                                             */
/* ------------------------------------------------------------------------ */

function MetricCard({ title, note, sources, children }: { title: string; note?: React.ReactNode; sources: Source[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-lg border border-line bg-paper">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h4 className="text-[13px] font-medium text-fg">{title}</h4>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint transition-colors hover:text-fg"
        >
          {open ? "Hide sources" : `Sources (${sources.length})`}
        </button>
      </header>
      <div className="px-4 py-1">{children}</div>
      {note && <p className="border-t border-line px-4 py-2.5 text-[11.5px] leading-relaxed text-fg-faint">{note}</p>}
      {open && (
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
          {sources.map((s, i) => (
            <SourceBlock key={i} s={s} />
          ))}
        </div>
      )}
    </section>
  );
}

const V = ({ children, tone }: { children: React.ReactNode; tone?: string }) => <span className={tone}>{children}</span>;

function CadenceCard({ r }: { r: ReliabilityResult }) {
  const c = r.metrics.cadence;
  return (
    <MetricCard
      title="Batch cadence"
      sources={c.sources}
      note={
        <>
          Intervals between consecutive submissions, ordered by submission height{c.removedIncluded ? `, including ${c.removedIncluded} later-removed batch(es)` : ""}. Median · p90 (nearest rank) · max.
        </>
      }
    >
      <Spec label="Submissions">{n0(c.submissions)}</Spec>
      <Spec label="Interval (time)">{statTriple(c.secs, dur)}</Spec>
      <Spec label="Interval (blocks)">{statTriple(c.blocks, blk)}</Spec>
      <Spec label="Intervals ≤ 1 h">
        <V tone={ratioTone(c.onCadenceShare)}>{pct(c.onCadenceShare)}</V>
        {c.secs.n ? <span className="text-fg-faint"> of {n0(c.secs.n)}</span> : null}
      </Spec>
      <Spec label="Since last batch">
        {dur(c.sinceLastSecs)} <span className="text-fg-faint">· {blk(c.sinceLastBlocks)}</span>
        {c.lastBatchIndex != null && <span className="text-fg-faint"> · #{c.lastBatchIndex}</span>}
      </Spec>
    </MetricCard>
  );
}

function AnchorCard({ r }: { r: ReliabilityResult }) {
  const a = r.metrics.anchoring;
  const share = a.neverAnchoredShare == null ? null : 1 - a.neverAnchoredShare;
  const fallback = a.mode === "tx-index-fallback";
  return (
    <MetricCard
      title="Submission → anchor"
      sources={a.sources}
      note={
        fallback ? (
          <>
            The node cannot serve this layer&apos;s anchor list ({(a.error ?? "").slice(0, 140)}). Anchored share is a count of
            state_anchored events in the tx index over batches, which cannot name gaps; latency and exact gaps come from the latest{" "}
            {a.sample?.events ?? 0} state_anchored txs
            {a.sample ? ` (heights ${n0(a.sample.fromHeight)}–${n0(a.sample.toHeight)}, ${a.sample.batchesInWindow} batches, ${a.sample.neverAnchoredInWindow} unanchored)` : ""}.
          </>
        ) : (
          <>An anchor counts only at layer_height = batch index with the batch&apos;s own state root, recorded at or after submission.</>
        )
      }
    >
      <Spec label="Anchored">
        <V tone={ratioTone(share)}>{pct(share)}</V>
        {a.anchored != null && (
          <span className="text-fg-faint">
            {" "}
            · {n0(a.anchored)}/{n0(a.surviving)}
            {fallback ? " (count)" : ""}
          </span>
        )}
      </Spec>
      <Spec label="Never anchored">
        {a.neverAnchored == null ? DASH : <V tone={a.neverAnchored ? "text-bad" : undefined}>{n0(a.neverAnchored)}</V>}
        {a.neverAnchoredIdx.length > 0 && (
          <span className="text-fg-faint">
            {" "}
            · {a.neverAnchoredIdx.slice(0, 6).map((i) => `#${i}`).join(", ")}
            {a.neverAnchoredIdx.length > 6 ? ` +${a.neverAnchoredIdx.length - 6}` : ""}
            {fallback ? " in sample" : ""}
          </span>
        )}
      </Spec>
      <Spec label="Latency (blocks)">{statTriple(a.latencyBlocks, blk)}</Spec>
      <Spec label="Latency (time)">{statTriple(a.latencySecs, dur)}</Spec>
      <Spec label="Within 10 blocks">
        <V tone={ratioTone(a.promptShare)}>{pct(a.promptShare)}</V>
        {a.latencyBlocks.n ? <span className="text-fg-faint"> of {n0(a.latencyBlocks.n)} measured</span> : null}
      </Spec>
    </MetricCard>
  );
}

function FinalityCard({ r }: { r: ReliabilityResult }) {
  const f = r.metrics.finality;
  const consistent = f.txIndexSubmissions == null ? null : f.txIndexSubmissions === f.total;
  return (
    <MetricCard
      title="Finality"
      sources={f.sources}
      note={
        <>
          Rejected batches are deleted and their index reused, so removals are counted from rdk_fraud_upheld events. Finalization lag in time
          is read for the latest {f.lagSecs.n || "—"} finalized batches only (block time at finalized_at).
        </>
      }
    >
      <Spec label="Finalized / removed">
        <V tone={ratioTone(f.finalizedShare)}>{pct(f.finalizedShare)}</V>
        <span className="text-fg-faint">
          {" "}
          · {n0(f.finalized)} finalized · <span className={f.removed ? "text-bad" : undefined}>{n0(f.removed)} removed</span>
          {f.removedAnchored ? ` (${f.removedAnchored} had been anchored)` : ""}
        </span>
      </Spec>
      <Spec label="In window now">{n0(f.inWindow)}</Spec>
      <Spec label="Overdue">
        <V tone={f.overdue ? "text-bad" : undefined}>{n0(f.overdue)}</V>
        {f.overdueIdx.length > 0 && <span className="text-fg-faint"> · {f.overdueIdx.slice(0, 6).map((i) => `#${i}`).join(", ")}</span>}
      </Spec>
      <Spec label="Lag (blocks)">{statTriple(f.lagBlocks, blk)}</Spec>
      <Spec label="Lag (time, sample)">{statTriple(f.lagSecs, dur)}</Spec>
      <Spec label="Tx-index submissions">
        {f.txIndexSubmissions == null ? DASH : n0(f.txIndexSubmissions)}
        {consistent != null && <span className={consistent ? "text-fg-faint" : "text-warn"}> · {consistent ? "= surviving + removed" : `≠ ${n0(f.total)} counted`}</span>}
      </Spec>
    </MetricCard>
  );
}

function WindowCard({ r }: { r: ReliabilityResult }) {
  const w = r.metrics.window;
  const unit = w.mode === "blocks" ? blk : dur;
  return (
    <MetricCard
      title="Challenge-window coverage"
      sources={w.sources}
      note={
        w.mode === "none" ? (
          <>Validity-proof settlement: no challenge window, so coverage does not apply.</>
        ) : (
          <>
            Union of [submission, submission + window) over every batch (cut short at removal), divided by the period from the first
            submission to the chain tip. Informational: it is how often watchers must be online, not a score input.
          </>
        )
      }
    >
      <Spec label="Window">{w.windowSecs == null ? DASH : w.windowSecs ? `${dur(w.windowSecs)} (${w.mode})` : "none"}</Spec>
      <Spec label="Open to challenge">{w.mode === "none" ? "n/a" : pct(w.coverage)}</Spec>
      <Spec label="Open / observed">
        {w.openUnits == null || w.observedFrom == null || w.observedTo == null ? DASH : `${unit(w.openUnits)} of ${unit(w.observedTo - w.observedFrom)}`}
      </Spec>
      <Spec label="Batches open now">{n0(w.openNow)}</Spec>
      <Spec label="Upheld challenges">
        <V tone={w.upheld ? "text-bad" : undefined}>{n0(w.upheld)}</V>
        {w.upheldEvents.length > 0 && (
          <span className="text-fg-faint">
            {" "}
            · {w.upheldEvents.slice(-4).map((e) => `#${e.batchIndex}@${n0(e.height)}`).join(", ")}
          </span>
        )}
      </Spec>
    </MetricCard>
  );
}

function LivenessCard({ r }: { r: ReliabilityResult }) {
  const l = r.metrics.liveness;
  return (
    <MetricCard
      title="Liveness"
      sources={l.sources}
      note={<>Active when the last batch is within {dur(l.activeSecs)} of the chain tip&apos;s block time, quiet within {dur(l.quietSecs)}, dormant beyond.</>}
    >
      <Spec label="State">
        <Pill tone={LIVE_TONE[l.state]}>{l.state}</Pill>
      </Spec>
      <Spec label="Rollup status">{r.status}</Spec>
      <Spec label="Batches, last 24 h">{l.last24h == null ? DASH : n0(l.last24h)}</Spec>
      <Spec label="Batches per day">{l.perDayLifetime == null ? DASH : `${l.perDayLifetime.toFixed(1)} over ${l.observedDays!.toFixed(1)} d`}</Spec>
    </MetricCard>
  );
}

/* ------------------------------------------------------------------------ */
/* Sources                                                                  */
/* ------------------------------------------------------------------------ */

function SourceBlock({ s }: { s: Source }) {
  const urls = [...(s.url ? [s.url] : []), ...(s.urls ?? [])];
  const value = s.value === undefined || s.value === null ? null : JSON.stringify(s.value, null, 2);
  return (
    <div className="rounded-md border border-line bg-paper-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="rounded border border-line-strong px-1.5 py-[1px] font-mono text-[10px] uppercase tracking-[0.1em] text-fg-muted">{s.kind}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted" title={s.label}>
          {s.label}
        </span>
        {urls[0] && !urls[0].includes("…") && <CopyButton text={`curl -s '${urls[0]}'`} label="curl" />}
      </div>
      {s.fields?.length ? <div className="mt-1.5 font-mono text-[10.5px] text-fg-faint">feeds: {s.fields.join(", ")}</div> : null}
      <div className="mt-2 flex flex-col gap-1">
        {urls.map((u) => (
          <div key={u} className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
            <span className="w-9 shrink-0 text-fg-faint">GET</span>
            <span className="min-w-0 truncate text-fg" title={u}>
              {u}
            </span>
            <CopyButton text={u} />
            {!u.includes("…") && (
              <a href={u} target="_blank" rel="noreferrer" className="text-fg-faint hover:text-fg" aria-label="Open">
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ))}
      </div>
      {value && <pre className="mt-2 max-h-48 overflow-auto rounded bg-paper px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-muted">{value}</pre>}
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
