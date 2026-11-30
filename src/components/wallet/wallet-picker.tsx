"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { ChevronDown, ShieldCheck, X } from "lucide-react";
import { QOREX_DOWNLOAD_URLS } from "@qorechain/qorex-types";
import { QOREX_ICON_DATA_URI } from "@qorechain/qorex-types/icon";
import { QorvaMark } from "../chrome";
import { Accent } from "../heroes/shared";
import { cx } from "../ui";
import { useQorex } from "./wallet";

/**
 * The one wallet picker every Connect button opens. Only a wallet that can add QoreChain's hybrid
 * ML-DSA-87 signature can be chosen; the others are explained, not offered.
 */

type Detected = { keplr: boolean; leap: boolean; evm: boolean };

function useDetected(open: boolean): Detected {
  const [d, setD] = useState<Detected>({ keplr: false, leap: false, evm: false });
  useEffect(() => {
    if (!open) return;
    const w = window as unknown as { keplr?: unknown; leap?: unknown; ethereum?: unknown };
    setD({ keplr: !!w.keplr, leap: !!w.leap, evm: !!w.ethereum });
  }, [open]);
  return d;
}

export function WalletPicker() {
  const w = useQorex();
  const detected = useDetected(w.pickerOpen);
  const [why, setWhy] = useState(false);
  const found = w.status !== "absent" && w.status !== "checking";

  useEffect(() => {
    if (!w.pickerOpen) return;
    setWhy(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && w.closePicker();
    window.addEventListener("keydown", onKey);
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = prev;
    };
  }, [w.pickerOpen, w]);

  if (!w.pickerOpen) return null;

  const others = [
    { name: "Keplr", installed: detected.keplr },
    { name: "Leap", installed: detected.leap },
    { name: "MetaMask / EVM", installed: detected.evm },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-[3px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && w.closePicker()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-picker-title"
        className="relative max-h-[94dvh] w-full overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-3xl border border-line-strong bg-paper shadow-elev-3 [scrollbar-width:thin] sm:max-w-[440px] sm:rounded-3xl"
      >
        {/* faint drafting grid behind the top of the card */}
        <div aria-hidden className="grid-paper pointer-events-none absolute inset-x-0 top-0 h-56 opacity-70 [mask-image:linear-gradient(to_bottom,#000,transparent)]" />

        <div className="relative px-7 pt-7" style={{ paddingBottom: "calc(1.5rem + env(safe-area-inset-bottom))" }}>
          <div className="flex items-start justify-between">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line-strong bg-surface/80">
              <QorvaMark className="h-6 w-6" />
            </span>
            <button onClick={w.closePicker} aria-label="Close" className="-mr-2 -mt-1 flex h-9 w-9 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg">
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>

          <h2 id="wallet-picker-title" className="mt-6 text-[34px] font-light leading-[1.05] tracking-[-0.03em] text-fg">
            Connect to <Accent className="text-ok">Qorva.</Accent>
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-fg-muted">
            QoreX adds the post-quantum ML-DSA-87 signature QoreChain requires. Qorva only reads your public qor1 address: no
            seed phrase, no sign-up.
          </p>

          {/* primary */}
          {found ? (
            <button
              onClick={() => w.connectQorex()}
              disabled={w.status === "connecting"}
              className="mt-7 flex h-14 w-full items-center justify-center gap-3 rounded-full bg-fg text-[15.5px] font-medium text-paper transition-[background-color,transform] hover:bg-[#e4e4e7] active:scale-[0.99] disabled:opacity-70"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={QOREX_ICON_DATA_URI} alt="" width={24} height={24} className="h-6 w-6 rounded-md" />
              {w.status === "connecting" ? "Approve in QoreX…" : w.status === "connected" ? "Connected" : "Continue with QoreX"}
            </button>
          ) : w.status === "checking" ? (
            <div className="mt-7 flex h-14 w-full items-center justify-center rounded-full border border-line-strong text-[14px] text-fg-faint">Looking for QoreX…</div>
          ) : (
            <div className="mt-7">
              <a
                href={QOREX_DOWNLOAD_URLS.chrome}
                target="_blank"
                rel="noreferrer"
                className="flex h-14 w-full items-center justify-center gap-3 rounded-full bg-fg text-[15.5px] font-medium text-paper transition-colors hover:bg-[#e4e4e7]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={QOREX_ICON_DATA_URI} alt="" width={24} height={24} className="h-6 w-6 rounded-md" />
                Install QoreX
              </a>
              <p className="mt-2.5 text-center text-[12.5px] text-fg-faint">
                For{" "}
                <a href={QOREX_DOWNLOAD_URLS.chrome} target="_blank" rel="noreferrer" className="u-link text-fg-muted">
                  Chrome, Brave, Edge
                </a>
                {" · "}
                <a href={QOREX_DOWNLOAD_URLS.firefox} target="_blank" rel="noreferrer" className="u-link text-fg-muted">
                  Firefox
                </a>
                {" · "}
                <a href={QOREX_DOWNLOAD_URLS.safari} target="_blank" rel="noreferrer" className="u-link text-fg-muted">
                  Safari
                </a>
                . Reload this page after installing.
              </p>
            </div>
          )}
          {found && w.status !== "connected" && (
            <p className="mt-2.5 text-center font-mono text-[10.5px] uppercase tracking-[0.14em] text-ok">QoreX detected in this browser</p>
          )}
          {w.error && <p className="mt-3 rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-center text-[12.5px] text-bad">{w.error}</p>}

          {/* or */}
          <div className="my-6 flex items-center gap-4 text-[13px] text-fg-faint">
            <span className="h-px flex-1 bg-line-strong" />
            or
            <span className="h-px flex-1 bg-line-strong" />
          </div>

          <button
            onClick={w.closePicker}
            className="flex h-12 w-full items-center justify-center rounded-full border border-line-strong text-[14.5px] text-fg transition-colors hover:border-line-bold hover:bg-surface"
          >
            Browse without a wallet
          </button>
          <p className="mt-2.5 text-center text-[12.5px] text-fg-faint">Replay, receipts, the debugger and the network board need no wallet.</p>

          {/* why only QoreX */}
          <div className="mt-6 rounded-2xl border border-line">
            <button onClick={() => setWhy((v) => !v)} aria-expanded={why} className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] text-fg-muted hover:text-fg">
              Why only QoreX?
              <ChevronDown className={cx("h-4 w-4 text-fg-faint transition-transform", why && "rotate-180")} />
            </button>
            {why && (
              <div className="border-t border-line px-4 pb-4 pt-3">
                <p className="text-[12.5px] leading-relaxed text-fg-muted">
                  QoreChain refuses native transactions that lack an ML-DSA-87 (FIPS 204) signature next to the classical one.
                  Today only QoreX adds it. Keplr and Leap sign classically, and EVM wallets reach the EVM lane only.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {others.map((o) => (
                    <span key={o.name} className="rounded-full border border-line-strong px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-faint">
                      {o.name} · {o.installed ? "installed, can't sign" : "not supported"}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <p className="mt-6 flex items-center justify-center gap-2 text-center text-[12px] text-fg-faint">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>
              Signed in QoreX with ML-DSA-87 · Qorva never holds your keys ·{" "}
              <Link href="/privacy" onClick={w.closePicker} className="u-link text-fg-muted">
                Privacy
              </Link>
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
