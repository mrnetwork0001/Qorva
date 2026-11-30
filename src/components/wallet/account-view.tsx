"use client";

import { HeroBand } from "../hero-band";
import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx, type Tone } from "../ui";
import { buildTx, useQorex, type UnsignedTx } from "./wallet";
import { ConfirmTx } from "./wallet-ui";

interface AccountCheck {
  address: string;
  evmAddress: string;
  balanceQor: string | null;
  mldsa: { registered: boolean | null; algorithm: string | null; error?: string };
  possession: { proven: boolean | null; error?: string };
  kem: { registered: boolean | null; fingerprint: string | null; registeredHeight: number | null; error?: string };
  measuredAt: string;
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const tone = (v: boolean | null): Tone => (v === null ? "idle" : v ? "ok" : "warn");
const word = (v: boolean | null, yes: string, no: string) => (v === null ? "could not read" : v ? yes : no);

function Check({ title, state, label, why, children }: { title: string; state: Tone; label: string; why: string; children?: React.ReactNode }) {
  return (
    <div className="border-b border-line px-5 py-4 last:border-0">
      <div className="flex items-center justify-between gap-4">
        <span className="text-[14.5px] text-fg">{title}</span>
        <Pill tone={state}>{label}</Pill>
      </div>
      <p className="mt-1.5 text-[13px] leading-relaxed text-fg-faint">{why}</p>
      {children}
    </div>
  );
}

/** Generate an ML-KEM-1024 key pair in this browser, make the user save it, then register the public half with QoreX. */
function RegisterKem({ address, onDone }: { address: string; onDone: () => void }) {
  const [seed, setSeed] = useState<Uint8Array>();
  const [publicKey, setPublicKey] = useState<Uint8Array>();
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState<string>();
  const [showKey, setShowKey] = useState(false);
  const [tx, setTx] = useState<UnsignedTx>();
  const [error, setError] = useState<string>();

  const generate = () => {
    const s = crypto.getRandomValues(new Uint8Array(64));
    setSeed(s);
    setPublicKey(ml_kem1024.keygen(s).publicKey);
    setSaved(false);
    setNote(undefined);
    setShowKey(false);
  };
  const keyText = () =>
    seed && publicKey
      ? JSON.stringify(
          {
            kind: "qorva-ml-kem-1024-key",
            warning: "This seed is your ML-KEM-1024 secret. Anyone with it can open messages sealed to you. Keep it offline.",
            address,
            algorithm: "ML-KEM-1024 (FIPS 203)",
            seedHex: toHex(seed),
            publicKeyHex: toHex(publicKey),
            createdAt: new Date().toISOString(),
          },
          null,
          2
        )
      : "";
  const fileName = `qorva-ml-kem-1024-${address.slice(-6)}.json`;
  // In-app wallet browsers (QoreX on Android) often ignore downloads silently, so nothing here
  // marks the key as saved: the user confirms it, after downloading, copying or sharing it.
  const download = () => {
    const text = keyText();
    if (!text) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = fileName;
    a.click();
    setNote("If no file appeared (some in-app browsers ignore downloads), use Copy key or Share instead.");
  };
  const copy = async () => {
    const text = keyText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setNote("Copied. Paste it somewhere private you control (a password manager or private note), then tick the box below.");
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => {
    const text = keyText();
    if (!text) return;
    try {
      const file = new File([text], fileName, { type: "application/json" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: fileName });
      else await navigator.share({ title: fileName, text });
      setNote("Shared. Make sure it landed somewhere private, then tick the box below.");
    } catch {
      /* cancelled */
    }
  };
  const register = async () => {
    if (!publicKey) return;
    setError(undefined);
    try {
      setTx(await buildTx({ action: "kem-register", address, publicKeyHex: toHex(publicKey) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-line bg-surface/50 p-4">
      <ol className="space-y-3 text-[13.5px] text-fg-muted">
        <li className="flex items-center justify-between gap-3">
          <span>1. Create a key pair in this browser</span>
          <Button size="sm" variant="secondary" onClick={generate}>
            {seed ? "Create a new one" : "Create"}
          </Button>
        </li>
        <li className={cx("space-y-2.5", !seed && "opacity-40")}>
          <span className="block">2. Save the secret somewhere private (Qorva never sees it)</span>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={download} disabled={!seed}>
              Download
            </Button>
            <Button size="sm" variant="secondary" onClick={copy} disabled={!seed}>
              Copy key
            </Button>
            {canShare && (
              <Button size="sm" variant="secondary" onClick={share} disabled={!seed}>
                Share
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setShowKey((v) => !v)} disabled={!seed}>
              {showKey ? "Hide key" : "Show key"}
            </Button>
          </div>
          {showKey && seed && (
            <textarea
              readOnly
              value={keyText()}
              rows={6}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-md border border-line-strong bg-paper p-2.5 font-mono text-[11px] leading-relaxed text-fg-muted"
              aria-label="Your ML-KEM key (secret)"
            />
          )}
          {note && <p className="text-[12.5px] text-fg-faint">{note}</p>}
          <label className={cx("flex items-start gap-2 text-[13px]", seed ? "text-fg" : "text-fg-faint")}>
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} disabled={!seed} className="mt-0.5 accent-white" />
            I have saved this key. Without it, messages sealed to me cannot be opened, by anyone.
          </label>
        </li>
        <li className={cx("flex items-center justify-between gap-3", !saved && "opacity-40")}>
          <span>3. Register the public half with QoreX</span>
          <Button size="sm" onClick={register} disabled={!saved}>
            Review
          </Button>
        </li>
      </ol>
      {publicKey && (
        <p className="font-mono text-[11px] text-fg-faint [overflow-wrap:anywhere]">
          public key {toHex(publicKey).slice(0, 24)}… ({publicKey.length} bytes)
        </p>
      )}
      {error && <p className="text-[12.5px] text-bad">{error}</p>}
      {tx && <ConfirmTx tx={tx} onClose={() => setTx(undefined)} onDone={(r) => r.code === 0 && onDone()} />}
    </div>
  );
}

export function AccountView() {
  const w = useQorex();
  const [data, setData] = useState<AccountCheck>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [kemOpen, setKemOpen] = useState(false);

  const load = useCallback(async () => {
    if (!w.address) return;
    setLoading(true);
    setError(undefined);
    try {
      const r = await fetch(`/api/account?address=${encodeURIComponent(w.address)}`, { cache: "no-store" });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setData(j.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [w.address]);

  useEffect(() => {
    if (w.status === "connected") load();
    else setData(undefined);
  }, [w.status, load]);

  return (
    <div className="space-y-6">
      <HeroBand src="/images/account.webp">
      <div className="max-w-3xl">
        <Kicker index="Y">My account</Kicker>
        <h1 className="display-m mt-3">
          How quantum-safe is your address? <span className="text-fg-faint">Measured on QoreChain, not guessed.</span>
        </h1>
        <p className="mt-4 text-[14.5px] leading-relaxed text-fg-muted">
          Connect QoreX to see your own post-quantum status, read live from the testnet. Connecting shares only your public
          qor1 address. Anything that changes the chain is shown to you first and signed by QoreX, never by Qorva.
        </p>
      </div>
      </HeroBand>

      {w.status !== "connected" ? (
        <Panel title="Connect your wallet" kicker="QoreChain wallet">
          <ul className="space-y-2 text-[13.5px] leading-relaxed text-fg-muted">
            <li><strong className="text-fg">What Qorva sees:</strong> your public qor1 address. Nothing else.</li>
            <li><strong className="text-fg">What you can do:</strong> check your ML-DSA-87 and ML-KEM-1024 keys, register an ML-KEM key, and challenge a batch whose root does not reproduce.</li>
            <li><strong className="text-fg">What you never do here:</strong> type a seed phrase or a private key.</li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button onClick={w.connect} disabled={w.status === "connecting"}>
              {w.status === "connecting" ? "Connecting…" : "Connect a wallet"}
            </Button>
          </div>
          {w.error && <p className="mt-3 text-[13px] text-bad">{w.error}</p>}
        </Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <Panel
            className="lg:col-span-7"
            title="Post-quantum status"
            kicker={data ? `measured ${new Date(data.measuredAt).toISOString().slice(11, 19)} UTC` : "reading the testnet…"}
            padded={false}
            actions={
              <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
                <RefreshCw className={cx("h-3.5 w-3.5", loading && "animate-spin")} /> Re-check
              </Button>
            }
          >
            {error && <div className="m-5 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}
            <Check
              title="ML-DSA-87 signing key"
              state={data ? tone(data.mldsa.registered) : "checking"}
              label={data ? word(data.mldsa.registered, data.mldsa.algorithm ?? "registered", "not registered") : "…"}
              why="QoreChain's native lane requires a post-quantum signature next to the classical one. QoreX registers this key with your first transaction."
            />
            <Check
              title="Possession proven (precompile 0x0A02)"
              state={data ? tone(data.possession.proven) : "checking"}
              label={data ? word(data.possession.proven, "proven", "not proven") : "…"}
              why="The chain checked a proof that you actually hold the private key, so no one can register someone else's key as their own."
            />
            <Check
              title="ML-KEM-1024 encryption key"
              state={data ? tone(data.kem.registered) : "checking"}
              label={data ? word(data.kem.registered, "registered", "not registered") : "…"}
              why="Lets others seal data to you that stays private even against a future quantum computer (FIPS 203). Needed to be a member of a private rollup."
            >
              {data?.kem.registered && <p className="mt-2 font-mono text-[11.5px] text-fg-faint">fingerprint {data.kem.fingerprint} · block {data.kem.registeredHeight}</p>}
              {data && data.kem.registered === false && !kemOpen && (
                <p className="mt-3 rounded-lg border border-line bg-surface/50 px-3 py-2.5 text-[12.5px] leading-relaxed text-fg-muted">
                  QoreX registers ML-KEM keys itself and refuses to let any website do it (it answers that{" "}
                  <code className="font-mono text-[11.5px]">MsgRegisterKEMKey</code> &ldquo;is managed by the wallet itself&rdquo;).
                  Register one from inside QoreX; Qorva reads it from the chain and shows it here.
                </p>
              )}
              {kemOpen && w.address && <RegisterKem address={w.address} onDone={() => { setKemOpen(false); setTimeout(load, 6000); }} />}
            </Check>
          </Panel>
          <Panel className="lg:col-span-5" title="Account" kicker="QoreChain testnet">
            <Spec label="Address"><Hex value={w.address ?? ""} head={12} tail={6} /></Spec>
            <Spec label="EVM address">{data ? <Hex value={data.evmAddress} head={10} tail={6} /> : "—"}</Spec>
            <Spec label="Balance">{data?.balanceQor !== undefined && data?.balanceQor !== null ? `${data.balanceQor} QOR` : "—"}</Spec>
            <div className="mt-5 space-y-2 text-[13px] leading-relaxed text-fg-faint">
              <p>
                <strong className="text-fg-muted">Challenge a bad batch:</strong> when Replay finds a batch whose root does not
                reproduce, a Challenge button appears next to it. The proof is rebuilt from the chain before you sign.
              </p>
              <p>
                <strong className="text-fg-muted">Disconnect</strong> makes Qorva forget your address. To remove the site&apos;s
                access completely, revoke it in QoreX.
              </p>
            </div>
            <Button size="sm" variant="secondary" className="mt-5" onClick={w.disconnect}>
              Disconnect
            </Button>
          </Panel>
        </div>
      )}
    </div>
  );
}
