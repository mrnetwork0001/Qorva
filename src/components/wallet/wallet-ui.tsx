"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { ChevronDown, Eye, Loader2, LogOut, ShieldCheck, Wallet, X } from "lucide-react";
import { QOREX_ICON_DATA_URI } from "@qorechain/qorex-types/icon";
import { QorvaMark } from "../chrome";
import { Accent } from "../heroes/shared";
import type { QorexSignAndBroadcastResult } from "@qorechain/qorex-types";
import { Button, Pill, cx } from "../ui";
import { buildTx, shortAddr, useQorex, type UnsignedTx } from "./wallet";

import { explorerTx } from "@/lib/explorer";

/** Sidebar / header control. Collapsed: an icon; open: the account and a way out. */
export function WalletChip({ collapsed = false, compact = false }: { collapsed?: boolean; compact?: boolean }) {
  const w = useQorex();
  const icon = (
    <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full border", w.status === "connected" ? "border-ok/40 text-ok" : "border-line-strong text-fg-muted")}>
      {w.status === "connected" ? <Wallet className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
    </span>
  );

  if (w.status === "connected") {
    if (collapsed || compact)
      return (
        <Link href="/console?view=account" title={`Connected: ${w.address}`} aria-label="My account" className="flex items-center gap-2">
          {icon}
          {compact && <span className="font-mono text-[11px] text-fg-muted">{shortAddr(w.address)}</span>}
        </Link>
      );
    return (
      <div className="flex items-center gap-2.5">
        <Link href="/console?view=account" className="flex min-w-0 flex-1 items-center gap-2.5" title={w.address}>
          {icon}
          <span className="min-w-0">
            <span className="block truncate text-[13px] text-fg">{shortAddr(w.address)}</span>
            <span className={cx("block font-mono text-[10.5px] uppercase tracking-[0.1em]", w.network === "mainnet" ? "text-warn" : "text-ok")}>
              {w.network === "mainnet" ? "Mainnet · switch to testnet" : w.network === "testnet" ? "QoreX · testnet" : "QoreX connected"}
            </span>
          </span>
        </Link>
        <button onClick={w.disconnect} aria-label="Disconnect" title="Disconnect (Qorva forgets your address)" className="flex h-8 w-8 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg">
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const label = w.status === "connecting" ? "Connecting…" : "Connect wallet";
  if (collapsed)
    return (
      <button
        onClick={w.connect}
        title="Connect a wallet"
        aria-label="Connect a wallet"
        className="flex h-9 w-9 items-center justify-center rounded-full bg-fg text-paper transition-colors hover:bg-[#e4e4e7]"
      >
        <Wallet className="h-4 w-4" />
      </button>
    );
  // Phone header: a compact pill.
  if (compact)
    return (
      <button
        onClick={w.connect}
        disabled={w.status === "connecting"}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-fg px-3 text-[12px] font-medium text-paper transition-colors hover:bg-[#e4e4e7] disabled:opacity-60"
      >
        <Wallet className="h-3.5 w-3.5" />
        {w.status === "connecting" ? "Connecting…" : "Connect"}
      </button>
    );

  // Sidebar: a real primary button, with a one-line note that browsing needs no wallet.
  return (
    <div className="space-y-2">
      <button
        onClick={w.connect}
        disabled={w.status === "connecting"}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-fg text-[13.5px] font-medium text-paper transition-colors hover:bg-[#e4e4e7] disabled:opacity-60"
      >
        <Wallet className="h-4 w-4" />
        {label}
      </button>
      <p className="text-center text-[11.5px] leading-snug text-fg-faint">Browsing without a wallet. Connect to sign.</p>
    </div>
  );
}

/** Review an unsigned transaction, then hand it to QoreX. A bottom sheet on phones, a dialog from 640px. */
type SignStep = "review" | "signing" | "done" | "refused";

/**
 * QoreX refusals that retrying cannot fix: a message type its build cannot display ("cannot show what
 * /qorechain.rdk.v1.MsgPostRollupData does"; QoreX 1.2.6 / extension 0.4.6 and later display x/rdk
 * messages), or one it reserves for itself ("/qorechain.pqc.v1.MsgRegisterKEMKey is managed by the
 * wallet itself, not by a website").
 */
function unsupportedType(error: string): string | null {
  const m = /cannot show what (\/[\w.]+) does/i.exec(error) ?? /(\/[\w.]+) is managed by the wallet itself/i.exec(error);
  return m ? m[1] : null;
}
const walletManaged = (error: string) => /managed by the wallet itself/i.test(error);

/**
 * The one review-and-sign sheet every on-chain action opens. Styled like the wallet picker: the user
 * sees what will be signed, hands it to QoreX, and gets the transaction hash back.
 */
export function ConfirmTx({
  tx,
  onClose,
  onDone,
}: {
  tx: UnsignedTx;
  onClose: () => void;
  onDone?: (r: QorexSignAndBroadcastResult) => void;
}) {
  const w = useQorex();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<QorexSignAndBroadcastResult>();
  const [showDetails, setShowDetails] = useState(true);

  const step: SignStep = result ? (result.code === 0 ? "done" : "refused") : busy ? "signing" : "review";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = prev;
    };
  }, [busy, onClose]);

  const sign = async () => {
    setBusy(true);
    setError(undefined);
    setShowDetails(false);
    try {
      const r = await w.sign(tx);
      setResult(r);
      onDone?.(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setShowDetails(true);
    } finally {
      setBusy(false);
    }
  };

  const rows: [string, string][] = [
    ["From", w.address ?? ""],
    ["Network", tx.chainId === "qorechain-diana" ? "QoreChain testnet · qorechain-diana" : tx.chainId],
    ...Object.entries(tx.details).map(([k, v]) => [k, String(v)] as [string, string]),
  ];

  const title =
    step === "done" ? (
      <>
        Signed and <Accent className="text-ok">on chain.</Accent>
      </>
    ) : step === "refused" ? (
      <>
        The chain <Accent className="text-bad">refused it.</Accent>
      </>
    ) : step === "signing" ? (
      <>
        Approve in <Accent className="text-ok">QoreX.</Accent>
      </>
    ) : (
      <>
        Review, then <Accent className="text-ok">sign.</Accent>
      </>
    );

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-[3px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-tx-title"
        className="relative max-h-[94dvh] w-full overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-3xl border border-line-strong bg-paper shadow-elev-3 [scrollbar-width:thin] sm:max-w-[460px] sm:rounded-3xl"
      >
        <div aria-hidden className="grid-paper pointer-events-none absolute inset-x-0 top-0 h-56 opacity-70 [mask-image:linear-gradient(to_bottom,#000,transparent)]" />

        <div className="relative px-7 pt-7" style={{ paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}>
          {/* Qorva hands the message to QoreX */}
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line-strong bg-surface/80">
                <QorvaMark className="h-6 w-6" />
              </span>
              <span aria-hidden className="relative flex w-10 items-center">
                <span className="h-px w-full border-t border-dashed border-line-bold" />
                <span className={cx("absolute h-1.5 w-1.5 rounded-full", step === "signing" ? "animate-[handoff_1.2s_ease-in-out_infinite] bg-ok" : step === "done" ? "right-0 bg-ok" : step === "refused" ? "right-0 bg-bad" : "left-0 bg-fg-faint")} />
              </span>
              <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line-strong bg-surface/80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={QOREX_ICON_DATA_URI} alt="QoreX" width={26} height={26} className="h-[26px] w-[26px] rounded-md" />
              </span>
            </div>
            <button
              onClick={onClose}
              disabled={busy}
              aria-label="Close"
              className="-mr-2 -mt-1 flex h-9 w-9 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg disabled:opacity-40"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>

          {/* steps */}
          <ol className="mt-6 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em]">
            {(["Review", "Sign in QoreX", "On chain"] as const).map((label, i) => {
              const at = step === "review" ? 0 : step === "signing" ? 1 : 2;
              const state = i < at || step === "done" ? "past" : i === at ? "now" : "next";
              return (
                <li key={label} className="flex items-center gap-2">
                  {i > 0 && <span className={cx("h-px w-4", state === "next" ? "bg-line-strong" : "bg-fg-faint")} />}
                  <span
                    className={cx(
                      "flex items-center gap-1.5",
                      state === "now" && (step === "refused" ? "text-bad" : "text-fg"),
                      state === "past" && "text-ok",
                      state === "next" && "text-fg-faint",
                    )}
                  >
                    <span className={cx("h-1.5 w-1.5 rounded-full", state === "now" ? (step === "refused" ? "bg-bad" : "bg-fg") : state === "past" ? "bg-ok" : "bg-line-bold")} />
                    {label}
                  </span>
                </li>
              );
            })}
          </ol>

          <h2 id="confirm-tx-title" className="mt-4 text-[32px] font-light leading-[1.05] tracking-[-0.03em] text-fg">
            {title}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-fg-muted">{tx.summary}</p>

          {step !== "review" && (
            <button onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails} className="mt-4 flex items-center gap-1.5 text-[13px] text-fg-muted hover:text-fg">
              {showDetails ? "Hide what was signed" : "Show what was signed"}
              <ChevronDown className={cx("h-4 w-4 transition-transform", showDetails && "rotate-180")} />
            </button>
          )}
          {showDetails && (
          <dl className="mt-5 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface/40">
            {rows.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[118px_minmax(0,1fr)] items-baseline gap-3 px-4 py-2.5">
                <dt className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{k}</dt>
                <dd className="text-right font-mono text-[12px] text-fg-muted [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
          )}

          {error && unsupportedType(error) ? (
            <div className="mt-4 rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-[13px] leading-relaxed text-fg-muted">
              {walletManaged(error) ? (
                <>
                  <p className="font-medium text-fg">QoreX keeps this message for itself</p>
                  <p className="mt-1.5">
                    QoreX does not let a website send <code className="font-mono text-[12px] text-fg">{unsupportedType(error)}</code>,
                    and it does not register ML-KEM keys itself yet. Nothing was signed or sent. Register your key once with the SDK
                    (<code className="font-mono text-[12px] text-fg">npm run qorva:register-kem</code>, see My account); Qorva then
                    reads it from the chain.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium text-fg">Update QoreX to sign this</p>
                  <p className="mt-1.5">
                    QoreX only signs messages it can show you, and the version you have cannot display{" "}
                    <code className="font-mono text-[12px] text-fg">{unsupportedType(error)}</code>. Nothing was signed or sent.
                    QoreX 1.2.6 on Android and extension 0.4.6 show and sign rollup posts, withdrawals, challenges and deposits:
                    update QoreX, reload this page and try again.
                  </p>
                </>
              )}
            </div>
          ) : error ? (
            <p className="mt-4 rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] leading-relaxed text-bad">
              {error}
            </p>
          ) : null}

          {/* action */}
          {!result && w.network === "mainnet" ? (
            <div className="mt-6">
              <NetworkGuard compact />
            </div>
          ) : result ? (
            <div className="mt-6">
              <div className={cx("rounded-2xl border p-4", result.code === 0 ? "border-ok/30 bg-ok-soft" : "border-bad/30 bg-bad-soft")}>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={result.code === 0 ? "ok" : "bad"}>{result.code === 0 ? "Included in a block" : `Refused · code ${result.code}`}</Pill>
                  <Pill tone={result.shield === "shielded" ? "ok" : result.shield === "downgraded" ? "bad" : "idle"}>ML-DSA-87 {result.shield}</Pill>
                </div>
                <div className="mt-3 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">Transaction</div>
                <a
                  href={explorerTx(result.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="u-link mt-1 block font-mono text-[12px] text-fg [overflow-wrap:anywhere]"
                >
                  {result.txHash}
                </a>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <a
                  href={explorerTx(result.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-12 items-center justify-center rounded-full border border-line-strong text-[14px] text-fg transition-colors hover:border-line-bold hover:bg-surface"
                >
                  View on explorer
                </a>
                <button onClick={onClose} className="h-12 rounded-full bg-fg text-[14px] font-medium text-paper transition-colors hover:bg-[#e4e4e7]">
                  Done
                </button>
              </div>
            </div>
          ) : error && unsupportedType(error) ? (
            <button onClick={onClose} className="mt-6 flex h-14 w-full items-center justify-center rounded-full border border-line-strong text-[15px] text-fg transition-colors hover:border-line-bold hover:bg-surface">
              Close
            </button>
          ) : (
            <>
              <button
                onClick={sign}
                disabled={busy}
                className="mt-6 flex h-14 w-full items-center justify-center gap-3 rounded-full bg-fg text-[15.5px] font-medium text-paper transition-[background-color,transform] hover:bg-[#e4e4e7] active:scale-[0.99] disabled:opacity-80"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Waiting for QoreX…
                  </>
                ) : (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={QOREX_ICON_DATA_URI} alt="" width={24} height={24} className="h-6 w-6 rounded-md" />
                    {error ? "Try again" : "Sign with QoreX"}
                  </>
                )}
              </button>
              <p className="mt-2.5 text-center text-[12.5px] text-fg-faint">
                {busy ? "Check the QoreX window: it shows this message and the fee before you approve." : "QoreX sets the fee and shows you everything before you approve."}
              </p>
              {!busy && (
                <button onClick={onClose} className="mt-3 flex h-11 w-full items-center justify-center rounded-full text-[14px] text-fg-muted transition-colors hover:bg-surface hover:text-fg">
                  Cancel
                </button>
              )}
            </>
          )}

          <p className="mt-6 flex items-center justify-center gap-2 text-center text-[12px] text-fg-faint">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Signed in QoreX with secp256k1 + ML-DSA-87 · Qorva never sees your keys</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/** Shown next to a batch whose settled root does not reproduce: lets any connected visitor challenge it. */
export function ChallengeButton({ rollupId, batchIndex }: { rollupId: string; batchIndex: number }) {
  const w = useQorex();
  const [tx, setTx] = useState<UnsignedTx>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = async () => {
    if (w.status !== "connected") return w.connect();
    setBusy(true);
    setError(undefined);
    try {
      setTx(await buildTx({ action: "challenge", address: w.address, rollupId, batchIndex }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Button size="sm" onClick={start} disabled={busy || w.status === "connecting"}>
        {busy ? "Rebuilding the fraud proof…" : w.status === "connected" ? `Challenge #${batchIndex} with QoreX` : "Connect a wallet to challenge"}
      </Button>
      <p className="mt-2 text-[12px] leading-relaxed text-fg-faint">
        Qorva rebuilds the proof from the chain and checks it exactly as the chain will. If the chain upholds it, the
        sequencer&apos;s bond is slashed and half goes to you.
      </p>
      {error && <p className="mt-2 text-[12.5px] text-bad">{error}</p>}
      {tx && <ConfirmTx tx={tx} onClose={() => setTx(undefined)} />}
    </div>
  );
}

/**
 * Shown whenever QoreX is on QoreChain Mainnet. QoreX does not let a website switch networks today,
 * so this asks it to (works when QoreX allows it), explains the switch, and re-checks every few seconds.
 */
export function NetworkGuard({ compact = false }: { compact?: boolean }) {
  const w = useQorex();
  const [checking, setChecking] = useState(false);
  if (w.status !== "connected" || w.network !== "mainnet") return null;
  const recheck = async () => {
    setChecking(true);
    await w.ensureTestnet();
    setChecking(false);
  };
  return (
    <div role="alert" className={cx("rounded-xl border border-warn/40 bg-warn-soft text-left", compact ? "p-3" : "p-4")}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-medium text-warn">QoreX is on QoreChain Mainnet</span>
        <Pill tone="warn" live>
          waiting for testnet
        </Pill>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-fg-muted">
        Qorva runs on the testnet (<span className="font-mono">qorechain-diana</span>), and QoreX only signs on the network
        it has selected. QoreX does not let websites switch it, so:
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-fg-muted">
        <li>Open QoreX.</li>
        <li>In its network selector, choose QoreChain Testnet.</li>
        <li>Come back here: Qorva detects the switch on its own.</li>
      </ol>
      <Button size="sm" variant="secondary" className="mt-3" onClick={recheck} disabled={checking}>
        {checking ? "Checking…" : "I've switched"}
      </Button>
    </div>
  );
}
