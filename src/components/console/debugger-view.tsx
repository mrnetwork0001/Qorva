"use client";

import { Select, plural } from "../select";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import type { BatchSummary, DebugResult, DebugStep, DiffRow } from "../../lib/batch-debugger";
import { Button, Hex, Kicker, Panel, Pill, Skeleton, Spec, cx, type Tone } from "../ui";
import { fmt, useOverview } from "../use-network";

/* ------------------------------------------------------------------------ */
/* Formatting                                                               */
/* ------------------------------------------------------------------------ */

/** uqor (decimal string) → QOR with up to 6 decimals, bigint-safe. */
function qor(uqor: string | undefined | null) {
  if (uqor === undefined || uqor === null) return "—";
  const v = BigInt(uqor);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

const KIND_LABEL: Record<DebugStep["kind"], string> = {
  deposit: "Deposit",
  transfer: "Transfer",
  withdrawal: "Withdrawal",
  garbage: "Garbage",
};

function effectTone(s: DebugStep): Tone {
  if (s.effect === "applied") return "ok";
  return s.reason === "not-determined" ? "bad" : "warn";
}

/* ------------------------------------------------------------------------ */
/* Data                                                                     */
/* ------------------------------------------------------------------------ */

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  const json = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json.data as T;
}

function useBatchList(rollupId: string) {
  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!rollupId) return;
    const ac = new AbortController();
    setBatches(null);
    setError(null);
    getJson<{ batches: BatchSummary[] }>(`/api/debug?rollup=${encodeURIComponent(rollupId)}`, ac.signal)
      .then((d) => setBatches(d.batches))
      .catch((e) => (e as Error).name !== "AbortError" && setError((e as Error).message));
    return () => ac.abort();
  }, [rollupId]);
  return { batches, error };
}

function useDebug(rollupId: string, batch: number | null) {
  const [data, setData] = useState<DebugResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!rollupId || batch === null) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    getJson<DebugResult>(`/api/debug?rollup=${encodeURIComponent(rollupId)}&batch=${batch}`, ac.signal)
      .then(setData)
      .catch((e) => (e as Error).name !== "AbortError" && setError((e as Error).message))
      .finally(() => !ac.signal.aborted && setLoading(false));
    return () => ac.abort();
  }, [rollupId, batch]);
  return { data, error, loading };
}

/* ------------------------------------------------------------------------ */
/* View                                                                     */
/* ------------------------------------------------------------------------ */

