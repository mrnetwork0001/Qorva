"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { ExitItem, ExitStatus, ExitsReport, RollupScan } from "../../lib/exits";
import { Button, Hex, Kicker, Panel, Pill, Skeleton, cx, type Tone } from "../ui";
import { shortAddr, useQorex, type UnsignedTx } from "../wallet/wallet";
import { ConfirmTx } from "../wallet/wallet-ui";

const EXPLORER_TX = "https://dashboard.qorechain.io/explorer/tx/";
const ADDR_RE = /^qor1[02-9ac-hj-np-z]{38,58}$/;

const GROUPS: Array<{ status: ExitStatus; title: string; blurb: string }> = [
  { status: "claimable", title: "Claimable", blurb: "Batch final, proof verified against the batch's withdrawals root, not yet paid." },
  { status: "unknown", title: "Status unknown", blurb: "Qorva could not read whether these were paid. A claim is safe: the chain refuses a second payment." },
  { status: "pending", title: "Pending", blurb: "Still inside the batch's challenge window. They become claimable when the batch finalizes." },
  { status: "blocked", title: "Cannot be claimed", blurb: "The chain would refuse these; the reason is on each row." },
  { status: "claimed", title: "Claimed", blurb: "Paid on QoreChain. The transaction is the chain's own record of it." },
];

const STATUS_PILL: Record<ExitStatus, { tone: Tone; label: string }> = {
  claimable: { tone: "idle", label: "Claimable" },
  unknown: { tone: "idle", label: "Unknown" },
  pending: { tone: "checking", label: "Pending" },
  blocked: { tone: "bad", label: "Blocked" },
  claimed: { tone: "ok", label: "Paid" },
};

const PHASE_LABEL: Record<RollupScan["phase"], string> = {
  queued: "queued",
  "reading-inbox": "reading inbox",
  executing: "replaying",
  ready: "replayed",
  stalled: "partly replayed",
  error: "read failed",
};

const qor = (uqor: string) => {
  if (!/^\d+$/.test(uqor)) return "—";
  const n = BigInt(uqor);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
};

