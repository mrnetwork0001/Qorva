"use client";

import { Select, plural } from "../select";
import { HeroBand } from "../hero-band";
import Link from "next/link";
import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  Coins,
  GitFork,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import type { TestnetStatus, TxRecord } from "../../lib/testnet-sequencer";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx, type Tone } from "../ui";
import { fmt } from "../use-network";

import { explorerTx } from "@/lib/explorer";

type Status = TestnetStatus & { replayError?: string };

const batchTone = (s: string): Tone =>
  s.includes("final") ? "ok" : s.includes("reject") || s.includes("challeng") ? "bad" : "warn";

const qor = (uqor: string) => (Number(uqor) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

function Step({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done: boolean | null;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex gap-4 border-t border-line py-4 first:border-t-0">
      <span
        className={cx(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px]",
          done ? "border-ok/40 bg-ok-soft text-ok" : "border-line-strong text-fg-faint"
        )}
      >
        {done ? <Check className="h-3 w-3" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <div className={cx("text-[14px]", done ? "text-fg-muted" : "text-fg")}>{title}</div>
        {children && <div className="mt-1.5 text-[12.5px] leading-relaxed text-fg-faint">{children}</div>}
      </div>
    </li>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="kicker">{label}</span>
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

const inputCls =
  "num h-10 w-full rounded-md border border-line-strong bg-paper px-3 text-[13px] text-fg outline-none focus:border-line-bold";

export function TestnetView({ onReplay }: { onReplay: (rollupId: string) => void }) {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<TxRecord[]>([]);
  const [acct, setAcct] = useState("A");
  const [amount, setAmount] = useState("1");
  const [kind, setKind] = useState<"deposit" | "transfer" | "withdraw">("deposit");
  const [lastReport, setLastReport] = useState<{ action: string; lines: string[]; data?: Record<string, unknown> } | null>(null);

  const load = useCallback(async (replay = false) => {
    const r = await fetch(`/api/testnet${replay ? "?replay=1" : ""}`, { cache: "no-store" });
    setS(await r.json());
  }, []);

  useEffect(() => {
    load(true).catch((e) => setError(String(e)));
  }, [load]);

  const act = async (label: string, body: Record<string, unknown>) => {
    setBusy(label);
    setError(null);
    try {
      const r = await fetch("/api/testnet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setFresh((f) => [...j.records, ...f]);
      if (j.report?.length || j.data) setLastReport({ action: String(body.action), lines: j.report ?? [], data: j.data });
      await load(body.action === "batch" || body.action === "claim" || body.action === "challenge");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const op = s?.operator;
  const funded = s?.needs.length ? s.needs.every((n) => n.met) : false;
  const live = Boolean((s?.configured || s?.readOnly) && s?.rollup.exists);
  const unconsumed = s?.rollup.inbox ? s.rollup.inbox.head - s.rollup.inbox.consumed : 0;
  const bannerTone: Tone = !s ? "checking" : live ? "ok" : s.configured ? "warn" : "idle";
  const bannerText = !s ? "Checking" : live ? (s.readOnly ? "Live · read-only" : "Live on testnet") : s.configured ? (funded ? "Ready to create" : "Needs funds") : "Off";

  return (
    <div className="space-y-6">
      <HeroBand src="/images/testnet.webp" imageClassName="object-center">
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <Kicker index="04">Testnet rollup</Kicker>
          <h1 className="display-m mt-3">
            {s?.rollupId ?? "qorva-l2"} on diana. <span className="text-fg-faint">Every step is a transaction you can open.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-[14.5px] leading-relaxed text-fg-muted">
            A real qledger-v1 rollup with based sequencing. Deposits and ML-DSA-44-signed L2 transactions go into the L1
            inbox, and batches are planned from it and anchored with the operator&apos;s ML-DSA-87 key. Each parent
            ledger is rebuilt with Replay, so Qorva refuses to sequence on top of a root it can&apos;t reproduce.
          </p>
        </div>
        <div className="lg:col-span-4">
          <div
            className={cx(
              "rounded-xl border p-4",
              bannerTone === "ok" ? "border-ok/30 bg-ok-soft" : bannerTone === "warn" ? "border-warn/30 bg-warn-soft" : "border-line bg-paper-2"
            )}
          >
            <div className="flex items-center justify-between">
              <span className="kicker">Mode</span>
              <Pill tone={bannerTone} live={live}>
                {bannerText}
              </Pill>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-fg-muted">
              {live && s?.readOnly
                ? "qorva-l2 is live on testnet. This public site shows it from its transaction record and the chain, and holds no key: the operator signs from its own machine, so the controls below are off here."
                : live
                ? "Operator key loaded from .env.local. Every action below signs a hybrid (ECDSA + ML-DSA-87) transaction on qorechain-diana."
                : s?.configured
                  ? "Operator key loaded. Fund the address below, then create the rollup."
                  : "No operator key configured. Nothing on this page is simulated: until a key is set, it only reads the chain."}
            </p>
          </div>
        </div>
      </div>
      </HeroBand>

      {error && <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}
      {s?.error && <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">Testnet read failed: {s.error}</div>}
      {s?.replayError && (
        <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{s.replayError}</div>
      )}

      {!live && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Panel className="lg:col-span-7" title="Bring qorva-l2 up" kicker="Four steps" actions={<KeyRound className="h-4 w-4 text-fg-faint" />}>
            <ol>
              <Step n={1} done={s ? s.configured : null} title="Create an operator key">
                Run <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-fg-muted">npm run qorva:operator -- --new</code>. It
                writes a testnet-only mnemonic to <span className="font-mono">.env.local</span> (git-ignored, mode 600),
                never prints it, and prints the qor1 address. Restart <span className="font-mono">npm run dev</span>{" "}
                afterwards.
              </Step>
              <Step n={2} done={s?.configured ? funded : null} title="Fund the operator">
                {op ? (
                  <>
                    Send testnet QOR to <Hex value={op.address} head={12} tail={6} />. The operator holds{" "}
                    <span className="num text-fg-muted">{op.balanceQor} QOR</span>.
                  </>
                ) : (
                  "The address appears here once a key is configured."
                )}{" "}
                Request a grant in the Developer Fest Discord; the faucet gives 100 QOR a day.
              </Step>
              <Step n={3} done={op ? op.pqcRegistered : null} title="Register the ML-DSA-87 key">
                Automatic: the first transaction sends <span className="font-mono">MsgRegisterPQCKeyV2</span> with a proof
                of possession, because a new account may send nothing else first.
              </Step>
              <Step n={4} done={s ? s.rollup.exists : null} title="Create the rollup and bond the submitter">
                <div className="mt-2">
                  <Button
                    size="sm"
                    disabled={!s?.configured || !funded || !!busy}
                    onClick={() => act("setup", { action: "setup" })}
                  >
                    {busy === "setup" ? "Signing…" : `Create ${s?.rollupId ?? "rollup"} & bond`}
                  </Button>
                </div>
              </Step>
            </ol>
          </Panel>
          <Panel className="lg:col-span-5" title="What it costs" kicker="Live x/rdk params" actions={<Coins className="h-4 w-4 text-fg-faint" />}>
            <Spec label="Rollup stake">{s?.params ? `${fmt(Number(s.params.stakeQor))} QOR` : null}</Spec>
            <Spec label="Burned at creation">
              {s?.params ? `${(Number(s.params.burnRate) * 100).toFixed(0)}% · ${fmt(Number(s.params.stakeQor) * Number(s.params.burnRate))} QOR` : null}
            </Spec>
            <Spec label="Submitter bond">{s?.params ? `${fmt(Number(s.params.bondQor))} QOR` : null}</Spec>
            <Spec label="Min deposit">{s?.params ? `${s.params.minDepositQor} QOR` : null}</Spec>
            <Spec label="Challenge window">{s?.params ? `${s.params.challengeWindowSec / 60} min` : null}</Spec>
            <Spec label="Posted data fee">{s?.params ? `${s.params.postFeePerByteUqor} uqor / byte` : null}</Spec>
            {s?.needs.length ? (
              <div className="mt-4 space-y-1.5 border-t border-line pt-4">
                {s.needs.map((n) => (
                  <div key={n.label} className="flex items-center justify-between gap-3 text-[12.5px]">
                    <span className="flex items-center gap-2 text-fg-muted">
                      <Pill tone={n.met ? "ok" : "warn"}>{n.met ? "covered" : "short"}</Pill>
                      {n.label}
                    </span>
                    <span className="num font-mono text-fg-faint">{qor(n.uqor)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </Panel>
        </div>
      )}

      {s?.rollup.exists && (
        <>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-6">
            {[
              ["Status", s.rollup.status],
              ["Batches", s.rollup.batches.length ? s.rollup.batches[0].batchIndex + 1 : 0],
              ["Inbox head", s.rollup.inbox?.head],
              ["Unbatched", unconsumed],
              ["Escrow", s.rollup.escrowQor ? `${s.rollup.escrowQor} QOR` : undefined],
              ["Bond", s.rollup.bondQor ? `${fmt(Number(s.rollup.bondQor))} QOR` : undefined],
            ].map(([l, v]) => (
              <div key={l as string} className="bg-paper-2 px-4 py-4">
                <div className="kicker">{l}</div>
                <div className="num mt-1.5 truncate text-[20px] font-light">
                  {v === undefined ? "—" : typeof v === "number" ? fmt(v) : v}
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <Panel className="lg:col-span-5" title="Post to the inbox" kicker="One L1 transaction each" actions={<Send className="h-4 w-4 text-fg-faint" />}>
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-1 rounded-md border border-line p-1">
                  {(["deposit", "transfer", "withdraw"] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() => setKind(k)}
                      className={cx(
                        "rounded px-2 py-1.5 text-[12.5px] capitalize",
                        kind === k ? "bg-surface-muted text-fg" : "text-fg-muted hover:text-fg"
                      )}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={kind === "deposit" ? "Credit L2 account" : "From L2 account"}>
                    <Select
                      aria-label="L2 account"
                      value={acct}
                      onChange={setAcct}
                      options={s.l2.map((a) => ({ value: a.label, label: `Account ${a.label}`, hint: `${a.balanceQor ?? "—"} QOR` }))}
                    />
                  </Field>
                  <Field label="QOR">
                    <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={inputCls} />
                  </Field>
                </div>
                <p className="text-[12px] leading-relaxed text-fg-faint">
                  {kind === "deposit"
                    ? "The operator escrows QOR on L1 (at least 1) and the chain appends a deposit to the inbox."
                    : kind === "transfer"
                      ? `An ML-DSA-44-signed transfer from ${acct} to ${acct === "A" ? "B" : "A"}, posted with postRollupData.`
                      : "An ML-DSA-44-signed withdrawal to the operator's qor1 address. It can be claimed after its batch finalizes."}
                </p>
                <Button
                  className="w-full"
                  disabled={!!busy || !s.configured}
                  onClick={() =>
                    act(kind, { action: kind, account: acct, amountQor: amount, to: acct === "A" ? "B" : "A" })
                  }
                >
                  {busy === kind ? "Signing…" : `Sign & post ${kind}`}
                </Button>
              </div>
            </Panel>

            <Panel
              className="lg:col-span-7"
              title="L2 accounts"
              kicker="Balances re-executed from L1 by Replay"
              actions={
                <>
                  <Button size="sm" variant="ghost" onClick={() => onReplay(s.rollupId)}>
                    <GitFork className="h-3.5 w-3.5" /> Open in Replay
                  </Button>
                  <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => { setBusy("refresh"); load(true).finally(() => setBusy(null)); }}>
                    <RefreshCw className={cx("h-3.5 w-3.5", busy === "refresh" && "animate-spin")} /> Replay
                  </Button>
                </>
              }
              padded={false}
            >
              <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    {["", "Account id (ML-DSA-44)", "Balance", "Nonce", "Pending"].map((h) => (
                      <th key={h} className="px-5 py-2.5 font-mono text-[10.5px] font-normal uppercase tracking-[0.1em] text-fg-faint">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.l2.map((a) => (
                    <tr key={a.label} className="border-b border-line last:border-b-0">
                      <td className="px-5 py-3 font-mono text-fg">{a.label}</td>
                      <td className="px-5 py-3">
                        <Hex value={a.accountIdHex} />
                      </td>
                      <td className="num px-5 py-3">{a.balanceQor ?? "—"} QOR</td>
                      <td className="num px-5 py-3 text-fg-muted">{a.nonce ?? "—"}</td>
                      <td className="num px-5 py-3 text-fg-muted">{a.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-line px-5 py-4">
                <p className="text-[12.5px] text-fg-faint">
                  {unconsumed > 0
                    ? `${unconsumed} inbox ${unconsumed === 1 ? "entry is" : "entries are"} waiting for a batch.`
                    : "The inbox is fully batched."}
                </p>
                <Button size="sm" disabled={!!busy || !s.configured || unconsumed === 0} onClick={() => act("batch", { action: "batch" })}>
                  <Layers className="h-3.5 w-3.5" /> {busy === "batch" ? "Planning & signing…" : "Submit anchored batch"}
                </Button>
              </div>
            </Panel>
          </div>

          <Panel title="Settled batches" kicker="From x/rdk" padded={false}>
            {s.rollup.batches.length === 0 ? (
              <p className="px-5 py-6 text-[13px] text-fg-faint">No batches yet. Post to the inbox, then submit one.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left">
                      {["#", "Status", "Txs", "Inbox", "State root", "Withdrawals", ""].map((h) => (
                        <th key={h} className="whitespace-nowrap px-5 py-2.5 font-mono text-[10.5px] font-normal uppercase tracking-[0.1em] text-fg-faint">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.rollup.batches.map((b) => {
                      const open = b.withdrawals.filter((w) => !w.claimedTx);
                      return (
                        <tr key={b.batchIndex} className="border-b border-line last:border-b-0">
                          <td className="num px-5 py-3 font-mono">{b.batchIndex}</td>
                          <td className="px-5 py-3">
                            <Pill tone={batchTone(b.status)}>{b.status}</Pill>
                          </td>
                          <td className="num px-5 py-3 text-fg-muted">{b.txCount}</td>
                          <td className="num whitespace-nowrap px-5 py-3 font-mono text-[12px] text-fg-muted">
                            {b.inboxStart + 1}–{b.inboxEnd}
                          </td>
                          <td className="px-5 py-3">
                            <Hex value={b.stateRoot} />
                          </td>
                          <td className="px-5 py-3 text-fg-muted">
                            {b.withdrawals.length === 0 ? (
                              "—"
                            ) : open.length === 0 ? (
                              <Pill tone="ok">all claimed</Pill>
                            ) : b.status.includes("final") ? (
                              <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => act("claim", { action: "claim", batchIndex: b.batchIndex })}>
                                <ArrowDownToLine className="h-3.5 w-3.5" /> Claim {open.length}
                              </Button>
                            ) : (
                              <span className="text-[12px]">{open.length} after the window</span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <Link
                              href={`/receipt/${s.rollupId}/${b.batchIndex}`}
                              className="inline-flex items-center gap-1 text-[12.5px] text-fg-muted hover:text-fg"
                            >
                              Receipt <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      {s && <DrillsPanel s={s} busy={busy} act={act} lastReport={lastReport} />}

      <Panel title="Transaction log" kicker="Every action, with its testnet hash" actions={<Wallet className="h-4 w-4 text-fg-faint" />} padded={false}>
        {(() => {
          const seen = new Set<string>();
          const rows = [...fresh, ...(s?.log ?? [])].filter((r) => (seen.has(r.hash) ? false : (seen.add(r.hash), true)));
          if (!rows.length)
            return <p className="px-5 py-6 text-[13px] text-fg-faint">Nothing signed yet. Each action you take here is listed with its hash and block.</p>;
          return (
            <ul>
              {rows.map((r) => (
                <li key={r.hash} className="flex items-center gap-4 border-b border-line px-5 py-3 last:border-b-0">
                  <Pill tone={r.ok ? "ok" : "bad"}>{r.ok ? "on-chain" : "refused"}</Pill>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] text-fg">{r.label}</div>
                    {r.error && <div className="truncate text-[12px] text-bad">{r.error}</div>}
                  </div>
                  <span className="num hidden font-mono text-[11.5px] text-fg-faint md:inline">block {fmt(r.height)}</span>
                  <a
                    href={explorerTx(r.hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[12px] text-fg-muted hover:text-fg"
                  >
                    {r.hash.slice(0, 10)}… <ArrowUpRight className="h-3 w-3" />
                  </a>
                </li>
              ))}
            </ul>
          );
        })()}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Drills: fault injection → watchtower challenge, and ML-KEM-1024          */
/* ------------------------------------------------------------------------ */

function DrillsPanel({
  s,
  busy,
  act,
  lastReport,
}: {
  s: Status;
  busy: string | null;
  act: (label: string, body: Record<string, unknown>) => Promise<void>;
  lastReport: { action: string; lines: string[]; data?: Record<string, unknown> } | null;
}) {
  const bad = s.drills?.bad ?? null;
  const challenge = s.drills?.challenges?.[0];
  const kem = s.drills?.kem;
  const post = kem?.posts?.[0];
  const w = s.watcher;
  const watcherFunded = w ? BigInt(w.balanceUqor) >= 2_000_000n : false;
  const badOpen = Boolean(bad && !bad.resolved && bad.onChainStatus);
  const manifest = lastReport?.action === "kem-open" ? (lastReport.data?.manifest as Record<string, unknown> | null) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <Panel
        className="lg:col-span-6"
        title="Fault injection → watchtower"
        kicker="Drill · deliberate wrong root, proven by a second account"
        actions={<ShieldAlert className="h-4 w-4 text-fg-faint" />}
      >
        <p className="text-[12.5px] leading-relaxed text-fg-faint">
          The operator submits one batch with one byte of its state root flipped (unanchored). Qorva&apos;s watchtower,
          signing with a separate key, rebuilds the parent ledger and inbox range from the chain alone, checks the fraud
          proof locally with <span className="font-mono">checkQledgerFraud</span>, then sends{" "}
          <span className="font-mono">challengeBatch</span>. The chain re-executes, removes the batch, rolls the inbox
          back and slashes the bond: half burned, half to the watchtower.
        </p>
        <div className="mt-4">
          <Spec label="Watchtower">
            {w ? <Hex value={w.address} head={12} tail={6} /> : s.watcherConfigured ? "…" : "not configured"}
          </Spec>
          <Spec label="Watchtower balance">{w ? `${w.balanceQor} QOR` : null}</Spec>
          <Spec label="Watchtower ML-DSA-87">
            {w ? <Pill tone={w.pqcRegistered ? "ok" : "idle"}>{w.pqcRegistered ? "registered" : "on first tx"}</Pill> : null}
          </Spec>
          <Spec label="Drill batch">
            {bad ? (
              <span className="inline-flex items-center gap-2">
                #{bad.batchIndex}
                <Pill tone={bad.resolved ? "ok" : bad.onChainStatus ? "bad" : "idle"}>
                  {bad.resolved ? "rejected" : bad.onChainStatus ?? "gone"}
                </Pill>
              </span>
            ) : (
              "none outstanding"
            )}
          </Spec>
          {bad && (
            <>
              <Spec label="Submitted root">
                <Hex value={`0x${bad.stateRoot}`} />
              </Spec>
              <Spec label="Honest root">
                <Hex value={`0x${bad.honestStateRoot}`} />
              </Spec>
            </>
          )}
          {bad?.resolved && (
            <>
              <Spec label="Resolved">
                {bad.resolved.tx ? (
                  <a href={explorerTx(bad.resolved.tx)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-fg-muted hover:text-fg">
                    fraud upheld · {bad.resolved.tx.slice(0, 10)}… <ArrowUpRight className="inline h-3 w-3" />
                  </a>
                ) : (
                  bad.resolved.how
                )}
              </Spec>
              {bad.resolved.challenger && (
                <Spec label="Challenger">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <Hex value={bad.resolved.challenger} head={10} tail={6} />
                    <Pill tone={w && bad.resolved.challenger === w.address ? "ok" : "idle"}>
                      {w && bad.resolved.challenger === w.address ? "Qorva's watchtower" : "independent watcher"}
                    </Pill>
                  </span>
                </Spec>
              )}
            </>
          )}
          {challenge && (
            <>
              <Spec label="Last challenge">
                <a href={explorerTx(challenge.tx)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-fg-muted hover:text-fg">
                  {challenge.tx.slice(0, 10)}… <ArrowUpRight className="inline h-3 w-3" />
                </a>
              </Spec>
              <Spec label="Slashed · reward · burned">
                {[challenge.slashed, challenge.challengerReward, challenge.burned].map((v) => (v ? qor(v.replace(/uqor$/, "")) : "—")).join(" · ")}{" "}
                QOR
              </Spec>
              <Spec label="Watchtower before → after">
                {qor(challenge.watcherBeforeUqor)} → {qor(challenge.watcherAfterUqor)} QOR
              </Spec>
            </>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={!!busy || !s.configured || !s.rollup.exists || !watcherFunded || badOpen}
            onClick={() => act("cheat", { action: "cheat" })}
          >
            {busy === "cheat" ? "Injecting…" : "1 · Inject faulty batch"}
          </Button>
          <Button
            size="sm"
            disabled={!!busy || !s.watcherConfigured || !bad || Boolean(bad?.resolved)}
            onClick={() => act("challenge", { action: "challenge", batchIndex: bad ? Number(bad.batchIndex) : undefined })}
          >
            {busy === "challenge" ? "Proving & challenging…" : "2 · Watchtower challenge"}
          </Button>
        </div>
        {!s.watcherConfigured && (
          <p className="mt-3 text-[12px] text-fg-faint">
            Set up the watchtower with <code className="font-mono">npm run qorva:watcher -- --new</code>, fund it with a few
            QOR, restart the dev server.
          </p>
        )}
        {s.watcherConfigured && !watcherFunded && (
          <p className="mt-3 text-[12px] text-fg-faint">The drill stays locked until the watchtower holds at least 2 QOR, so a wrong root is never left unchallenged.</p>
        )}
      </Panel>

      <Panel className="lg:col-span-6" title="ML-KEM-1024 sealed manifest" kicker="Drill · only registered recipients can read it" actions={<Lock className="h-4 w-4 text-fg-faint" />}>
        <p className="text-[12.5px] leading-relaxed text-fg-faint">
          Encapsulation keys go into the chain&apos;s KEM registry (<span className="font-mono">registerKemKey</span>). A batch
          manifest is sealed to the keys read back from the chain (<span className="font-mono">sealEnvelope</span>) and
          posted to the rollup inbox, where qledger-v1 executes it as a no-op. Reading it back, only a recipient&apos;s key
          opens it.
        </p>
        <div className="mt-4">
          {[
            ["Operator key", kem?.operator],
            ["Watchtower key", kem?.watcher],
          ].map(([label, k]) => {
            const v = k as NonNullable<Status["drills"]>["kem"]["operator"];
            return (
              <Spec key={label as string} label={label as string}>
                {v ? (
                  <span className="inline-flex items-center gap-2">
                    {v.localFingerprint ? <Hex value={v.localFingerprint} head={8} tail={4} copy={false} /> : "no key yet"}
                    <Pill tone={v.registered ? "ok" : "idle"}>{v.registered ? `on chain · ${v.registeredHeight}` : "not registered"}</Pill>
                  </span>
                ) : (
                  "—"
                )}
              </Spec>
            );
          })}
          <Spec label="Latest sealed post">
            {post ? (
              <a href={explorerTx(post.tx)} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-fg-muted hover:text-fg">
                {post.tx.slice(0, 10)}… · {post.bytes} B <ArrowUpRight className="inline h-3 w-3" />
              </a>
            ) : null}
          </Spec>
          {post && <Spec label="Recipients">{post.members.length}</Spec>}
          {post?.opened && (
            <Spec label="Read-back">
              {post.opened.ok ? (
                <span className="inline-flex flex-wrap justify-end gap-1.5">
                  <Pill tone="ok">recipient opened</Pill>
                  <Pill tone="ok">stranger refused</Pill>
                </span>
              ) : (
                <Pill tone="bad">check failed</Pill>
              )}
            </Spec>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!!busy || !s.configured} onClick={() => act("kem-register", { action: "kem-register" })}>
            {busy === "kem-register" ? "Registering…" : "1 · Register keys"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!!busy || !s.configured || !s.rollup.exists || !kem?.operator?.registered}
            onClick={() => act("sealed-post", { action: "sealed-post" })}
          >
            {busy === "sealed-post" ? "Sealing…" : "2 · Post sealed manifest"}
          </Button>
          <Button size="sm" disabled={!!busy || !post} onClick={() => act("kem-open", { action: "kem-open" })}>
            {busy === "kem-open" ? "Opening…" : "3 · Open it (read-only)"}
          </Button>
        </div>
        {manifest && (
          <pre className="mt-4 max-h-48 overflow-auto rounded-md border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed text-fg-muted">
            {JSON.stringify(manifest, null, 2)}
          </pre>
        )}
      </Panel>

      {lastReport && lastReport.lines.length > 0 && (
        <Panel className="lg:col-span-12" title={`Report · ${lastReport.action}`} kicker="What the last action checked">
          <ul className="space-y-1.5 font-mono text-[12px] leading-relaxed text-fg-muted">
            {lastReport.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