export function DebuggerView({
  initialRollup,
  initialBatch,
  initialSeq,
  onSelect,
}: {
  initialRollup?: string;
  initialBatch?: number;
  /** Open on this inbox sequence when it belongs to the initial batch. */
  initialSeq?: number;
  /** Called when the user picks another rollup or batch (for URL sync). */
  onSelect?: (rollupId: string, batchIndex: number | null) => void;
}) {
  const { data: overview } = useOverview();
  const rollups = useMemo(
    () =>
      (overview?.rollups ?? [])
        .filter((r) => r.executionVm === "qledger-v1" && r.batchCount > 0)
        .sort((a, b) => a.rollupId.localeCompare(b.rollupId)),
    [overview]
  );

  const [rollupId, setRollupId] = useState(initialRollup ?? "");
  const [batch, setBatch] = useState<number | null>(initialBatch ?? null);
  const pendingInitialBatch = useRef(initialBatch ?? null);

  useEffect(() => {
    if (!rollupId && rollups.length) setRollupId((rollups.find((r) => r.rollupId === "setoff-1") ?? rollups[0]).rollupId);
  }, [rollups, rollupId]);

  const { batches, error: listError } = useBatchList(rollupId);

  // Default to the deep-linked batch, else the latest one.
  useEffect(() => {
    if (!batches?.length) return;
    if (pendingInitialBatch.current !== null && batches.some((b) => b.batchIndex === pendingInitialBatch.current)) {
      setBatch(pendingInitialBatch.current);
    } else if (batch === null || !batches.some((b) => b.batchIndex === batch)) {
      setBatch(batches[batches.length - 1].batchIndex);
    }
    pendingInitialBatch.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batches]);

  const { data, error, loading } = useDebug(rollupId, batch);

  const pickRollup = (id: string) => {
    setRollupId(id);
    setBatch(null);
    onSelect?.(id, null);
  };
  const pickBatch = (n: number) => {
    setBatch(n);
    onSelect?.(rollupId, n);
  };

  return (
    <div className="space-y-6">
      <DebuggerHeader
        rollups={rollups.map((r) => ({ id: r.rollupId, batchCount: r.batchCount }))}
        rollupId={rollupId}
        onRollup={pickRollup}
        batches={batches}
        batch={batch}
        onBatch={pickBatch}
        listError={listError}
      />

      {error && <Notice tone="bad">{error}</Notice>}
      {loading && <LoadingState rollupId={rollupId} batch={batch} />}
      {data && !loading && (
        <Session
          key={`${data.rollupId}#${data.batchIndex}`}
          data={data}
          initialSeq={data.rollupId === initialRollup && data.batchIndex === initialBatch ? initialSeq : undefined}
        />
      )}
    </div>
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

function DebuggerHeader({
  rollups,
  rollupId,
  onRollup,
  batches,
  batch,
  onBatch,
  listError,
}: {
  rollups: Array<{ id: string; batchCount: number }>;
  rollupId: string;
  onRollup: (id: string) => void;
  batches: BatchSummary[] | null;
  batch: number | null;
  onBatch: (n: number) => void;
  listError: string | null;
}) {
  const selectCls =
    "h-10 w-full min-w-0 rounded-md border border-line-strong bg-paper px-3 font-mono text-[13px] text-fg outline-none focus:border-line-bold";
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <Kicker index="D">Batch debugger</Kicker>
        <h1 className="display-m mt-3 text-fg">
          Step through a settled batch. <span className="text-fg-faint">One inbox entry at a time.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-fg-muted">
          Qorva rebuilds the parent state from the rollup&apos;s real L1 inbox, then runs the batch through qledger-v1 one
          entry at a time. Each step shows what the entry is, the exact accounts it changes, and, for an entry the rules
          ignore, why.
        </p>
      </div>
      <div className="lg:col-span-5">
        <Panel>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="kicker" htmlFor="dbg-rollup">
                Rollup
              </label>
              <div className="mt-2">
                <Select
                  id="dbg-rollup"
                  value={rollupId}
                  onChange={onRollup}
                  placeholder={rollupId || "Loading rollups…"}
                  options={
                    rollups.length
                      ? rollups.map((r) => ({ value: r.id, label: r.id, hint: plural(r.batchCount, "batch", "batches") }))
                      : rollupId
                        ? [{ value: rollupId, label: rollupId }]
                        : []
                  }
                />
              </div>
            </div>
            <div>
              <label className="kicker" htmlFor="dbg-batch">
                Batch
              </label>
              <div className="mt-2">
                <Select
                  id="dbg-batch"
                  value={batch === null ? "" : String(batch)}
                  onChange={(v) => onBatch(Number(v))}
                  disabled={!batches?.length}
                  placeholder={batch !== null ? `#${batch}` : "Loading…"}
                  searchable
                  options={[...(batches ?? [])].reverse().map((b) => ({ value: String(b.batchIndex), label: `#${b.batchIndex}`, hint: plural(b.entries, "entry", "entries") }))}
                />
              </div>
            </div>
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-fg-faint">
            {listError ? (
              <span className="text-bad">{listError}</span>
            ) : (
              <>
                Keys: <Kbd>←</Kbd> <Kbd>→</Kbd> or <Kbd>j</Kbd> <Kbd>k</Kbd> step · <Kbd>space</Kbd> play ·{" "}
                <Kbd>home</Kbd> <Kbd>end</Kbd>
              </>
            )}
          </p>
        </Panel>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-line-strong bg-surface px-1 py-px font-mono text-[10.5px] text-fg-muted">{children}</kbd>
  );
}

function LoadingState({ rollupId, batch }: { rollupId: string; batch: number | null }) {
  return (
    <div className="space-y-4">
      <p className="font-mono text-[12px] text-fg-faint">
        Rebuilding {rollupId} up to batch #{batch ?? "…"} from the L1 inbox and stepping it…
      </p>
      <div className="grid gap-6 lg:grid-cols-12">
        <Skeleton className="h-[420px] lg:col-span-4" />
        <Skeleton className="h-[420px] lg:col-span-8" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* A loaded debugging session                                               */
/* ------------------------------------------------------------------------ */

function Session({ data, initialSeq }: { data: DebugResult; initialSeq?: number }) {
  const n = data.steps.length;
  const [cursor, setCursor] = useState(() => Math.max(0, data.steps.findIndex((s) => s.seq === initialSeq)));
  const [playing, setPlaying] = useState(false);
  const [noopsOnly, setNoopsOnly] = useState(false);

  const visible = useMemo(
    () => data.steps.map((s, i) => ({ s, i })).filter(({ s }) => !noopsOnly || s.effect === "no-op"),
    [data.steps, noopsOnly]
  );

  const step = useCallback(
    (delta: number) => {
      if (!visible.length) return;
      const at = visible.findIndex((v) => v.i === cursor);
      const next = at < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, at + delta));
      setCursor(visible[next].i);
    },
    [visible, cursor]
  );
  const jump = useCallback((end: boolean) => visible.length && setCursor(visible[end ? visible.length - 1 : 0].i), [visible]);

  // Auto-step while playing; stop at the last entry.
  useEffect(() => {
    if (!playing) return;
    const last = visible[visible.length - 1]?.i;
    if (cursor === last) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => step(1), 850);
    return () => clearTimeout(t);
  }, [playing, cursor, visible, step]);

  // Keyboard stepping, ignored while typing in a form control.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "j") step(1);
      else if (e.key === "ArrowLeft" || e.key === "k") step(-1);
      else if (e.key === "Home") jump(false);
      else if (e.key === "End") jump(true);
      else if (e.key === " ") setPlaying((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, jump]);

  const cur = data.steps[cursor];
  const prevRoot = cursor === 0 ? data.parentRoot : data.steps[cursor - 1].rootAfter;

  return (
    <>
      <SummaryStrip data={data} />

      {n === 0 ? (
        <Panel>
          <p className="text-[13px] text-fg-faint">This batch consumed no inbox entries; its state root is its parent&apos;s.</p>
        </Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <StepList
            className="lg:col-span-4 lg:self-start"
            steps={data.steps}
            visible={visible}
            cursor={cursor}
            onPick={setCursor}
            noopsOnly={noopsOnly}
            onNoopsOnly={setNoopsOnly}
          />
          <div className="space-y-6 lg:col-span-8">
            <Transport
              index={cursor}
              total={n}
              playing={playing}
              onPlay={() => setPlaying((p) => !p)}
              onStep={step}
              onJump={jump}
            />
            {cur && <StepDetail step={cur} prevRoot={prevRoot} />}
          </div>
        </div>
      )}

      <Verdict data={data} />
    </>
  );
}

