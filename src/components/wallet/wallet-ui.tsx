"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { Eye, LogOut, Wallet, X } from "lucide-react";
import type { QorexSignAndBroadcastResult } from "@qorechain/qorex-types";
import { Button, Pill, cx } from "../ui";
import { buildTx, shortAddr, useQorex, type UnsignedTx } from "./wallet";

const EXPLORER_TX = "https://dashboard.qorechain.io/explorer/tx/";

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const sign = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await w.sign(tx);
      setResult(r);
      onDone?.(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label="Review transaction" className="max-h-[94dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-line-strong bg-paper sm:max-w-lg sm:rounded-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper px-5 py-4">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-fg-faint">Review, then sign in QoreX</span>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 pt-5" style={{ paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}>
          <p className="text-[16px] leading-relaxed text-fg">{tx.summary}</p>
          <dl className="mt-4 divide-y divide-line rounded-xl border border-line">
            {[["From", w.address ?? ""], ["Network", tx.chainId], ...Object.entries(tx.details).map(([k, v]) => [k, String(v)])].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                <dt className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{k}</dt>
                <dd className="min-w-0 text-right font-mono text-[12px] text-fg-muted [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-[13px] leading-relaxed text-fg-faint">
            QoreX will show you this message, set the fee, and sign it with your secp256k1 key and your ML-DSA-87 key. Qorva
            never sees either key.
          </p>
          {error && <div className="mt-4 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}
          {!result && w.network === "mainnet" ? (
            <div className="mt-5">
              <NetworkGuard compact />
            </div>
          ) : result ? (
            <div className={cx("mt-5 rounded-xl border p-4", result.code === 0 ? "border-ok/30 bg-ok-soft" : "border-bad/30 bg-bad-soft")}>
              <div className="flex items-center justify-between gap-3">
                <Pill tone={result.code === 0 ? "ok" : "bad"}>{result.code === 0 ? "On chain" : `Refused · code ${result.code}`}</Pill>
                <Pill tone={result.shield === "shielded" ? "ok" : result.shield === "downgraded" ? "bad" : "idle"}>ML-DSA-87 layer: {result.shield}</Pill>
              </div>
              <a href={`${EXPLORER_TX}${result.txHash}`} target="_blank" rel="noreferrer" className="u-link mt-3 block font-mono text-[12px] text-fg [overflow-wrap:anywhere]">
                {result.txHash}
              </a>
            </div>
          ) : (
            <Button className="mt-5 w-full" onClick={sign} disabled={busy}>
              {busy ? "Waiting for QoreX…" : "Sign with QoreX"}
            </Button>
          )}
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
