"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Plus, X } from "lucide-react";
import { Select, plural, type SelectOption } from "../select";
import { Button, Hex, Kicker, Panel, Pill, Skeleton, Spec, cx, shortHex, type Tone } from "../ui";
import { fmt, useOverview } from "../use-network";
import { useQorex } from "../wallet/wallet";
import type { BatchSummary } from "../../lib/batch-debugger";
import type { WhatIfOp, WhatIfResult, WhatIfStep, TouchedAccount } from "../../lib/whatif";

/* ------------------------------------------------------------------------ */
/* Formatting                                                               */
/* ------------------------------------------------------------------------ */

const SIM_LABELS = ["SIM-A", "SIM-B", "SIM-C", "SIM-D", "SIM-E", "SIM-F", "SIM-G", "SIM-H"];
const MAX_OPS = 64;

/** uqor (decimal string) → QOR, bigint-safe. */
function qor(uqor: string | undefined | null) {
  if (uqor === undefined || uqor === null) return "—";
  const v = BigInt(uqor);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

/** QOR text (up to 6 decimals) → uqor decimal string, or null when malformed. */
function toUqor(s: string): string | null {
  const m = /^(\d{1,14})(?:\.(\d{1,6}))?$/.exec(s.trim());
  if (!m) return null;
  return (BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"))).toString();
}

const newSeed = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/* ------------------------------------------------------------------------ */
/* Draft operations (what the builder edits)                                */
/* ------------------------------------------------------------------------ */

type Draft =
  | { id: number; type: "deposit"; to: string; amount: string }
  | { id: number; type: "transfer"; from: number; to: string; amount: string; nonce: string }
  | { id: number; type: "withdraw"; from: number; recipient: string; amount: string; nonce: string }
  | { id: number; type: "real"; seq: number };

let nextId = 1;
const withId = <T extends object>(d: T) => ({ ...d, id: nextId++ });

function draftFromOp(op: WhatIfOp): Draft {
  switch (op.type) {
    case "deposit":
      return withId({ type: "deposit" as const, to: op.to, amount: qor(op.amount).replace(/,/g, "") });
    case "transfer":
      return withId({ type: "transfer" as const, from: op.from, to: op.to, amount: qor(op.amount).replace(/,/g, ""), nonce: op.nonce ?? "" });
    case "withdraw":
      return withId({ type: "withdraw" as const, from: op.from, recipient: op.recipient, amount: qor(op.amount).replace(/,/g, ""), nonce: op.nonce ?? "" });
    case "real":
      return withId({ type: "real" as const, seq: op.seq });
  }
}

/** Builds the API ops; returns an error string for the first invalid draft. */
function opsFromDrafts(drafts: Draft[]): WhatIfOp[] | string {
  const out: WhatIfOp[] = [];
  for (const [i, d] of drafts.entries()) {
    const n = `Operation ${i + 1}`;
    if (d.type === "real") {
      out.push({ type: "real", seq: d.seq });
      continue;
    }
    const amount = toUqor(d.amount);
    if (amount === null) return `${n}: amount must be a QOR number with at most 6 decimals.`;
    if (d.type === "deposit") {
      if (BigInt(amount) < 1_000_000n) return `${n}: x/rdk deposits are at least 1 QOR.`;
      if (!/^(sim:[0-7]|0x[0-9a-f]{64})$/.test(d.to)) return `${n}: the account must be a simulation account or a 0x + 64-hex account id.`;
      out.push({ type: "deposit", to: d.to, amount });
      continue;
    }
    const nonce = d.nonce.trim();
    if (nonce && !/^\d{1,20}$/.test(nonce)) return `${n}: nonce must be a whole number, or empty for the sender's current nonce.`;
    if (d.type === "transfer") {
      if (!/^(sim:[0-7]|0x[0-9a-f]{64})$/.test(d.to)) return `${n}: the recipient must be a simulation account or a 0x + 64-hex account id.`;
      out.push({ type: "transfer", from: d.from, to: d.to, amount, ...(nonce ? { nonce } : {}) });
    } else {
      if (!/^[\x21-\x7e]{1,90}$/.test(d.recipient)) return `${n}: enter the L1 address (qor1…) the withdrawal pays.`;
      out.push({ type: "withdraw", from: d.from, recipient: d.recipient, amount, ...(nonce ? { nonce } : {}) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* Data                                                                     */
/* ------------------------------------------------------------------------ */

async function postScenario(body: unknown, signal?: AbortSignal): Promise<WhatIfResult> {
  const res = await fetch("/api/whatif", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json.data as WhatIfResult;
}

function useBatches(rollupId: string) {
  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  useEffect(() => {
    if (!rollupId) return;
    const ac = new AbortController();
    setBatches(null);
    fetch(`/api/debug?rollup=${encodeURIComponent(rollupId)}`, { signal: ac.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((j) => j.ok && setBatches(j.data.batches))
      .catch(() => {});
    return () => ac.abort();
  }, [rollupId]);
  return batches;
}

/* ------------------------------------------------------------------------ */
/* View                                                                     */
/* ------------------------------------------------------------------------ */

export function WhatIfView({ initialRollup }: { initialRollup?: string }) {
  const { data: overview } = useOverview();
  const rollups = useMemo(
    () =>
      (overview?.rollups ?? [])
        .filter((r) => r.executionVm === "qledger-v1" && r.batchCount > 0)
        .sort((a, b) => a.rollupId.localeCompare(b.rollupId)),
    [overview]
  );

  const [rollupId, setRollupId] = useState(initialRollup ?? "");
  const [atBatch, setAtBatch] = useState<number | null>(null); // null = latest
  const [seed, setSeed] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [fork, setFork] = useState<WhatIfResult | null>(null); // the fork as loaded (no ops)
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [busy, setBusy] = useState<"fork" | "run" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const linkLoaded = useRef(false);
  const ac = useRef<AbortController | null>(null);

  // A shared scenario link (?wi=w1.…) wins over the defaults; otherwise pick a rollup and a fresh seed.
  useEffect(() => {
    if (linkLoaded.current) return;
    linkLoaded.current = true;
    const code = new URLSearchParams(window.location.search).get("wi");
    if (code) {
      setBusy("run");
      postScenario({ scenario: code })
        .then((r) => {
          loadedKey.current = `${r.rollupId}|${r.scenario.atBatch ?? null}|${r.scenario.seed}`;
          setRollupId(r.rollupId);
          setAtBatch(r.scenario.atBatch ?? null);
          setSeed(r.scenario.seed);
          setDrafts(r.scenario.ops.map(draftFromOp));
          setFork(r);
          setResult(r);
        })
        .catch((e) => {
          setError(`Scenario link: ${(e as Error).message}`);
          setSeed(newSeed());
        })
        .finally(() => setBusy(null));
    } else setSeed(newSeed());
  }, []);

  useEffect(() => {
    if (!rollupId && rollups.length) setRollupId((rollups.find((r) => r.rollupId === "setoff-1") ?? rollups[0]).rollupId);
  }, [rollups, rollupId]);

  const batches = useBatches(rollupId);

  const loadFork = useCallback(
    (keepOps: boolean) => {
      if (!rollupId || !seed) return;
      ac.current?.abort();
      const c = (ac.current = new AbortController());
      setBusy("fork");
      setError(null);
      setResult(null);
      if (!keepOps) setDrafts([]);
      postScenario({ rollupId, seed, ops: [], ...(atBatch !== null ? { atBatch } : {}) }, c.signal)
        .then((r) => !c.signal.aborted && setFork(r))
        .catch((e) => (e as Error).name !== "AbortError" && setError((e as Error).message))
        .finally(() => !c.signal.aborted && setBusy(null));
    },
    [rollupId, atBatch, seed]
  );
  // Load the fork (no operations) whenever the rollup, fork point or seed changes.
  // Changing only the seed keeps the operations (they name simulation accounts by index).
  const forkKey = `${rollupId}|${atBatch}|${seed}`;
  const loadedKey = useRef("");
  useEffect(() => {
    if (!rollupId || !seed || loadedKey.current === forkKey) return;
    const [prevRollup, prevBatch] = loadedKey.current.split("|");
    loadedKey.current = forkKey;
    loadFork(prevRollup === rollupId && prevBatch === String(atBatch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forkKey]);

  const run = () => {
    const ops = opsFromDrafts(drafts);
    if (typeof ops === "string") {
      setFormError(ops);
      return;
    }
    setFormError(null);
    ac.current?.abort();
    const c = (ac.current = new AbortController());
    setBusy("run");
    setError(null);
    postScenario({ rollupId, seed, ops, ...(atBatch !== null ? { atBatch } : {}) }, c.signal)
      .then((r) => {
        if (c.signal.aborted) return;
        setResult(r);
        setFork(r);
      })
      .catch((e) => (e as Error).name !== "AbortError" && setError((e as Error).message))
      .finally(() => !c.signal.aborted && setBusy(null));
  };

  const add = (d: Draft) => setDrafts((ds) => (ds.length >= MAX_OPS ? ds : [...ds, d]));
  const update = (id: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.id === id ? ({ ...d, ...patch } as Draft) : d)));
  const move = (i: number, delta: number) =>
    setDrafts((ds) => {
      const j = i + delta;
      if (j < 0 || j >= ds.length) return ds;
      const next = ds.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const remove = (id: number) => setDrafts((ds) => ds.filter((d) => d.id !== id));

  const accountOptions: SelectOption[] = useMemo(
    () => [
      ...SIM_LABELS.map((l, i) => ({ value: `sim:${i}`, label: l, hint: "simulation" })),
      ...(fork?.forkAccounts ?? []).map((a) => ({ value: a.accountIdHex, label: shortHex(a.accountIdHex, 10, 6), hint: `${qor(a.balance)} QOR` })),
      { value: "custom", label: "Other account id…" },
    ],
    [fork]
  );

  return (
    <div className="space-y-6">
      <Header
        rollups={rollups.map((r) => ({ id: r.rollupId, batchCount: r.batchCount }))}
        rollupId={rollupId}
        onRollup={(id) => {
          setRollupId(id);
          setAtBatch(null);
        }}
        batches={batches}
        atBatch={atBatch}
        onBatch={setAtBatch}
        seed={seed}
        onNewSeed={() => setSeed(newSeed())}
      />

      {error && <Notice tone="bad">{error}</Notice>}

      {busy === "fork" && !fork && <ForkLoading rollupId={rollupId} />}
      {fork && <ForkStrip fork={fork} loading={busy === "fork"} />}

      {fork && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Builder
            className="lg:col-span-7"
            drafts={drafts}
            fork={fork}
            accountOptions={accountOptions}
            onAdd={add}
            onUpdate={update}
            onMove={move}
            onRemove={remove}
            onClear={() => setDrafts([])}
            onRun={run}
            busy={busy}
            formError={formError}
          />
          <NextRangePanel
            className="lg:col-span-5 lg:self-start"
            fork={fork}
            used={new Set(drafts.flatMap((d) => (d.type === "real" ? [d.seq] : [])))}
            onAdd={(seq) => add(withId({ type: "real" as const, seq }))}
            onAddAll={() =>
              setDrafts((ds) => {
                const reals = fork.nextRange.entries.map((e) => withId({ type: "real" as const, seq: e.seq }));
                return [...reals, ...ds.filter((d) => d.type !== "real")].slice(0, MAX_OPS);
              })
            }
          />
        </div>
      )}

      {busy === "run" && <p className="font-mono text-[12px] text-fg-faint">Signing simulation transactions and executing on the fork…</p>}
      {result && busy !== "run" && <Results r={result} />}
    </div>
  );
}

function Notice({ tone, children }: { tone: "bad" | "warn" | "sim"; children: React.ReactNode }) {
  const cls = { bad: "border-bad/30 bg-bad-soft text-bad", warn: "border-warn/30 bg-warn-soft text-warn", sim: "border-sim/30 bg-sim-soft text-fg-muted" }[tone];
  return <div className={cx("rounded-lg border px-4 py-3 text-[13px] leading-relaxed", cls)}>{children}</div>;
}

function Header({
  rollups,
  rollupId,
  onRollup,
  batches,
  atBatch,
  onBatch,
  seed,
  onNewSeed,
}: {
  rollups: Array<{ id: string; batchCount: number }>;
  rollupId: string;
  onRollup: (id: string) => void;
  batches: BatchSummary[] | null;
  atBatch: number | null;
  onBatch: (n: number | null) => void;
  seed: string;
  onNewSeed: () => void;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <Kicker index="W">What-if on a fork</Kicker>
        <h1 className="display-m mt-3 text-fg">
          Fork a rollup. <span className="text-fg-faint">See the root before anyone posts.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-fg-muted">
          Qorva rebuilds the rollup at a settled batch from its real L1 inbox, checks the root against the chain, then runs
          your hypothetical inbox entries through qledger-v1&apos;s own <span className="font-mono text-[13px]">executeQledger</span>.
          The predicted state root is the one the chain would compute for that sequence.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Pill tone="sim">hypothetical · not posted</Pill>
          <span className="text-[12.5px] text-fg-faint">Qorva signs only for simulation accounts it generates; it never signs for a real account.</span>
        </div>
      </div>
      <div className="lg:col-span-5">
        <Panel>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="kicker" htmlFor="wi-rollup">
                Rollup
              </label>
              <div className="mt-2">
                <Select
                  id="wi-rollup"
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
              <label className="kicker" htmlFor="wi-batch">
                Fork after
              </label>
              <div className="mt-2">
                <Select
                  id="wi-batch"
                  value={atBatch === null ? "latest" : String(atBatch)}
                  onChange={(v) => onBatch(v === "latest" ? null : Number(v))}
                  disabled={!batches?.length}
                  placeholder={atBatch === null ? "Latest batch" : `#${atBatch}`}
                  searchable
                  options={[
                    { value: "latest", label: "Latest batch", hint: batches?.length ? `#${batches[batches.length - 1].batchIndex}` : undefined },
                    ...[...(batches ?? [])].reverse().map((b) => ({ value: String(b.batchIndex), label: `#${b.batchIndex}`, hint: `inbox ≤ ${b.inboxEnd}` })),
                  ]}
                />
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-[12px] text-fg-faint">
            <span>
              Session seed <span className="hex text-fg-muted">{seed ? `${seed.slice(0, 8)}…${seed.slice(-4)}` : "—"}</span>
              <span className="ml-1">· derives the SIM-A…H ML-DSA-44 keys</span>
            </span>
            <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap" onClick={onNewSeed}>
              New seed
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function ForkLoading({ rollupId }: { rollupId: string }) {
  return (
    <div className="space-y-3">
      <p className="font-mono text-[12px] text-fg-faint">Reading {rollupId}&apos;s L1 inbox and rebuilding the fork (the first read of a busy rollup takes a while)…</p>
      <Skeleton className="h-[88px]" />
      <div className="grid gap-6 lg:grid-cols-12">
        <Skeleton className="h-[320px] lg:col-span-7" />
        <Skeleton className="h-[320px] lg:col-span-5" />
      </div>
    </div>
  );
}

function ForkStrip({ fork, loading }: { fork: WhatIfResult; loading: boolean }) {
  const f = fork.fork;
  return (
    <div className={cx("rounded-xl border border-line bg-paper-2 transition-opacity", loading && "opacity-50")}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="kicker">
          Fork · {fork.rollupId} after batch #{f.batchIndex}
          {f.batchIndex === f.latestBatch ? " (latest)" : ` of ${f.latestBatch}`} · {plural(f.accounts, "account")}
        </div>
        <Pill tone={fork.baseVerified ? "ok" : "bad"}>{fork.baseVerified ? "base root = chain" : "base root ≠ chain"}</Pill>
      </div>
      <div className="grid gap-x-8 px-5 py-1 md:grid-cols-2">
        <Spec label="Rebuilt root">
          <Hex value={fork.baseRoot} head={12} tail={8} />
        </Spec>
        <Spec label={`Settled on L1 (#${f.batchIndex})`}>
          <Hex value={fork.chainRootAtBase} head={12} tail={8} className={fork.baseVerified ? "" : "text-bad"} />
        </Spec>
        <Spec label="Inbox ranges vs dataHash">
          <Pill tone={fork.baseInboxVerified ? "ok" : fork.baseInboxVerified === false ? "bad" : "idle"}>
            {fork.baseInboxVerified ? "verified" : fork.baseInboxVerified === false ? "mismatch" : "no hash"}
          </Pill>
        </Spec>
        <Spec label="Inbox consumed to">seq {fmt(f.inboxEnd)}</Spec>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Builder                                                                  */
/* ------------------------------------------------------------------------ */

const inputCls = "h-8 w-full min-w-0 rounded-md border border-line-strong bg-paper px-2.5 text-[12.5px] text-fg outline-none focus:border-line-bold";

function Builder({
  drafts,
  fork,
  accountOptions,
  onAdd,
  onUpdate,
  onMove,
  onRemove,
  onClear,
  onRun,
  busy,
  formError,
  className,
}: {
  drafts: Draft[];
  fork: WhatIfResult;
  accountOptions: SelectOption[];
  onAdd: (d: Draft) => void;
  onUpdate: (id: number, patch: Partial<Draft>) => void;
  onMove: (i: number, delta: number) => void;
  onRemove: (id: number) => void;
  onClear: () => void;
  onRun: () => void;
  busy: "fork" | "run" | null;
  formError: string | null;
  className?: string;
}) {
  const realBySeq = new Map(fork.nextRange.entries.map((e) => [e.seq, e]));
  const full = drafts.length >= MAX_OPS;
  // A withdrawal pays an L1 address: start from the connected wallet so the draft runs as is (any qor1 works, nothing is sent).
  const wallet = useQorex();
  const payTo = wallet.status === "connected" && wallet.address ? wallet.address : "";
  return (
    <Panel
      className={className}
      kicker={`${drafts.length} / ${MAX_OPS} entries · one batch`}
      title="Hypothetical inbox"
      padded={false}
      actions={
        drafts.length > 0 && (
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
        )
      }
    >
      <div className="flex flex-wrap gap-2 border-b border-line px-5 py-3">
        <Button size="sm" variant="secondary" disabled={full} onClick={() => onAdd(withId({ type: "deposit" as const, to: "sim:0", amount: "10" }))}>
          <Plus className="h-3.5 w-3.5" /> Deposit
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={full}
          onClick={() => onAdd(withId({ type: "transfer" as const, from: 0, to: "sim:1", amount: "1", nonce: "" }))}
        >
          <Plus className="h-3.5 w-3.5" /> Sim transfer
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={full}
          onClick={() => onAdd(withId({ type: "withdraw" as const, from: 0, recipient: payTo, amount: "1", nonce: "" }))}
        >
          <Plus className="h-3.5 w-3.5" /> Sim withdraw
        </Button>
      </div>

      {drafts.length === 0 ? (
        <p className="px-5 py-6 text-[13px] leading-relaxed text-fg-faint">
          Add a deposit to fund a simulation account, then transfer or withdraw from it. Or add real entries from the next range
          to see how a batch&apos;s root depends on the order of its inbox.
        </p>
      ) : (
        <ol>
          {drafts.map((d, i) => (
            <li key={d.id} className="flex items-start gap-3 border-b border-line px-5 py-3 last:border-b-0">
              <span className="num mt-1.5 w-6 shrink-0 font-mono text-[12px] text-fg-faint">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="mb-2 flex items-center gap-2">
                  <Pill tone={d.type === "real" ? "idle" : "sim"}>
                    {d.type === "real" ? `real · seq ${d.seq}` : d.type === "withdraw" ? "sim withdraw" : d.type === "transfer" ? "sim transfer" : "deposit"}
                  </Pill>
                </div>
                <DraftFields d={d} accountOptions={accountOptions} onUpdate={(p) => onUpdate(d.id, p)} real={d.type === "real" ? realBySeq.get(d.seq) : undefined} />
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button size="sm" variant="ghost" className="px-2 font-mono text-[11px]" aria-label="Move up" disabled={i === 0} onClick={() => onMove(i, -1)}>
                  Up
                </Button>
                <Button size="sm" variant="ghost" className="px-2 font-mono text-[11px]" aria-label="Move down" disabled={i === drafts.length - 1} onClick={() => onMove(i, 1)}>
                  Down
                </Button>
                <Button size="sm" variant="ghost" className="px-2" aria-label="Remove" onClick={() => onRemove(d.id)}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
        <span className={cx("text-[12.5px]", formError ? "text-bad" : "text-fg-faint")}>
          {formError ?? "Amounts in QOR. An empty nonce uses the sender's nonce at that point."}
        </span>
        <Button size="sm" onClick={onRun} disabled={busy !== null || drafts.length === 0}>
          {busy === "run" ? "Running…" : "Run on fork"}
        </Button>
      </div>
    </Panel>
  );
}

function AccountPicker({ value, options, onChange }: { value: string; options: SelectOption[]; onChange: (v: string) => void }) {
  const known = options.some((o) => o.value === value);
  const [custom, setCustom] = useState(!known);
  return (
    <div className="space-y-1.5">
      <Select size="sm" value={custom ? "custom" : value} options={options} onChange={(v) => (v === "custom" ? (setCustom(true), onChange("")) : (setCustom(false), onChange(v)))} />
      {custom && (
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.trim().toLowerCase())}
          placeholder="0x + 64 hex (32-byte account id)"
          className={cx(inputCls, "hex")}
          spellCheck={false}
        />
      )}
    </div>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block min-w-0", className)}>
      <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

function DraftFields({
  d,
  accountOptions,
  onUpdate,
  real,
}: {
  d: Draft;
  accountOptions: SelectOption[];
  onUpdate: (p: Partial<Draft>) => void;
  real?: WhatIfResult["nextRange"]["entries"][number];
}) {
  const simOptions = SIM_LABELS.map((l, i) => ({ value: String(i), label: l }));
  if (d.type === "real")
    return (
      <p className="text-[12.5px] text-fg-muted">
        {real ? real.summary : "Not in this fork's next range."}
        {real && <span className="ml-2 font-mono text-[11px] text-fg-faint">posted by {shortHex(real.poster, 14, 6)}</span>}
      </p>
    );
  const amount = (
    <Field label="Amount (QOR)">
      <input value={d.amount} onChange={(e) => onUpdate({ amount: e.target.value })} inputMode="decimal" className={cx(inputCls, "num")} />
    </Field>
  );
  if (d.type === "deposit")
    return (
      <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
        <Field label="Credit account">
          <AccountPicker value={d.to} options={accountOptions} onChange={(v) => onUpdate({ to: v })} />
        </Field>
        {amount}
      </div>
    );
  const from = (
    <Field label="From (signs)">
      <Select size="sm" value={String(d.from)} options={simOptions} onChange={(v) => onUpdate({ from: Number(v) })} />
    </Field>
  );
  const nonce = (
    <Field label="Nonce">
      <input value={d.nonce} onChange={(e) => onUpdate({ nonce: e.target.value })} placeholder="auto" inputMode="numeric" className={cx(inputCls, "num")} />
    </Field>
  );
  if (d.type === "transfer")
    return (
      <div className="grid gap-2 sm:grid-cols-[110px_1fr_100px_70px]">
        {from}
        <Field label="To account">
          <AccountPicker value={d.to} options={accountOptions} onChange={(v) => onUpdate({ to: v })} />
        </Field>
        {amount}
        {nonce}
      </div>
    );
  return (
    <div className="grid gap-2 sm:grid-cols-[110px_1fr_100px_70px]">
      {from}
      <Field label="Pays (L1 address)">
        <input value={d.recipient} onChange={(e) => onUpdate({ recipient: e.target.value.trim() })} placeholder="qor1…" spellCheck={false} className={cx(inputCls, "hex")} />
      </Field>
      {amount}
      {nonce}
    </div>
  );
}

function NextRangePanel({
  fork,
  used,
  onAdd,
  onAddAll,
  className,
}: {
  fork: WhatIfResult;
  used: Set<number>;
  onAdd: (seq: number) => void;
  onAddAll: () => void;
  className?: string;
}) {
  const n = fork.nextRange;
  const title = n.source === "next-batch" ? `Batch #${n.batchIndex}'s inbox` : n.source === "pending" ? "Waiting in the inbox" : "Next range";
  return (
    <Panel
      className={className}
      kicker={n.source === "none" ? "nothing pending" : `seq ${n.from + 1}…${n.to}${n.total > n.entries.length ? ` · first ${n.entries.length} of ${n.total}` : ""}`}
      title={title}
      padded={false}
      actions={
        n.entries.length > 0 && (
          <Button size="sm" variant="secondary" onClick={onAddAll}>
            Add all in order
          </Button>
        )
      }
    >
      <p className="border-b border-line px-5 py-3 text-[12.5px] leading-relaxed text-fg-faint">
        {n.source === "next-batch"
          ? "Real payloads the following settled batch consumed. Replay them in order to reproduce its settled root, or reorder / drop some to see the root change."
          : n.source === "pending"
            ? "Real payloads already posted that no batch has consumed. Any new post lands after them, so add them first for an exact prediction."
            : "No real entry is waiting after this batch: a new post would be the next inbox entry."}
      </p>
      {n.entries.length > 0 && (
        <div className="max-h-[360px] overflow-auto">
          {n.entries.map((e) => (
            <div key={e.seq} className="flex items-center gap-3 border-b border-line px-5 py-2 last:border-b-0">
              <span className="num w-12 shrink-0 font-mono text-[12px] text-fg-muted">{e.seq}</span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg" title={e.summary}>
                {e.summary}
                {e.reason && <span className="ml-2 font-mono text-[10.5px] text-fg-faint">{e.reason}</span>}
              </span>
              <Button size="sm" variant="ghost" className="px-2" aria-label={`Add seq ${e.seq}`} onClick={() => onAdd(e.seq)} disabled={used.has(e.seq)}>
                {used.has(e.seq) ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </Button>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------ */
/* Results                                                                  */
/* ------------------------------------------------------------------------ */

function effectTone(s: WhatIfStep): Tone {
  if (s.effect === "applied") return "sim";
  return s.reason === "not-determined" ? "bad" : "warn";
}

function Results({ r }: { r: WhatIfResult }) {
  const [cursor, setCursor] = useState(0);
  const [copied, setCopied] = useState(false);
  const sims = new Map(r.simAccounts.map((s) => [s.accountIdHex, s.label]));
  const cur = r.steps[cursor];
  const prevRoot = cursor === 0 ? r.baseRoot : r.steps[cursor - 1]?.rootAfter;
  const copyLink = () => {
    const u = new URL(window.location.href);
    u.searchParams.set("rollup", r.rollupId);
    u.searchParams.set("wi", r.scenarioCode);
    navigator.clipboard.writeText(u.toString());
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="space-y-6">
      <Panel
        kicker={`${r.rollupId} · fork after #${r.fork.batchIndex} · ${plural(r.counts.ops, "entry", "entries")} · ${r.counts.applied} applied · ${r.counts.noop} no-op`}
        title="Predicted result"
        actions={
          <>
            <Pill tone="sim">hypothetical · not posted</Pill>
            <Button size="sm" variant="secondary" onClick={copyLink}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy scenario link"}
            </Button>
          </>
        }
      >
        <div className="grid gap-x-8 md:grid-cols-2">
          <div>
            <RootRow label="Base (rebuilt)" value={r.baseRoot} pill={<Pill tone={r.baseVerified ? "ok" : "bad"}>{r.baseVerified ? "= chain" : "≠ chain"}</Pill>} />
            <RootRow label="Predicted state root" value={r.finalRoot} pill={<Pill tone={r.rootsAgree ? "sim" : "bad"}>{r.rootsAgree ? "predicted" : "step ≠ whole"}</Pill>} />
            <RootRow
              label="Withdrawals root"
              value={r.withdrawalsRoot}
              pill={<Pill tone={r.withdrawalsRoot ? "sim" : "idle"}>{r.withdrawalsRoot ? plural(r.withdrawals.length, "withdrawal") : "none"}</Pill>}
            />
          </div>
          <div>
            {r.compare && (
              <Spec label={`vs settled batch #${r.compare.batchIndex}`}>
                {r.compare.sameInbox ? (
                  <Pill tone={r.compare.matchesChain ? "ok" : "bad"}>{r.compare.matchesChain ? "same inbox · same root" : "same inbox · root differs"}</Pill>
                ) : (
                  <Pill tone={r.compare.matchesChain ? "idle" : "warn"}>{r.compare.matchesChain ? "reordered · root unchanged" : "reordered · root differs"}</Pill>
                )}
              </Spec>
            )}
            <Spec label="Hypothetical · real entries">
              {r.counts.hypothetical} · {r.counts.real}
            </Spec>
            <Spec label="Accounts touched">{r.accounts.length}</Spec>
            <Spec label="Inbox read">{Math.max(0, Math.round((Date.now() - r.inboxReadAt) / 1000))} s ago · {(r.ms / 1000).toFixed(1)} s run</Spec>
          </div>
        </div>
        {r.warnings.length > 0 && (
          <div className="mt-4 space-y-2">
            {r.warnings.map((w) => (
              <Notice key={w} tone="warn">
                {w}
              </Notice>
            ))}
          </div>
        )}
      </Panel>

      {r.steps.length > 0 && cur && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Panel className="lg:col-span-5 lg:self-start" title="Entries" kicker={`${r.counts.noop} no-op`} padded={false}>
            <div className="max-h-[520px] overflow-auto">
              {r.steps.map((s) => (
                <button
                  key={s.i}
                  onClick={() => setCursor(s.i)}
                  className={cx(
                    "flex w-full items-center gap-3 border-b border-line px-4 py-2 text-left transition-colors last:border-b-0 hover:bg-surface",
                    s.i === cursor && "bg-surface"
                  )}
                >
                  <span className={cx("h-4 w-[2px] shrink-0 rounded-full", s.i === cursor ? "bg-fg" : "bg-transparent")} />
                  <span className="num w-6 shrink-0 font-mono text-[12px] text-fg-muted">{s.i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg" title={s.label}>
                    {s.label}
                    {s.reason && <span className="ml-2 font-mono text-[10.5px] text-fg-faint">{s.reason}</span>}
                  </span>
                  <Pill tone={effectTone(s)}>{s.effect}</Pill>
                </button>
              ))}
            </div>
          </Panel>
          <StepDetail className="lg:col-span-7" s={cur} prevRoot={prevRoot} sims={sims} />
        </div>
      )}

      <Panel title="Account diff" kicker="from the fork to the end of the scenario" padded={false}>
        <DiffTable rows={r.accounts} sims={sims} />
      </Panel>
    </div>
  );
}

function RootRow({ label, value, pill }: { label: string; value: string; pill?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0">
      <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">{label}</span>
      <span className="flex items-center gap-2">
        {value ? <Hex value={value} head={14} tail={10} /> : <span className="text-fg-faint">—</span>}
        {pill}
      </span>
    </div>
  );
}

function StepDetail({ s, prevRoot, sims, className }: { s: WhatIfStep; prevRoot: string; sims: Map<string, string>; className?: string }) {
  const changed = s.rootAfter !== prevRoot;
  return (
    <Panel
      className={className}
      kicker={`entry ${s.i + 1} · ${s.origin === "real" ? "real payload, replayed" : "hypothetical · not posted"} · ${s.payloadBytes} bytes`}
      title={s.label}
      actions={<Pill tone={effectTone(s)}>{s.effect}</Pill>}
    >
      {s.effect === "no-op" && (
        <div className={cx("mb-5 rounded-lg border px-4 py-3", s.reason === "not-determined" ? "border-bad/30 bg-bad-soft" : "border-warn/30 bg-warn-soft")}>
          <div className={cx("text-[13.5px] font-medium", s.reason === "not-determined" ? "text-bad" : "text-warn")}>
            {s.reasonLabel ?? "No-op"}
            {s.reason && <span className="ml-2 font-mono text-[10.5px] uppercase tracking-[0.1em] opacity-70">{s.reason}</span>}
          </div>
          {s.reasonDetail && <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{s.reasonDetail}</p>}
        </div>
      )}
      {s.note && <p className="mb-5 rounded-lg border border-line-strong bg-surface px-4 py-3 text-[13px] text-fg-muted">{s.note}</p>}
      {s.nonce !== undefined && <Spec label="Signed nonce">{s.nonce}</Spec>}
      {s.withdrawal && (
        <>
          <Spec label="Withdrawal index">{s.withdrawal.index}</Spec>
          <Spec label="Would pay">
            {qor(s.withdrawal.amount)} QOR to <span className="break-all font-mono text-[12px]">{s.withdrawal.recipient}</span>
          </Spec>
        </>
      )}
      <div className="mt-4">
        <div className="kicker mb-2">State diff</div>
        <div className="overflow-hidden rounded-lg border border-line">
          <DiffTable rows={s.diff.map((d) => ({ accountIdHex: d.accountIdHex, reserved: d.reserved, before: d.before, after: d.after }))} sims={sims} />
        </div>
      </div>
      <div className="mt-5 grid gap-4 border-t border-line pt-4 md:grid-cols-2">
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

function DiffTable({ rows, sims }: { rows: Array<Pick<TouchedAccount, "accountIdHex" | "reserved" | "before" | "after">>; sims: Map<string, string> }) {
  if (!rows.length) return <p className="px-4 py-3 text-[13px] text-fg-faint">No state change.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            <th className="px-4 py-2 font-normal">Account</th>
            <th className="px-4 py-2 text-right font-normal">Balance before</th>
            <th className="px-4 py-2 text-right font-normal">after (QOR)</th>
            <th className="px-4 py-2 text-right font-normal">Δ</th>
            <th className="px-4 py-2 text-right font-normal">Nonce</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const b = BigInt(r.before?.balance ?? "0");
            const a = BigInt(r.after?.balance ?? "0");
            const delta = a - b;
            const nb = r.before?.nonce ?? "0";
            const na = r.after?.nonce ?? "0";
            const sim = sims.get(r.accountIdHex);
            return (
              <tr key={r.accountIdHex} className="border-b border-line text-[12.5px] last:border-b-0">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2">
                    <Hex value={r.accountIdHex} head={10} tail={6} />
                    {sim && <Pill tone="sim">{sim}</Pill>}
                    {!r.before && r.after && !sim && <Pill tone="sim">new</Pill>}
                    {r.reserved && <Pill tone="idle">w/d counter</Pill>}
                  </div>
                </td>
                {r.reserved ? (
                  // The counter slot's "balance" is the rollup's next withdrawal index, not QOR.
                  <>
                    <td className="num px-4 py-2 text-right text-fg-muted">next index {b.toString()}</td>
                    <td className="num px-4 py-2 text-right text-fg">next index {a.toString()}</td>
                    <td className="num px-4 py-2 text-right text-fg-faint">—</td>
                  </>
                ) : (
                  <>
                    <td className="num px-4 py-2 text-right text-fg-muted">{r.before ? qor(r.before.balance) : <span className="text-fg-faint">—</span>}</td>
                    <td className="num px-4 py-2 text-right text-fg">{r.after ? qor(r.after.balance) : <span className="text-fg-faint">—</span>}</td>
                    <td className={cx("num px-4 py-2 text-right", delta === 0n ? "text-fg-faint" : "text-fg")}>
                      {delta === 0n ? "0" : `${delta > 0n ? "+" : "−"}${qor((delta < 0n ? -delta : delta).toString())}`}
                    </td>
                  </>
                )}
                <td className="num px-4 py-2 text-right font-mono">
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