function SummaryStrip({ data }: { data: DebugResult }) {
  const c = data.counts;
  const cells: Array<[string, React.ReactNode, string?]> = [
    ["Inbox range", `(${data.inboxStart}, ${data.inboxEnd}]`],
    ["Entries", fmt(c.entries)],
    ["Applied", fmt(c.applied)],
    ["No-op", fmt(c.noop), c.noop ? "text-warn" : undefined],
    ["Dep · Xfer · W/d · Junk", `${c.deposit} · ${c.transfer} · ${c.withdrawal} · ${c.garbage}`],
    ["Time", data.cached ? "cached" : `${(data.ms / 1000).toFixed(1)} s`],
  ];
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-6">
      {cells.map(([l, v, cls]) => (
        <div key={l} className="bg-paper-2 px-4 py-3.5">
          <div className="kicker">{l}</div>
          <div className={cx("num mt-1.5 text-[18px] font-light tracking-[-0.02em] text-fg", cls)}>{v}</div>
        </div>
      ))}
    </div>
  );
}

function StepList({
  steps,
  visible,
  cursor,
  onPick,
  noopsOnly,
  onNoopsOnly,
  className,
}: {
  steps: DebugStep[];
  visible: Array<{ s: DebugStep; i: number }>;
  cursor: number;
  onPick: (i: number) => void;
  noopsOnly: boolean;
  onNoopsOnly: (v: boolean) => void;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-step="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  const noops = steps.filter((s) => s.effect === "no-op").length;
  return (
    <Panel
      className={className}
      title="Inbox entries"
      kicker={`${steps.length} in batch · ${noops} no-op`}
      padded={false}
      actions={
        <button
          onClick={() => onNoopsOnly(!noopsOnly)}
          disabled={!noops}
          className={cx(
            "rounded border px-2 py-1 font-mono text-[10.5px] uppercase tracking-[0.1em] transition-colors disabled:opacity-40",
            noopsOnly ? "border-line-bold bg-surface text-fg" : "border-line-strong text-fg-faint hover:text-fg"
          )}
        >
          No-ops only
        </button>
      }
    >
      <div ref={listRef} className="max-h-[560px] overflow-auto">
        {visible.map(({ s, i }) => (
          <button
            key={s.seq}
            data-step={i}
            onClick={() => onPick(i)}
            className={cx(
              "flex w-full items-center gap-3 border-b border-line px-4 py-2 text-left transition-colors last:border-b-0 hover:bg-surface",
              i === cursor && "bg-surface"
            )}
          >
            <span className={cx("h-4 w-[2px] shrink-0 rounded-full", i === cursor ? "bg-fg" : "bg-transparent")} />
            <span className="num w-12 shrink-0 font-mono text-[12px] text-fg-muted">{s.seq}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-fg">
              {KIND_LABEL[s.kind]}
              <span className="ml-2 font-mono text-[11px] text-fg-faint">
                {s.effect === "no-op" ? s.reason : s.decoded.amount ? `${qor(s.decoded.amount)} QOR` : ""}
              </span>
            </span>
            <Pill tone={effectTone(s)}>{s.effect}</Pill>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function Transport({
  index,
  total,
  playing,
  onPlay,
  onStep,
  onJump,
}: {
  index: number;
  total: number;
  playing: boolean;
  onPlay: () => void;
  onStep: (d: number) => void;
  onJump: (end: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-paper-2 px-4 py-2.5">
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => onJump(false)} aria-label="First entry">
          <SkipBack className="h-3.5 w-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onStep(-1)} aria-label="Previous entry">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="secondary" onClick={onPlay} className="w-24">
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? "Pause" : "Play"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onStep(1)} aria-label="Next entry">
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onJump(true)} aria-label="Last entry">
          <SkipForward className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="h-[3px] min-w-[16px] flex-1 overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full bg-fg transition-[width] duration-300 ease-thread"
            style={{ width: `${total ? ((index + 1) / total) * 100 : 0}%` }}
          />
        </div>
        <span className="num shrink-0 whitespace-nowrap font-mono text-[12px] text-fg-muted">
          {index + 1} / {total}
        </span>
      </div>
    </div>
  );
}

function StepDetail({ step: s, prevRoot }: { step: DebugStep; prevRoot: string }) {
  const d = s.decoded;
  const changed = s.rootAfter !== prevRoot;
  return (
    <Panel
      kicker={`inbox seq ${s.seq} · L1 block ${fmt(Number(s.l1Height))}`}
      title={KIND_LABEL[s.kind]}
      actions={<Pill tone={effectTone(s)}>{s.effect}</Pill>}
    >
      {s.effect === "no-op" && (
        <div
          className={cx(
            "mb-5 rounded-lg border px-4 py-3",
            s.reason === "not-determined" ? "border-bad/30 bg-bad-soft" : "border-warn/30 bg-warn-soft"
          )}
        >
          <div className={cx("text-[13.5px] font-medium", s.reason === "not-determined" ? "text-bad" : "text-warn")}>
            {s.reasonLabel ?? "No-op"}
            {s.reason && <span className="ml-2 font-mono text-[10.5px] uppercase tracking-[0.1em] opacity-70">{s.reason}</span>}
          </div>
          {s.reasonDetail && <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{s.reasonDetail}</p>}
        </div>
      )}
      {s.note && <p className="mb-5 rounded-lg border border-line-strong bg-surface px-4 py-3 text-[13px] text-fg-muted">{s.note}</p>}

      <div className="grid gap-x-8 md:grid-cols-2">
        <div>
          <div className="kicker mb-1">Decoded</div>
          <DecodedFields step={s} />
        </div>
        <div>
          <div className="kicker mb-1">Posted</div>
          <Spec label="Poster">
            <span className="break-all font-mono text-[12px]">{s.poster}</span>
          </Spec>
          <Spec label="Payload">{fmt(d.payloadBytes)} bytes</Spec>
          {s.kind === "garbage" && (
            <div className="py-2.5">
              <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Head</div>
              <div className="hex mt-1 break-all text-[11.5px] text-fg-muted">{d.payloadHead}</div>
              {d.payloadText && (
                <>
                  <div className="mt-3 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">As ASCII</div>
                  <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded border border-line bg-paper p-2 font-mono text-[11.5px] text-fg-muted">
                    {d.payloadText}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-6">
        <div className="kicker mb-2">State diff</div>
        <DiffTable rows={s.diff} />
      </div>

      {s.withdrawal && (
        <div className="mt-5 rounded-lg border border-line-strong px-4 py-1">
          <Spec label="Withdrawal index">{s.withdrawal.index}</Spec>
          <Spec label="Pays">{qor(s.withdrawal.amount)} QOR</Spec>
          <Spec label="To (L1)">
            <span className="break-all font-mono text-[12px]">{s.withdrawal.recipient}</span>
          </Spec>
        </div>
      )}

      <div className="mt-6 grid gap-4 border-t border-line pt-4 md:grid-cols-2">
        <div>
          <div className="kicker">Root before</div>
          <div className="mt-1">
            <Hex value={prevRoot} head={14} tail={10} />
          </div>
        </div>
        <div>
          <div className="kicker">Root after {changed ? "" : "· unchanged"}</div>
          <div className="mt-1">
            <Hex value={s.rootAfter} head={14} tail={10} className={changed ? "text-fg" : "text-fg-faint"} />
          </div>
        </div>
      </div>
    </Panel>
  );
}

function DecodedFields({ step: s }: { step: DebugStep }) {
  const d = s.decoded;
  if (s.kind === "deposit")
    return (
      <>
        <Spec label="Depositor (L1)">
          <span className="break-all font-mono text-[12px]">{d.depositor}</span>
        </Spec>
        <Spec label="Credits">{d.account ? <Hex value={d.account} head={10} tail={6} /> : "—"}</Spec>
        <Spec label="Amount">{d.amount ? `${qor(d.amount)} QOR` : "—"}</Spec>
      </>
    );
  if (s.kind === "transfer" || s.kind === "withdrawal")
    return (
      <>
        <Spec label="From">{d.from ? <Hex value={d.from} head={10} tail={6} /> : "—"}</Spec>
        {s.kind === "transfer" ? (
          <Spec label="To">{d.to ? <Hex value={d.to} head={10} tail={6} /> : "—"}</Spec>
        ) : (
          <Spec label="Recipient (L1)">
            <span className="break-all font-mono text-[12px]">{d.recipient}</span>
          </Spec>
        )}
        <Spec label="Amount">{d.amount ? `${qor(d.amount)} QOR` : "—"}</Spec>
        <Spec label="Nonce">{d.nonce}</Spec>
        <Spec label="Signer key">
          <span className="font-mono text-[12px] text-fg-muted">ML-DSA-44 {d.publicKeyPrefix?.slice(0, 14)}…</span>
        </Spec>
      </>
    );
  return <p className="py-2.5 text-[13px] text-fg-faint">Not a qledger-v1 transaction or deposit; nothing to decode.</p>;
}

function AcctCell({ a, field }: { a: DiffRow["before"]; field: "balance" | "nonce" }) {
  if (!a) return <span className="text-fg-faint">—</span>;
  return <>{field === "balance" ? qor(a.balance) : a.nonce}</>;
}

function DiffTable({ rows }: { rows: DiffRow[] }) {
  if (!rows.length)
    return <p className="rounded-lg border border-dashed border-line-strong px-4 py-3 text-[13px] text-fg-faint">No state change.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            <th className="px-3 py-2 font-normal">Account</th>
            <th className="px-3 py-2 text-right font-normal">Balance before</th>
            <th className="px-3 py-2 text-right font-normal">after (QOR)</th>
            <th className="px-3 py-2 text-right font-normal">Nonce</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const nb = r.before?.nonce ?? "0";
            const na = r.after?.nonce ?? "0";
            return (
              <tr key={r.accountIdHex} className="border-b border-line text-[12.5px] last:border-b-0">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Hex value={r.accountIdHex} head={10} tail={6} />
                    {r.created && <Pill tone="sim">new</Pill>}
                    {r.reserved && <Pill tone="idle">w/d counter</Pill>}
                  </div>
                </td>
                <td className="num px-3 py-2 text-right text-fg-muted">
                  <AcctCell a={r.before} field="balance" />
                </td>
                <td className="num px-3 py-2 text-right text-fg">
                  <AcctCell a={r.after} field="balance" />
                </td>
                <td className="num px-3 py-2 text-right font-mono">
                  {nb === na ? <span className="text-fg-faint">{na}</span> : <span className="text-fg">{nb} → {na}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RootRow({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0">
      <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">{label}</span>
      <Hex value={value || "—"} head={18} tail={14} className={ok === false ? "text-bad" : ""} />
    </div>
  );
}

function Verdict({ data }: { data: DebugResult }) {
  const stepVsWhole = data.finalRoot === data.wholeBatchRoot;
  const vsChain = data.finalRoot === data.chainRoot;
  return (
    <Panel
      kicker={`${data.rollupId} · batch #${data.batchIndex} · ${data.status || "settled"}`}
      title={data.rootsAgree ? "Final root == chain root" : "Roots disagree"}
      actions={
        <Pill tone={data.rootsAgree ? "ok" : "bad"}>
          {data.rootsAgree ? "match" : !stepVsWhole ? "step ≠ batch" : "≠ chain"}
        </Pill>
      }
    >
      {!data.rootsAgree && (
        <div className="mb-4">
          <Notice tone="bad">
            {!stepVsWhole
              ? "Executing the entries one at a time gave a different root than executing the batch at once. This is a debugger bug, not a chain fault."
              : "The re-executed root differs from the state root this batch settled on L1. Under qledger-v1 this batch is challengeable."}
          </Notice>
        </div>
      )}
      <div className="grid gap-x-8 md:grid-cols-2">
        <div>
          <RootRow label="Parent (rebuilt)" value={data.parentRoot} ok={data.parentAgrees} />
          <RootRow label="Final (stepwise)" value={data.finalRoot} ok={stepVsWhole && vsChain} />
          <RootRow label="Whole batch" value={data.wholeBatchRoot} ok={stepVsWhole} />
          <RootRow label="Settled on L1" value={data.chainRoot} ok={vsChain} />
        </div>
        <div>
          <Spec label="Parent vs previous batch on L1">
            <Pill tone={data.parentAgrees ? "ok" : "bad"}>{data.parentAgrees ? "match" : "mismatch"}</Pill>
          </Spec>
          <Spec label="Inbox range vs committed dataHash">
            <Pill tone={data.inboxVerified ? "ok" : data.inboxVerified === false ? "bad" : "idle"}>
              {data.inboxVerified ? "verified" : data.inboxVerified === false ? "mismatch" : "no hash"}
            </Pill>
          </Spec>
          <Spec label="Withdrawals root (step vs batch)">
            <Pill tone={data.withdrawalsRootsAgree ? "ok" : "bad"}>
              {data.withdrawalsRoot ? (data.withdrawalsRootsAgree ? "match" : "mismatch") : "none"}
            </Pill>
          </Spec>
          <Spec label="Submitted at">block {fmt(data.submittedAt)}</Spec>
        </div>
      </div>
    </Panel>
  );
}
