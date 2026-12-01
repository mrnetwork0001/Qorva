"use client";

import { Select, plural } from "../select";
import React, { useCallback, useEffect, useState } from "react";
import { Lock, Send, Layers } from "lucide-react";
import type {
  QorvaL2AccountRecord,
  QorvaL2BatchRecord,
  QorvaL2TransactionRecord,
  QorvaMerkleWitnessResult,
} from "../../lib/qorva-appchain-node";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx, type Tone } from "../ui";
import { fmt, timeAgo } from "../use-network";

export interface QorvaChainState {
  rollupId: string;
  chainId: string;
  executionVm: string;
  sequencing: string;
  stateRootHex: string;
  latestBatchIndex: number;
  inboxSequence: number;
  inboxAccumulatorHex: string;
  mempoolSize: number;
  totalBatches: number;
  totalTransactions: number;
  sequencerMlDsa87PubkeyBytes: number;
  sequencerMlKem1024PubkeyBytes: number;
  accounts: QorvaL2AccountRecord[];
  mempool: QorvaL2TransactionRecord[];
  batches: QorvaL2BatchRecord[];
  recentTransactions: QorvaL2TransactionRecord[];
}

export async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("/api/appchain/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result as T;
}

const anchorTone: Record<string, Tone> = {
  verified: "ok",
  rejected: "bad",
  unreachable: "bad",
  "not-checked": "sim",
};

