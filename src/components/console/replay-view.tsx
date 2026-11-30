"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileCheck2, GitFork, Play, Square } from "lucide-react";
import type { ReplayEvent } from "../../lib/replay-engine";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx } from "../ui";
import { ChallengeButton } from "../wallet/wallet-ui";
import { fmt, useOverview } from "../use-network";

type BatchEv = Extract<ReplayEvent, { type: "batch" }>;
type StartEv = Extract<ReplayEvent, { type: "start" }>;
type DoneEv = Extract<ReplayEvent, { type: "done" }>;

export function ReplayView({ initialRollup }: { initialRollup?: string }) {
  const { data: overview } = useOverview();
  const candidates = useMemo(
    () =>
      (overview?.rollups ?? [])
        .filter((r) => r.executionVm === "qledger-v1" && r.batchCount > 0)
        .sort((a, b) => b.batchCount - a.batchCount),
    [overview]
  );

  const [rollupId, setRollupId] = useState(initialRollup ?? "");
  const [running, setRunning] = useState(false);
  const [start, setStart] = useState<StartEv | null>(null);
  const [batches, setBatches] = useState<BatchEv[]>([]);
  const [done, setDone] = useState<DoneEv | null>(null);
  const [notice, setNotice] = useState<{ tone: "bad" | "warn"; text: string } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!rollupId && candidates.length) {
      const preferred = candidates.find((c) => c.rollupId === "veil-pay-1") ?? candidates[0];
      setRollupId(preferred.rollupId);
    }
  }, [candidates, rollupId]);

  const run = useCallback(async () => {
    if (!rollupId) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);
    setStart(null);
    setBatches([]);
    setDone(null);
    setNotice(null);
    setSelected(null);
    try {
      const res = await fetch(`/api/replay?rollup=${encodeURIComponent(rollupId)}&max=400&fresh=1`, { signal: ac.signal });
      if (!res.body) throw new Error("No stream from /api/replay");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const e = JSON.parse(line) as ReplayEvent;
          if (e.type === "start") setStart(e);
          else if (e.type === "batch") setBatches((b) => [...b, e]);
          else if (e.type === "done") setDone(e);
          else if (e.type === "skip") setNotice({ tone: "warn", text: e.reason });
          else if (e.type === "error") setNotice({ tone: "bad", text: e.message });
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setNotice({ tone: "bad", text: (err as Error).message });
    } finally {
      setRunning(false);
    }
  }, [rollupId]);

  // Arriving from a link (?rollup=…) starts the replay straight away.
  const autoRan = useRef(false);
  useEffect(() => {
    if (initialRollup && rollupId === initialRollup && !autoRan.current) {
      autoRan.current = true;
      run();
    }
  }, [initialRollup, rollupId, run]);

  const matched = batches.filter((b) => b.match).length;
  const diverged = batches.filter((b) => !b.match);
  const inboxOk = batches.filter((b) => b.inboxVerified === true).length;
  const totals = batches.reduce(
    (a, b) => ({
      entries: a.entries + b.entries,
      deposits: a.deposits + b.deposits,
      transfers: a.transfers + b.transfers,
      withdrawals: a.withdrawals + b.withdrawals,
      rejected: a.rejected + b.rejected,
    }),
    { entries: 0, deposits: 0, transfers: 0, withdrawals: 0, rejected: 0 }
  );
  const sel = selected !== null ? batches.find((b) => b.batchIndex === selected) ?? null : null;
  const total = start?.batchCount ?? 0;
  const verdict =
    done && done.diverged === 0 && done.batchesReplayed > 0
      ? { tone: "ok" as const, label: "Bit-for-bit match" }
      : done && done.diverged > 0
        ? { tone: "bad" as const, label: `${done.diverged} batch${done.diverged > 1 ? "es" : ""} diverge` }
        : running
          ? { tone: "checking" as const, label: "Replaying" }
          : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <Kicker index="R">Fork &amp; replay</Kicker>
          <h1 className="display-m mt-3 text-fg">
            Fork any QoreChain rollup. <span className="text-fg-faint">Re-execute its real L1 inbox, batch by batch.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-fg-muted">
            Qorva pulls the rollup&apos;s posts and deposits from the testnet, checks each batch&apos;s inbox range
            against the <span className="font-mono text-[13px]">dataHash</span> the sequencer committed, re-runs it with
            qledger-v1, and compares every state root. A divergence is a batch anyone can challenge.
          </p>
        </div>
        <div className="lg:col-span-5">
          <Panel>
            <label className="kicker" htmlFor="rollup">
              Rollup to fork
            </label>
            <div className="mt-3 flex gap-2">
              <select
                id="rollup"
                value={rollupId}
                onChange={(e) => setRollupId(e.target.value)}
                className="h-10 min-w-0 flex-1 rounded-md border border-line-strong bg-paper px-3 font-mono text-[13px] text-fg outline-none focus:border-line-bold"
              >
                {!candidates.length && <option value="">Loading rollups…</option>}
                {candidates.map((c) => (
                  <option key={c.rollupId} value={c.rollupId}>
                    {c.rollupId} · {c.batchCount} batches
                  </option>
                ))}
              </select>
              {running ? (
                <Button variant="secondary" onClick={() => abortRef.current?.abort()} className="h-10">
                  <Square className="h-3.5 w-3.5" /> Stop
                </Button>
              ) : (
                <Button onClick={run} disabled={!rollupId} className="h-10">
                  <Play className="h-3.5 w-3.5" /> Replay
                </Button>
              )}
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-fg-faint">
              {candidates.length} qledger-v1 rollups with settled batches on qorechain-diana. Source: x/rdk + the
              testnet transaction index.
            </p>
          </Panel>
        </div>
      </div>

      {notice && (
        <div
          className={cx(
            "rounded-lg border px-4 py-3 text-[13px]",
            notice.tone === "bad" ? "border-bad/30 bg-bad-soft text-bad" : "border-warn/30 bg-warn-soft text-warn"
          )}
        >
          {notice.text}
        </div>
      )}

      {(start || running) && (
        <>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-6">
            {[
              ["Batches", `${fmt(batches.length)}${total ? ` / ${fmt(total)}` : ""}`],
              ["Roots matched", fmt(matched)],
              ["Diverged", fmt(diverged.length)],
              ["Inbox ranges verified", `${fmt(inboxOk)}`],
              ["Inbox entries", fmt(totals.entries)],
              ["Time", done ? `${(done.ms / 1000).toFixed(1)} s` : running ? "…" : "—"],
            ].map(([l, v]) => (
              <div key={l} className="bg-paper-2 px-4 py-4">
                <div className="kicker">{l}</div>
                <div
                  className={cx(
                    "num mt-1.5 text-[22px] font-light tracking-[-0.02em]",
                    l === "Diverged" && diverged.length > 0 ? "text-bad" : "text-fg"
                  )}
                >
                  {v}
                </div>
              </div>
            ))}
          </div>

          <Panel
            kicker={start ? `${start.rollupId} · ${start.executionVm} · ${start.sequencing}` : "Starting"}
            title="Batch tape"
            actions={verdict && <Pill tone={verdict.tone} live={running}>{verdict.label}</Pill>}
          >
            <div className="flex flex-wrap gap-[3px]">
              {batches.map((b) => (
                <button
                  key={b.batchIndex}
                  onClick={() => setSelected(b.batchIndex)}
                  title={`#${b.batchIndex} · ${b.match ? "match" : "DIVERGES"} · ${b.entries} entries`}
                  className={cx(
                    "h-5 w-5 rounded-[3px] border transition-all duration-300 ease-thread",
                    b.match ? "border-transparent bg-fg/80 hover:bg-fg" : "border-bad bg-bad",
                    selected === b.batchIndex && "ring-2 ring-fg ring-offset-2 ring-offset-paper-2"
                  )}
                  style={{ animation: "q-fade 0.4s var(--ease-thread) both" }}
                />
              ))}
              {running &&
                Array.from({ length: Math.max(0, Math.min(total - batches.length, 120)) }).map((_, i) => (
                  <span key={`p${i}`} className="h-5 w-5 rounded-[3px] border border-line bg-transparent" />
                ))}
            </div>
            <p className="mt-4 text-[12px] text-fg-faint">
              One square per settled batch, in order. White means the replayed state root equals the root on L1; red
              means it diverges. Click a square to inspect it.
            </p>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-12">
            <Panel className="lg:col-span-7" title="Batches" kicker="chain root vs replayed root" padded={false}>
              <div className="max-h-[440px] overflow-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 bg-paper-2">
                    <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
                      <th className="px-4 py-2 font-normal">#</th>
                      <th className="px-4 py-2 font-normal">Inbox</th>
                      <th className="px-4 py-2 text-right font-normal">Dep</th>
                      <th className="px-4 py-2 text-right font-normal">Xfer</th>
                      <th className="px-4 py-2 text-right font-normal">W/d</th>
                      <th className="px-4 py-2 text-right font-normal">No-op</th>
                      <th className="px-4 py-2 font-normal">State root</th>
                      <th className="px-4 py-2 font-normal">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...batches].reverse().map((b) => (
                      <tr
                        key={b.batchIndex}
                        onClick={() => setSelected(b.batchIndex)}
                        className={cx(
                          "cursor-pointer border-b border-line text-[12.5px] transition-colors hover:bg-surface",
                          selected === b.batchIndex && "bg-surface"
                        )}
                      >
                        <td className="num px-4 py-2 text-fg">{b.batchIndex}</td>
                        <td className="num px-4 py-2 font-mono text-fg-muted">
                          {b.inboxStart}→{b.inboxEnd}
                        </td>
                        <td className="num px-4 py-2 text-right text-fg-muted">{b.deposits || "·"}</td>
                        <td className="num px-4 py-2 text-right text-fg-muted">{b.transfers || "·"}</td>
                        <td className="num px-4 py-2 text-right text-fg-muted">{b.withdrawals || "·"}</td>
                        <td className="num px-4 py-2 text-right text-fg-faint">{b.rejected || "·"}</td>
                        <td className="px-4 py-2">
                          <span className="hex">{b.replayedStateRoot.slice(0, 12)}…</span>
                        </td>
                        <td className="px-4 py-2">
                          <Pill tone={b.match ? "ok" : "bad"}>{b.match ? "match" : "diverges"}</Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <div className="space-y-6 lg:col-span-5">
              <Panel title={sel ? `Batch #${sel.batchIndex}` : "Select a batch"} kicker="evidence">
                {sel ? (
                  <div>
                    <Spec label="Inbox range">
                      <span className="font-mono">
                        ({sel.inboxStart}, {sel.inboxEnd}]
                      </span>
                    </Spec>
                    <Spec label="Range vs committed dataHash">
                      <Pill tone={sel.inboxVerified ? "ok" : sel.inboxVerified === false ? "bad" : "idle"}>
                        {sel.inboxVerified ? "verified" : sel.inboxVerified === false ? "mismatch" : "no hash"}
                      </Pill>
                    </Spec>
                    <Spec label="Chain txCount">{sel.chainTxCount}</Spec>
                    <Spec label="Submitted at">
                      <span className="font-mono">block {fmt(sel.submittedAt)}</span>
                    </Spec>
                    <div className="mt-4 space-y-3">
                      <div>
                        <div className="kicker">State root on L1</div>
                        <div className="mt-1">
                          <Hex value={sel.chainStateRoot} head={20} tail={16} />
                        </div>
                      </div>
                      <div>
                        <div className="kicker">State root replayed by Qorva</div>
                        <div className="mt-1">
                          <Hex
                            value={sel.replayedStateRoot}
                            head={20}
                            tail={16}
                            className={sel.match ? "" : "text-bad"}
                          />
                        </div>
                      </div>
                    </div>
                    {!sel.match && (
                      <div className="mt-5 rounded-lg border border-bad/30 bg-bad-soft p-4">
                        <div className="mb-3 text-[13px] text-bad">
                          This batch&apos;s settled root does not reproduce from its inbox. If it is still inside its challenge
                          window, anyone can prove it on chain.
                        </div>
                        <ChallengeButton rollupId={rollupId} batchIndex={sel.batchIndex} />
                      </div>
                    )}
                    <div className="mt-5 border-t border-line pt-4">
                      <Button size="sm" variant="secondary" href={`/receipt/${rollupId}/${sel.batchIndex}`}>
                        <FileCheck2 className="h-3.5 w-3.5" /> Settlement receipt for #{sel.batchIndex}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[13px] text-fg-faint">
                    Pick a square on the tape or a row in the table to see the two roots side by side.
                  </p>
                )}
              </Panel>

              <Panel
                title="Forked state"
                kicker={done ? `${done.accounts.length} accounts · root ${done.finalStateRoot.slice(0, 10)}…` : "after replay"}
                actions={<GitFork className="h-4 w-4 text-fg-faint" />}
                padded={false}
              >
                {done ? (
                  <div className="max-h-[260px] overflow-auto">
                    {done.accounts.map((a) => (
                      <div key={a.accountIdHex} className="flex items-center justify-between gap-3 border-b border-line px-5 py-2.5 last:border-b-0">
                        <Hex value={a.accountIdHex} head={10} tail={6} />
                        <span className="num text-[12.5px] text-fg">
                          {a.balanceQor} <span className="text-fg-faint">QOR · n{a.nonce}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="px-5 py-5 text-[13px] text-fg-faint">The local fork&apos;s accounts appear when the replay finishes.</p>
                )}
              </Panel>
            </div>
          </div>

          {done && (
            <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
              {[
                ["Deposits", totals.deposits],
                ["Transfers", totals.transfers],
                ["Withdrawals", totals.withdrawals],
                ["No-op entries", totals.rejected],
              ].map(([l, v]) => (
                <div key={l as string} className="bg-paper px-5 py-4">
                  <div className="kicker">{l}</div>
                  <div className="num mt-1.5 text-[20px] font-light text-fg">{fmt(v as number)}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