function timeLeft(item: ExitItem, fetchedAt: number, now: number): string {
  const w = item.window;
  if (!w) return "—";
  if (w.mode === "time" && w.secondsRemaining !== undefined) {
    const s = Math.round(w.secondsRemaining - (now - fetchedAt) / 1000);
    if (s <= 0) return "window closed";
    if (s < 90) return `${s} s left`;
    const m = Math.round(s / 60);
    return m < 120 ? `${m} min left` : `${(m / 60).toFixed(1)} h left`;
  }
  if (w.mode === "blocks" && w.blocksRemaining !== undefined) {
    return w.blocksRemaining > 0 ? `${w.blocksRemaining.toLocaleString("en-US")} blocks left` : "window closed";
  }
  return "—";
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function ClaimButton({ item, lookedUp, onClaimed }: { item: ExitItem; lookedUp: string; onClaimed: () => void }) {
  const w = useQorex();
  const [tx, setTx] = useState<UnsignedTx>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mine = w.status === "connected" && w.address === lookedUp;

  const start = async () => {
    if (w.status !== "connected") return w.connect();
    if (!mine) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await fetch("/api/exits/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: w.address, rollupId: item.rollupId, batchIndex: item.batchIndex, withdrawalIndex: item.withdrawalIndex }),
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setTx(j.tx as UnsignedTx);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const label =
    w.status !== "connected" ? "Connect to claim" : !mine ? "Recipient signs" : busy ? "Building proof…" : `Claim ${qor(item.amountUqor)} QOR`;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <Button
        size="sm"
        variant={mine ? "primary" : "secondary"}
        onClick={start}
        disabled={busy || w.status === "connecting" || (w.status === "connected" && !mine)}
        title={w.status === "connected" && !mine ? "Connect the recipient's wallet to claim this withdrawal." : undefined}
      >
        {label}
      </Button>
      {error && <p className="max-w-[22rem] text-right text-[12px] leading-snug text-bad">{error}</p>}
      {tx && (
        <ConfirmTx
          tx={tx}
          onClose={() => setTx(undefined)}
          onDone={(r) => {
            if (r.code === 0) onClaimed();
          }}
        />
      )}
    </div>
  );
}

function Row({ item, lookedUp, fetchedAt, now, onClaimed }: { item: ExitItem; lookedUp: string; fetchedAt: number; now: number; onClaimed: () => void }) {
  const pill = STATUS_PILL[item.status];
  return (
    <li className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="num text-[18px] font-light tracking-[-0.01em] text-fg">{qor(item.amountUqor)} QOR</span>
          <Pill tone={pill.tone} live={item.status === "pending"}>
            {pill.label}
          </Pill>
          {item.proof && item.status !== "claimed" && (
            <Pill tone={item.proof.verified ? "ok" : "bad"} title="Merkle path checked against the withdrawals root the chain stored for this batch">
              {item.proof.verified ? `proof verified · ${item.proof.hashes} ${item.proof.hashes === 1 ? "hash" : "hashes"}` : "proof does not verify"}
            </Pill>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-fg-muted">
          <span>{item.rollupId}</span>
          <span>batch #{item.batchIndex}</span>
          <span>withdrawal #{item.withdrawalIndex}</span>
          {item.status === "pending" && <span className="text-fg">{timeLeft(item, fetchedAt, now)}</span>}
        </div>
        {item.status !== "claimable" && <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg-faint">{item.note}</p>}
      </div>
      <div className="sm:text-right">
        {item.status === "claimable" || item.status === "unknown" ? (
          <ClaimButton item={item} lookedUp={lookedUp} onClaimed={onClaimed} />
        ) : item.claimed ? (
          <a href={`${EXPLORER_TX}${item.claimed.tx}`} target="_blank" rel="noreferrer" className="u-link font-mono text-[12px] text-fg-muted" title={item.claimed.tx}>
            tx {item.claimed.tx.slice(0, 10)}…{item.claimed.tx.slice(-6)}
          </a>
        ) : (
          <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">{item.batchStatus}</span>
        )}
      </div>
    </li>
  );
}

function SummaryTile({ label, count, uqor, emphasis }: { label: string; count: number | null; uqor: string | null; emphasis?: boolean }) {
  return (
    <div className={cx("rounded-xl border px-4 py-3.5", emphasis && count ? "border-line-bold bg-surface" : "border-line bg-paper-2")}>
      <div className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">{label}</div>
      <div className="num mt-2 text-[26px] font-light leading-none tracking-[-0.02em] text-fg">{count === null ? "—" : count}</div>
      <div className="num mt-1.5 text-[12px] text-fg-muted">{uqor === null ? "—" : `${qor(uqor)} QOR`}</div>
    </div>
  );
}

function Coverage({ report }: { report: ExitsReport }) {
  const [open, setOpen] = useState(false);
  const done = report.rollups.filter((r) => r.phase === "ready").length;
  const busy = report.rollups.filter((r) => r.phase === "queued" || r.phase === "reading-inbox" || r.phase === "executing");
  const trouble = report.rollups.filter((r) => r.phase === "stalled" || r.phase === "error");
  return (
    <div className="rounded-xl border border-line bg-paper-2">
      <button onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left" aria-expanded={open}>
        <span className="text-[13.5px] text-fg-muted">
          Replayed <span className="num text-fg">{done}</span> of <span className="num text-fg">{report.rollups.length}</span> qledger-v1 rollups from their L1 inbox
          {busy.length > 0 && <span className="text-fg-faint"> · still reading {busy.map((r) => r.rollupId).join(", ")}</span>}
          {trouble.length > 0 && <span className="text-fg-faint"> · {trouble.length} with a gap</span>}
        </span>
        <span className="flex items-center gap-2">
          {busy.length > 0 ? (
            <Pill tone="checking" live>
              Indexing
            </Pill>
          ) : (
            <Pill tone={trouble.length ? "warn" : "idle"}>{trouble.length ? "Partial" : "All rollups"}</Pill>
          )}
          <span className="font-mono text-[11px] text-fg-faint">{open ? "Hide" : "Details"}</span>
        </span>
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[620px] text-left text-[12.5px]">
            <thead>
              <tr className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
                <th className="px-5 py-2.5 font-normal">Rollup</th>
                <th className="px-3 py-2.5 font-normal">Replay</th>
                <th className="px-3 py-2.5 text-right font-normal">Batches</th>
                <th className="px-3 py-2.5 text-right font-normal">Withdrawals</th>
                <th className="px-5 py-2.5 text-right font-normal">To this address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.rollups.map((r) => (
                <tr key={r.rollupId} title={r.note}>
                  <td className="px-5 py-2.5 font-mono text-fg">{r.rollupId}</td>
                  <td className="px-3 py-2.5 text-fg-muted">
                    {PHASE_LABEL[r.phase]}
                    {r.note && <span className="block max-w-[22rem] truncate text-[11.5px] text-fg-faint">{r.note}</span>}
                  </td>
                  <td className="num px-3 py-2.5 text-right text-fg-muted">
                    {r.indexedBatches.toLocaleString("en-US")}/{r.chainBatches ? r.chainBatches.toLocaleString("en-US") : "—"}
                  </td>
                  <td className="num px-3 py-2.5 text-right text-fg-muted">{r.phase === "ready" || r.phase === "stalled" ? r.withdrawalsTotal : "—"}</td>
                  <td className="num px-5 py-2.5 text-right text-fg">{r.phase === "ready" || r.phase === "stalled" ? r.forAddress : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Every withdrawal owed to an address across every qledger-v1 rollup, with a one-click claim. */
export function ExitsView() {
  const w = useQorex();
  const [input, setInput] = useState("");
  const [address, setAddress] = useState<string>();
  const [report, setReport] = useState<ExitsReport>();
  const [fetchedAt, setFetchedAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const touched = useRef(false);
  const seq = useRef(0);

  // Prefill from the connected wallet until the visitor types their own address.
  useEffect(() => {
    if (w.status === "connected" && w.address && !touched.current) {
      setInput(w.address);
      setAddress(w.address);
    }
  }, [w.status, w.address]);

  const load = useCallback(async (addr: string, wait: number, quiet = false) => {
    const my = ++seq.current;
    if (!quiet) {
      setLoading(true);
      setError(undefined);
    }
    try {
      const r = await fetch(`/api/exits?address=${encodeURIComponent(addr)}&wait=${wait}`, { cache: "no-store" });
      const j = await r.json();
      if (my !== seq.current) return;
      if (!j.ok) throw new Error(j.error);
      setReport(j.data);
      setFetchedAt(Date.now());
      setError(undefined);
    } catch (e) {
      if (my === seq.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!address) return;
    setReport(undefined);
    load(address, 20_000);
  }, [address, load]);

  // Keep polling while rollups are still being replayed, and slowly while anything is pending.
  const incomplete = report ? !report.complete : false;
  const hasPending = report ? report.items.some((i) => i.status === "pending") : false;
  useEffect(() => {
    if (!address || !report || loading) return;
    if (!incomplete && !hasPending) return;
    const id = setTimeout(() => load(address, 8_000, true), incomplete ? 5_000 : 30_000);
    return () => clearTimeout(id);
  }, [address, report, loading, incomplete, hasPending, load]);

  const now = useNow(hasPending);
  const valid = ADDR_RE.test(input.trim());
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const a = input.trim();
    if (!ADDR_RE.test(a)) return setError("Enter a qor1 address.");
    touched.current = true;
    if (a === address) load(a, 20_000);
    else setAddress(a);
  };

  const t = report?.totals;
  const lookedUpOwn = w.status === "connected" && report?.address === w.address;

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <Kicker index="X">Exit assistant</Kicker>
        <h1 className="display-m mt-3">
          Every withdrawal owed to you. <span className="text-fg-faint">Claim the ones the chain will pay.</span>
        </h1>
        <p className="mt-4 text-[14.5px] leading-relaxed text-fg-muted">
          Qorva replays every qledger-v1 rollup on the testnet from its real L1 inbox and lists each withdrawal to your address:
          pending inside the challenge window, claimable once the batch is final, or already paid. For a claimable one it builds
          the Merkle proof, checks it against the withdrawals root the chain stored, and hands QoreX an unsigned{" "}
          <span className="font-mono text-[13px]">MsgExecuteWithdrawal</span> to sign.
        </p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="sr-only" htmlFor="exits-address">
          qor1 address
        </label>
        <input
          id="exits-address"
          value={input}
          onChange={(e) => {
            touched.current = true;
            setInput(e.target.value);
          }}
          placeholder="qor1… (any address, read-only)"
          spellCheck={false}
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-paper px-3 font-mono text-[13px] text-fg outline-none placeholder:text-fg-faint focus:border-line-bold"
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={!valid || loading}>
            {loading && !report ? "Looking up…" : "Look up"}
          </Button>
          {w.status === "connected" && w.address && input.trim() !== w.address && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                touched.current = false;
                setInput(w.address!);
                setAddress(w.address);
              }}
            >
              Use my wallet
            </Button>
          )}
          {w.status !== "connected" && (
            <Button type="button" variant="secondary" onClick={w.connect} disabled={w.status === "connecting" || w.status === "checking"}>
              {w.status === "connecting" ? "Connecting…" : "Connect QoreX"}
            </Button>
          )}
        </div>
      </form>

      {!address && !error && (
        <Panel>
          <p className="text-[14px] text-fg-muted">Connect QoreX to see your own withdrawals, or paste any qor1 address to look one up read-only.</p>
          <p className="mt-2 text-[12.5px] text-fg-faint">Looking up an address needs no wallet. Only the recipient&apos;s wallet can sign a claim here.</p>
        </Panel>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-bad/30 bg-bad-soft px-5 py-3.5">
          <p className="text-[13px] text-bad">{error}</p>
          {address && (
            <Button size="sm" variant="secondary" onClick={() => load(address, 20_000)}>
              Try again
            </Button>
          )}
        </div>
      )}

      {address && !report && loading && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[92px] rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-12 rounded-xl" />
          <p className="text-[12.5px] text-fg-faint">
            Replaying each qledger-v1 rollup from its L1 inbox. The first look takes a while on busy rollups; later ones read only new batches.
          </p>
        </div>
      )}

      {report && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] text-fg-muted">
              <span>Withdrawals to</span>
              <Hex value={report.address} head={12} tail={6} className="text-fg" />
              {lookedUpOwn && <Pill tone="ok">your wallet</Pill>}
              {w.status === "connected" && !lookedUpOwn && <Pill tone="idle">read-only</Pill>}
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] text-fg-faint">
                {report.tip ? `tip ${report.tip.height.toLocaleString("en-US")} · ` : ""}
                {new Date(report.measuredAt).toLocaleTimeString()}
              </span>
              <Button size="sm" variant="ghost" onClick={() => address && load(address, 20_000)} disabled={loading} aria-label="Refresh">
                <RefreshCw className={cx("h-3.5 w-3.5", loading && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryTile label="Claimable" count={t!.claimable.count + t!.unknown.count} uqor={(BigInt(t!.claimable.uqor) + BigInt(t!.unknown.uqor)).toString()} emphasis />
            <SummaryTile label="Pending" count={t!.pending.count} uqor={t!.pending.uqor} />
            <SummaryTile label="Claimed" count={t!.claimed.count} uqor={t!.claimed.uqor} />
            <SummaryTile label="Blocked" count={t!.blocked.count} uqor={t!.blocked.uqor} />
          </div>

          {!report.claimLookup.ok && (
            <p className="rounded-xl border border-line bg-paper-2 px-5 py-3 text-[12.5px] text-fg-muted">
              The chain&apos;s executed-withdrawal index could not be read ({report.claimLookup.error}). Paid status is shown as unknown rather than guessed.
            </p>
          )}

          <Coverage report={report} />

          {report.items.length === 0 ? (
            <Panel>
              {report.complete ? (
                <>
                  <p className="text-[14px] text-fg">No withdrawals to this address on any qledger-v1 rollup.</p>
                  <p className="mt-2 text-[12.5px] text-fg-faint">
                    Every rollup was replayed from its inbox. Withdrawals appear here once a batch that commits them is settled on chain.
                  </p>
                </>
              ) : (
                <p className="text-[14px] text-fg-muted">
                  None found so far. Some rollups are still being replayed; this list updates on its own.
                </p>
              )}
            </Panel>
          ) : (
            GROUPS.map((gr) => {
              const list = report.items.filter((i) => i.status === gr.status);
              if (!list.length) return null;
              return (
                <Panel
                  key={gr.status}
                  padded={false}
                  kicker={`${list.length} · ${qor(list.reduce((n, i) => n + (/^\d+$/.test(i.amountUqor) ? BigInt(i.amountUqor) : 0n), 0n).toString())} QOR`}
                  title={gr.title}
                >
                  <p className="border-b border-line px-5 py-2.5 text-[12.5px] text-fg-faint">{gr.blurb}</p>
                  <ul className="divide-y divide-line">
                    {list.map((item) => (
                      <Row
                        key={`${item.rollupId}/${item.batchIndex}/${item.withdrawalIndex}`}
                        item={item}
                        lookedUp={report.address}
                        fetchedAt={fetchedAt}
                        now={now}
                        onClaimed={() => address && load(address, 20_000, true)}
                      />
                    ))}
                  </ul>
                </Panel>
              );
            })
          )}

          {w.status === "connected" && !lookedUpOwn && report.items.some((i) => i.status === "claimable" || i.status === "unknown") && (
            <p className="text-[12.5px] text-fg-faint">
              You are viewing {shortAddr(report.address)} read-only. Connect that address in QoreX to claim its withdrawals.
            </p>
          )}
        </>
      )}
    </div>
  );
}