export function SequencerView() {
  const [state, setState] = useState<QorvaChainState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [witness, setWitness] = useState<QorvaMerkleWitnessResult | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("5");
  const [memo, setMemo] = useState("OTC fill #1 · sealed");
  const [seal, setSeal] = useState(true);
  const [lastBatch, setLastBatch] = useState<QorvaL2BatchRecord | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await rpc<QorvaChainState>("qorva_getChainState");
      setState(s);
      setFrom((f) => f || s.accounts[1]?.accountIdHex || "");
      setTo((t) => t || s.accounts[2]?.accountIdHex || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const send = (andBatch: boolean) =>
    act(andBatch ? "send+batch" : "send", async () => {
      const r = await rpc<{ chainState: QorvaChainState }>("qorva_sendTransaction", {
        fromAccountIdHex: from,
        toAccountIdHex: to,
        amountUqor: (BigInt(Math.max(1, Math.floor(Number(amount) || 1))) * 1_000_000n).toString(),
        memo,
        encryptWithQoreSeal: seal,
      });
      setState(r.chainState);
      if (andBatch) {
        const b = await rpc<{ batch: QorvaL2BatchRecord; chainState: QorvaChainState }>("qorva_produceAnchoredBatch");
        setState(b.chainState);
        setLastBatch(b.batch);
      }
    });

  const produce = () =>
    act("batch", async () => {
      const b = await rpc<{ batch: QorvaL2BatchRecord; chainState: QorvaChainState }>("qorva_produceAnchoredBatch");
      setState(b.chainState);
      setLastBatch(b.batch);
    });

  const prove = (id: string) =>
    act("witness", async () => {
      setWitness(await rpc<QorvaMerkleWitnessResult>("qorva_getMerkleWitness", { accountIdHex: id }));
    });

  const label = (id?: string) => state?.accounts.find((a) => a.accountIdHex === id)?.label ?? "—";

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <Kicker index="S">Sequencer</Kicker>
          <h1 className="display-m mt-3">
            qorva-l2. <span className="text-fg-faint">Sign, seal, sequence, anchor.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-fg-muted">
            Every transfer is signed with an ML-DSA-44 account key and can be sealed to the sequencer with ML-KEM-1024.
            Each batch is executed with qledger-v1, then its v2 anchor bytes are signed with ML-DSA-87 and checked by the
            testnet EVM through precompile 0x0A01.
          </p>
        </div>
        <div className="lg:col-span-4">
          <div className="rounded-xl border border-sim/30 bg-sim-soft p-4">
            <div className="flex items-center justify-between">
              <span className="kicker text-sim">Mode</span>
              <Pill tone="sim">Local sequencer</Pill>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-fg-muted">
              Execution and signatures are real, but nothing here is posted to x/rdk. The on-chain version of this flow
              is under{" "}
              <a href="/console?view=testnet" className="text-fg underline decoration-line-bold underline-offset-2">
                Testnet rollup
              </a>
              .
            </p>
          </div>
        </div>
      </div>

      {error && <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-5">
        {[
          ["Batches", state?.totalBatches],
          ["Transactions", state?.totalTransactions],
          ["Accounts", state?.accounts.length],
          ["Mempool", state?.mempoolSize],
          ["Inbox seq", state?.inboxSequence],
        ].map(([l, v]) => (
          <div key={l as string} className="bg-paper-2 px-4 py-4">
            <div className="kicker">{l}</div>
            <div className="num mt-1.5 text-[22px] font-light">{v === undefined ? "—" : fmt(v as number)}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Panel className="lg:col-span-5" title="New transfer" kicker="ML-DSA-44 signed" actions={<Send className="h-4 w-4 text-fg-faint" />}>
          <div className="space-y-4">
            {[
              ["From", from, setFrom],
              ["To", to, setTo],
            ].map(([l, v, set]) => (
              <div key={l as string} className="block">
                <span className="kicker">{l as string}</span>
                <div className="mt-1.5">
                  <Select
                    aria-label={l as string}
                    mono={false}
                    value={v as string}
                    onChange={set as (x: string) => void}
                    placeholder="Loading accounts…"
                    options={(state?.accounts ?? []).map((a) => ({ value: a.accountIdHex, label: a.label, hint: `${a.balanceQor} QOR` }))}
                  />
                </div>
              </div>
            ))}
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="kicker">QOR</span>
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="numeric"
                  className="num mt-1.5 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[13px] outline-none focus:border-line-bold"
                />
              </label>
              <label className="col-span-2 block">
                <span className="kicker">Memo</span>
                <input
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[13px] outline-none focus:border-line-bold"
                />
              </label>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-line px-3 py-2.5">
              <span className="flex items-center gap-2 text-[13px] text-fg-muted">
                <Lock className="h-3.5 w-3.5" /> Seal with QoreSeal (ML-KEM-1024 + X25519)
              </span>
              <input type="checkbox" checked={seal} onChange={(e) => setSeal(e.target.checked)} className="accent-white" />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => send(true)} disabled={!!busy || !from || !to || from === to}>
                {busy === "send+batch" ? "Signing & anchoring…" : "Sign, sequence & anchor"}
              </Button>
              <Button variant="secondary" onClick={() => send(false)} disabled={!!busy || !from || !to || from === to}>
                Queue only
              </Button>
            </div>
          </div>
        </Panel>

        <Panel
          className="lg:col-span-7"
          title={lastBatch ? `Batch #${lastBatch.batchIndex} anchored` : "Latest anchor"}
          kicker="ML-DSA-87 · precompile 0x0A01"
          actions={
            <Button size="sm" variant="secondary" onClick={produce} disabled={!!busy || !state?.mempoolSize}>
              <Layers className="h-3.5 w-3.5" /> {busy === "batch" ? "Anchoring…" : `Produce batch (${state?.mempoolSize ?? 0})`}
            </Button>
          }
        >
          {(() => {
            const b = lastBatch ?? state?.batches[0];
            if (!b) return <p className="text-[13px] text-fg-faint">No batch yet.</p>;
            return (
              <div className="grid gap-x-8 md:grid-cols-2">
                <div>
                  <Spec label="Transactions">{b.txCount}</Spec>
                  <Spec label="Inbox range">
                    <span className="font-mono">
                      ({b.inboxStart}, {b.inboxEnd}]
                    </span>
                  </Spec>
                  <Spec label="Signature">{fmt(b.pqcAnchor.signatureBytes)} B</Spec>
                  <Spec label="Local verify">
                    <Pill tone={b.pqcAnchor.localVerified ? "ok" : "bad"}>{b.pqcAnchor.localVerified ? "valid" : "invalid"}</Pill>
                  </Spec>
                  <Spec label="On-chain 0x0A01">
                    <Pill tone={anchorTone[b.pqcAnchor.onChainStatus] ?? "idle"} title={b.pqcAnchor.onChainError}>
                      {b.pqcAnchor.onChainStatus.replace("-", " ")}
                    </Pill>
                  </Spec>
                  <Spec label="PRISM epoch">{b.pqcAnchor.prismEpoch}</Spec>
                </div>
                <div className="space-y-3 pt-2">
                  {[
                    ["Previous root", b.prevStateRootHex],
                    ["State root", b.stateRootHex],
                    ["Withdrawals root", b.withdrawalsRootHex],
                    ["Inbox range hash", b.dataHashHex],
                    ["Anchor signature", b.pqcAnchor.signaturePreviewHex],
                  ].map(([l, v]) => (
                    <div key={l}>
                      <div className="kicker">{l}</div>
                      <div className="mt-1">
                        <Hex value={v} head={14} tail={10} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Panel className="lg:col-span-7" title="Accounts" kicker="256-depth sparse Merkle tree" padded={false}>
          <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
                <th className="px-5 py-2 font-normal">Account</th>
                <th className="px-5 py-2 text-right font-normal">Balance</th>
                <th className="px-5 py-2 text-right font-normal">Nonce</th>
                <th className="px-5 py-2" />
              </tr>
            </thead>
            <tbody>
              {state?.accounts.map((a) => (
                <tr key={a.accountIdHex} className="border-b border-line last:border-b-0">
                  <td className="px-5 py-2.5">
                    <div className="text-[13px] text-fg">{a.label}</div>
                    <Hex value={a.accountIdHex} head={10} tail={6} />
                  </td>
                  <td className="num px-5 py-2.5 text-right text-[13px]">{a.balanceQor} QOR</td>
                  <td className="num px-5 py-2.5 text-right text-[13px] text-fg-muted">{a.nonce}</td>
                  <td className="px-5 py-2.5 text-right">
                    <button onClick={() => prove(a.accountIdHex)} className="text-[12.5px] text-fg-faint hover:text-fg">
                      Prove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Panel>

        <Panel className="lg:col-span-5" title="Inclusion proof" kicker="witness → partial tree → root">
          {witness ? (
            <div>
              <Spec label="Account">{witness.label}</Spec>
              <Spec label="Balance">{witness.balanceQor} QOR</Spec>
              <Spec label="Non-empty siblings">
                {witness.nonEmptySiblingsCount} of {witness.treeDepth}
              </Spec>
              <Spec label="Rebuilt root = state root">
                <Pill tone={witness.cryptographicProofValid ? "ok" : "bad"}>
                  {witness.cryptographicProofValid ? "valid" : "invalid"}
                </Pill>
              </Spec>
              <div className="mt-3">
                <div className="kicker">Rebuilt root</div>
                <div className="mt-1">
                  <Hex value={witness.partialTreeReconstructedRootHex} head={16} tail={12} />
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-fg-faint">Pick “Prove” on an account to rebuild the state root from its witness.</p>
          )}
        </Panel>
      </div>

      <Panel title="Transactions" kicker="newest first" padded={false}>
        <div className="max-h-[380px] overflow-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead className="sticky top-0 bg-paper-2">
              <tr className="border-b border-line font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
                <th className="px-5 py-2 font-normal">Kind</th>
                <th className="px-5 py-2 font-normal">From → to</th>
                <th className="px-5 py-2 text-right font-normal">QOR</th>
                <th className="px-5 py-2 font-normal">Signature</th>
                <th className="px-5 py-2 font-normal">Sealed</th>
                <th className="px-5 py-2 font-normal">Status</th>
                <th className="px-5 py-2 text-right font-normal">When</th>
              </tr>
            </thead>
            <tbody>
              {state?.recentTransactions.map((t) => (
                <tr key={t.txHash + t.timestamp} className="border-b border-line text-[12.5px] last:border-b-0">
                  <td className="px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-fg-muted">{t.kind.replace("L2_", "")}</td>
                  <td className="px-5 py-2.5 text-fg-muted">
                    <span className="text-fg">{t.fromLabel}</span> → {t.toLabel ?? t.recipientBech32?.slice(0, 14) + "…"}
                  </td>
                  <td className="num px-5 py-2.5 text-right">{t.amountQor}</td>
                  <td className="px-5 py-2.5">
                    {t.scheme === "L1_INBOX_BRIDGE" ? (
                      <span className="text-fg-faint">deposit</span>
                    ) : (
                      <Pill tone={t.signatureVerified ? "ok" : "bad"}>{fmt(t.signatureBytes)} B</Pill>
                    )}
                  </td>
                  <td className="px-5 py-2.5">{t.qoreSealEnvelope ? <Lock className="h-3.5 w-3.5 text-fg" /> : <span className="text-fg-faint">—</span>}</td>
                  <td className="px-5 py-2.5">
                    <span className={cx("font-mono text-[11px] uppercase", t.status === "ANCHORED" ? "text-fg-muted" : "text-warn")}>
                      {t.status === "ANCHORED" ? `batch #${t.batchIndex}` : "mempool"}
                    </span>
                  </td>
                  <td className="px-5 py-2.5 text-right text-fg-faint">{timeAgo(t.timestamp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
