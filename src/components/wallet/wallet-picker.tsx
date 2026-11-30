"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { QOREX_DOWNLOAD_URLS } from "@qorechain/qorex-types";
import { QOREX_ICON_DATA_URI } from "@qorechain/qorex-types/icon";
import { Pill, cx } from "../ui";
import { useQorex } from "./wallet";

/**
 * The one wallet picker every Connect button opens. It lists QoreChain wallets with an honest
 * status: only a wallet that can add QoreChain's hybrid ML-DSA-87 signature can be selected.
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

function Tile({ letter }: { letter: string }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line-strong bg-surface font-mono text-[15px] text-fg-faint">
      {letter}
    </span>
  );
}

function Unsupported({ letter, name, line, installed, why }: { letter: string; name: string; line: string; installed: boolean; why: string }) {
  return (
    <li className="flex gap-3.5 px-4 py-3.5 opacity-60">
      <Tile letter={letter} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] text-fg">{name}</span>
          <Pill tone="idle">{installed ? "installed · can't sign here" : "not compatible"}</Pill>
        </div>
        <p className="mt-0.5 text-[12.5px] text-fg-faint">{line}</p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg-muted">{why}</p>
      </div>
    </li>
  );
}

export function WalletPicker() {
  const w = useQorex();
  const detected = useDetected(w.pickerOpen);
  const qorexFound = w.status !== "absent" && w.status !== "checking";

  useEffect(() => {
    if (!w.pickerOpen) return;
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

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/65 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && w.closePicker()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-picker-title"
        className="hx-fig max-h-[94dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-paper shadow-elev-3 sm:max-w-[480px] sm:rounded-2xl"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-paper/95 px-5 pb-4 pt-5 backdrop-blur">
          <div>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint">QoreChain testnet · qorechain-diana</div>
            <h2 id="wallet-picker-title" className="mt-1.5 text-[20px] font-medium tracking-[-0.01em] text-fg">
              Connect a wallet
            </h2>
          </div>
          <button onClick={w.closePicker} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-md text-fg-faint hover:bg-surface hover:text-fg">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 pt-4" style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
          <p className="text-[13.5px] leading-relaxed text-fg-muted">
            QoreChain&apos;s native lane only accepts transactions that also carry an ML-DSA-87 signature, so a wallet has to
            add that post-quantum layer to be used here.
          </p>

          <div className="mt-4 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Works with Qorva</div>
          <ul className="mt-2 overflow-hidden rounded-xl border border-line-strong">
            <li>
              <button
                onClick={() => (qorexFound ? w.connectQorex() : undefined)}
                disabled={!qorexFound || w.status === "connecting"}
                className={cx(
                  "flex w-full gap-3.5 px-4 py-4 text-left transition-colors",
                  qorexFound ? "hover:bg-surface active:bg-surface" : "cursor-default"
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={QOREX_ICON_DATA_URI} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[15.5px] text-fg">QoreX</span>
                    <Pill tone={w.status === "connected" ? "ok" : qorexFound ? "ok" : w.status === "checking" ? "checking" : "warn"}>
                      {w.status === "connected" ? "connected" : w.status === "connecting" ? "check QoreX…" : qorexFound ? "detected" : w.status === "checking" ? "looking…" : "not installed"}
                    </Pill>
                  </span>
                  <span className="mt-0.5 block text-[12.5px] text-fg-faint">Official QoreChain wallet · hybrid secp256k1 + ML-DSA-87</span>
                  <span className="mt-1.5 block text-[12.5px] leading-relaxed text-fg-muted">
                    {qorexFound
                      ? "Select to connect. QoreX asks you to approve this site; Qorva then sees your public qor1 address only."
                      : "Install QoreX, then reload this page."}
                  </span>
                </span>
              </button>
              {!qorexFound && w.status !== "checking" && (
                <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
                  {(
                    [
                      ["Chrome, Brave, Edge", QOREX_DOWNLOAD_URLS.chrome],
                      ["Firefox", QOREX_DOWNLOAD_URLS.firefox],
                      ["Safari (Mac)", QOREX_DOWNLOAD_URLS.safari],
                    ] as const
                  ).map(([label, href]) => (
                    <a
                      key={href}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-line-strong px-3.5 py-1.5 text-[12.5px] text-fg transition-colors hover:border-line-bold hover:bg-surface"
                    >
                      Install for {label}
                    </a>
                  ))}
                </div>
              )}
            </li>
          </ul>
          {w.error && <p className="mt-3 rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-[12.5px] text-bad">{w.error}</p>}

          <div className="mt-5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Not compatible yet</div>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line">
            <Unsupported
              letter="K"
              name="Keplr"
              line="Cosmos wallet"
              installed={detected.keplr}
              why="Signs with a classical key only; QoreChain refuses native transactions without the ML-DSA-87 layer."
            />
            <Unsupported
              letter="L"
              name="Leap"
              line="Cosmos wallet"
              installed={detected.leap}
              why="Signs with a classical key only; QoreChain refuses native transactions without the ML-DSA-87 layer."
            />
            <Unsupported
              letter="E"
              name="MetaMask and other EVM wallets"
              line="QoreChain EVM, chain 9800"
              installed={detected.evm}
              why="Reach QoreChain's EVM lane only. Qorva's actions (key registration, fraud challenges) are native-lane messages."
            />
          </ul>

          <p className="mt-5 text-[12px] leading-relaxed text-fg-faint">
            Qorva never asks for a seed phrase or private key. Every transaction is shown to you and signed inside your
            wallet.{" "}
            <Link href="/privacy" onClick={w.closePicker} className="u-link text-fg-muted">
              What Qorva sees
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
