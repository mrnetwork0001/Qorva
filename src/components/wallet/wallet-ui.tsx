"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { Eye, LogOut, Wallet, X } from "lucide-react";
import type { QorexSignAndBroadcastResult } from "@qorechain/qorex-types";
import { Button, Pill, cx } from "../ui";
import { QOREX_INSTALL_URL, buildTx, shortAddr, useQorex, type UnsignedTx } from "./wallet";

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
            <span className="block font-mono text-[10.5px] uppercase tracking-[0.1em] text-ok">QoreX connected</span>
          </span>
        </Link>
        <button onClick={w.disconnect} aria-label="Disconnect" title="Disconnect (Qorva forgets your address)" className="flex h-8 w-8 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg">
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const label = w.status === "absent" ? "Get QoreX" : w.status === "connecting" ? "Connecting…" : w.status === "checking" ? "Looking for QoreX…" : "Connect QoreX";
  const action =
    w.status === "absent" ? (
      <a href={QOREX_INSTALL_URL} target="_blank" rel="noreferrer" className="contents">
        {label}
      </a>
    ) : (
      label
    );
  if (collapsed)
    return (
      <button
        onClick={w.status === "disconnected" ? w.connect : undefined}
        title={w.status === "absent" ? "Install QoreX to connect" : "Connect QoreX"}
        aria-label="Connect QoreX"
        className="flex items-center justify-center"
      >
        {icon}
      </button>
    );
  return (
    <div className={cx("flex items-center gap-2.5", compact && "gap-2")}>
      {!compact && icon}
      <span className="min-w-0 flex-1">
        {!compact && <span className="block text-[13px] text-fg">Read-only</span>}
        <button
          onClick={w.status === "disconnected" ? w.connect : undefined}
          disabled={w.status === "connecting" || w.status === "checking"}
          className={cx(
            "font-mono uppercase tracking-[0.1em] transition-colors disabled:opacity-60",
            compact ? "rounded-full border border-line-strong px-3 py-1.5 text-[10.5px] text-fg" : "text-[10.5px] text-fg-muted hover:text-fg"
          )}
        >
          {action}
        </button>
      </span>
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
          {result ? (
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
      {w.status === "absent" ? (
        <Button size="sm" variant="secondary" href={QOREX_INSTALL_URL}>
          Install QoreX to challenge
        </Button>
      ) : (
        <Button size="sm" onClick={start} disabled={busy || w.status === "checking" || w.status === "connecting"}>
          {busy ? "Rebuilding the fraud proof…" : w.status === "connected" ? `Challenge #${batchIndex} with QoreX` : "Connect QoreX to challenge"}
        </Button>
      )}
      <p className="mt-2 text-[12px] leading-relaxed text-fg-faint">
        Qorva rebuilds the proof from the chain and checks it exactly as the chain will. If the chain upholds it, the
        sequencer&apos;s bond is slashed and half goes to you.
      </p>
      {error && <p className="mt-2 text-[12.5px] text-bad">{error}</p>}
      {tx && <ConfirmTx tx={tx} onClose={() => setTx(undefined)} />}
    </div>
  );
}
