"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { HeroBand } from "../hero-band";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx, shortHex } from "../ui";
import { shortAddr, useQorex, type UnsignedTx } from "../wallet/wallet";
import { ConfirmTx } from "../wallet/wallet-ui";
import {
  decodePlaintext,
  encodeMessage,
  envelopeSize,
  estimatePostCost,
  formatQor,
  fromBase64,
  openEnvelope,
  readKeyFile,
  sealEnvelope,
  sha256,
  toBase64,
  toHex,
  verifyUnsignedPost,
  type LoadedKey,
} from "./envelope";

/**
 * Post-quantum inbox. A message is sealed with ML-KEM-1024 in this browser, posted on chain to
 * the qorva-l2 rollup by the sender's QoreX wallet, and opened in the recipient's browser with the
 * key file they saved on "My account". Qorva's server only ever sees the sealed envelope.
 */

const EXPLORER_TX = "https://dashboard.qorechain.io/explorer/tx/";
const ADDR_RE = /^qor1[02-9ac-hj-np-z]{38,90}$/;
const enc = new TextEncoder();

interface RollupInfo {
  rollupId: string;
  chainId: string;
  epoch: number;
  feePerByte: number;
  minBillableBytes: number;
  maxPostBytes: number;
}
interface Lookup {
  address: string;
  registered: boolean;
  publicKeyHex: string | null;
  fingerprint: string | null;
  registeredHeight: number | null;
  rollup: RollupInfo;
}
interface Posted {
  tx: string;
  height: number;
  time: string | null;
  sequence: number | null;
  poster: string;
  bytes: number;
  dataHash: string;
  epoch: number;
  recipients: { member: string; fingerprint: string }[];
}
interface Listing {
  address: string;
  rollupId: string;
  chainId: string;
  currentKey: { registered: boolean; fingerprint: string | null };
  received: Array<Posted & { envelope: string; sealedToCurrentKey: boolean | null }>;
  sent: Posted[];
  scannedTxs: number;
  scannedAt: string;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.data as T;
}
const fp16 = (hex: string | null | undefined) => (hex ? `0x${hex.slice(0, 16)}` : "—");
const when = (t: string | null) => (t ? new Date(t).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—");
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const inputCls = "h-10 w-full rounded-md border border-line-strong bg-paper px-3 font-mono text-[13px] text-fg outline-none focus:border-line-bold";

/* ------------------------------------------------------------------------ */
/* Compose                                                                   */
/* ------------------------------------------------------------------------ */

interface Sealed {
  envelope: Uint8Array;
  sha256: string;
  recipients: string[];
  plaintextBytes: number;
  rollup: RollupInfo;
  /** The text the envelope was sealed from; editing the message invalidates the seal. */
  text: string;
  to: string;
  copy: boolean;
}

function Compose({ onSent }: { onSent: () => void }) {
  const w = useQorex();
  const [to, setTo] = useState("");
  const [lookup, setLookup] = useState<Lookup>();
  const [lookupError, setLookupError] = useState<string>();
  const [looking, setLooking] = useState(false);
  const [mine, setMine] = useState<Lookup>();
  const [copy, setCopy] = useState(true);
  const [text, setText] = useState("");
  const [sealed, setSealed] = useState<Sealed>();
  const [busy, setBusy] = useState<"seal" | "build" | null>(null);
  const [error, setError] = useState<string>();
  const [tx, setTx] = useState<UnsignedTx>();
  const [sent, setSent] = useState<string>();

  const recipient = to.trim();
  const validAddr = ADDR_RE.test(recipient);

  // Look the recipient up as soon as the address is complete.
  useEffect(() => {
    setLookup(undefined);
    setLookupError(undefined);
    if (!validAddr) return;
    let live = true;
    setLooking(true);
    const id = setTimeout(() => {
      getJson<Lookup>(`/api/inbox?recipient=${encodeURIComponent(recipient)}`)
        .then((d) => live && setLookup(d))
        .catch((e) => live && setLookupError(errText(e)))
        .finally(() => live && setLooking(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [recipient, validAddr]);

  // Your own key, for "keep a copy I can open".
  useEffect(() => {
    setMine(undefined);
    if (!w.address) return;
    getJson<Lookup>(`/api/inbox?recipient=${encodeURIComponent(w.address)}`).then(setMine).catch(() => undefined);
  }, [w.address]);

  const withCopy = Boolean(copy && mine?.registered && w.address && w.address !== recipient);
  const members = useMemo(() => (validAddr ? [recipient, ...(withCopy && w.address ? [w.address] : [])] : []), [validAddr, recipient, withCopy, w.address]);
  const draftBytes = useMemo(
    () => enc.encode(JSON.stringify({ schema: "qorva.inbox-message/v1", from: w.address ?? "", sentAt: new Date(0).toISOString(), text })).length,
    [text, w.address]
  );
  const rollup = lookup?.rollup ?? mine?.rollup;
  const size = members.length ? envelopeSize(members, draftBytes) : 0;
  const maxBytes = rollup?.maxPostBytes ?? 6144;
  const cost = rollup && size ? estimatePostCost(size, rollup.feePerByte) : undefined;
  const tooBig = size > maxBytes;
  const stale = sealed && (sealed.text !== text || sealed.to !== recipient || sealed.copy !== withCopy);

  const canSeal = Boolean(lookup?.registered && text.trim() && !tooBig && !busy);

  const seal = async () => {
    if (!lookup?.registered || !lookup.publicKeyHex) return;
    setBusy("seal");
    setError(undefined);
    setSent(undefined);
    try {
      const recipients = [{ member: lookup.address, encapsulationKey: lookup.publicKeyHex }];
      if (withCopy && mine?.publicKeyHex && w.address) recipients.push({ member: w.address, encapsulationKey: mine.publicKeyHex });
      const plaintext = encodeMessage({ from: w.address ?? "", sentAt: new Date().toISOString(), text });
      const envelope = await sealEnvelope({ chainId: lookup.rollup.chainId, rollupId: lookup.rollup.rollupId, epoch: lookup.rollup.epoch, recipients, plaintext });
      if (envelope.length > lookup.rollup.maxPostBytes) throw new Error(`Sealed, it is ${envelope.length} bytes; the limit is ${lookup.rollup.maxPostBytes}. Shorten the message.`);
      setSealed({
        envelope,
        sha256: toHex(await sha256(envelope)),
        recipients: recipients.map((r) => r.member),
        plaintextBytes: plaintext.length,
        rollup: lookup.rollup,
        text,
        to: recipient,
        copy: withCopy,
      });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const review = async () => {
    if (!sealed) return;
    if (w.status !== "connected" || !w.address) return w.connect();
    setBusy("build");
    setError(undefined);
    try {
      const r = await fetch("/api/inbox/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: w.address, envelope: toBase64(sealed.envelope) }),
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      // Never trust the server blindly: the message must carry exactly the bytes sealed here.
      const bad = verifyUnsignedPost(j.tx, { poster: w.address, rollupId: sealed.rollup.rollupId, envelope: sealed.envelope });
      if (bad) throw new Error(`Refusing to sign: ${bad}.`);
      setTx(j.tx as UnsignedTx);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel title="Compose" kicker="Sealed in this browser" className="lg:col-span-7">
      <label className="block">
        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">To</span>
        <input
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="qor1…"
          spellCheck={false}
          autoComplete="off"
          className={cx(inputCls, "mt-1.5")}
          aria-label="Recipient qor1 address"
        />
      </label>
      <div className="mt-2 min-h-[22px] text-[12.5px]">
        {recipient && !validAddr && <span className="text-fg-faint">Enter a full qor1 address.</span>}
        {validAddr && looking && !lookup && <span className="text-fg-faint">Looking up their ML-KEM-1024 key on QoreChain…</span>}
        {lookupError && <span className="text-bad">{lookupError}</span>}
        {lookup?.registered && (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Pill tone="ok">ML-KEM-1024 key on chain</Pill>
            <span className="font-mono text-[11.5px] text-fg-faint">
              fingerprint {fp16(lookup.fingerprint)} · block {lookup.registeredHeight}
            </span>
          </span>
        )}
        {lookup && !lookup.registered && (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Pill tone="warn">No ML-KEM key</Pill>
            <span className="text-fg-faint">This address cannot receive sealed messages until it registers a key on My account.</span>
          </span>
        )}
      </div>

      <label className="mt-4 block">
        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Message</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write something only they can read."
          rows={6}
          className="mt-1.5 w-full resize-y rounded-md border border-line-strong bg-paper p-3 text-[13.5px] leading-relaxed text-fg outline-none focus:border-line-bold"
          aria-label="Message"
        />
      </label>

      {mine?.registered && w.address && w.address !== recipient && (
        <label className="mt-2 flex items-center gap-2 text-[13px] text-fg-muted">
          <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} className="accent-white" />
          Also seal it to my own key, so I can open what I sent (adds ~1.7 KB)
        </label>
      )}

      <div className="mt-4 rounded-lg border border-line">
        <Spec label="Envelope" className="px-4">
          {size ? (
            <span className={cx(tooBig && "text-bad")}>
              {size.toLocaleString()} / {maxBytes.toLocaleString()} bytes
            </span>
          ) : (
            "—"
          )}
        </Spec>
        <Spec label="Posted-data fee" className="px-4">
          {cost && rollup ? `${formatQor(cost.dataFeeUqor)} QOR` : "—"}
        </Spec>
        <Spec label="Gas (estimate)" className="px-4">
          {cost ? `≈ ${formatQor(cost.gasFeeUqor)} QOR` : "—"}
        </Spec>
        <Spec label="Total (estimate)" className="px-4">
          {cost ? `≈ ${formatQor(cost.totalUqor)} QOR` : "—"}
        </Spec>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-fg-faint">
        The chain charges {rollup?.feePerByte ?? 10} uqor per byte posted (at least 1 KiB) plus gas. Each recipient adds about 1.7 KB of
        ML-KEM-1024 ciphertext. QoreX sets the final gas fee.
      </p>

      {error && <div className="mt-4 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}

      {!sealed || stale ? (
        <Button className="mt-5 w-full" onClick={seal} disabled={!canSeal}>
          {busy === "seal" ? "Sealing…" : stale ? "Seal again in this browser" : "Seal in this browser"}
        </Button>
      ) : (
        <div className="mt-5 space-y-3 rounded-xl border border-line bg-surface/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[14px] text-fg">Sealed. Review before you sign.</span>
            <Pill tone="idle">ML-KEM-1024 · AES-256-GCM</Pill>
          </div>
          <div>
            <Spec label="Recipients">{sealed.recipients.map((r) => shortAddr(r)).join(", ")}</Spec>
            <Spec label="Envelope">{sealed.envelope.length.toLocaleString()} bytes</Spec>
            <Spec label="SHA-256">
              <Hex value={`0x${sealed.sha256}`} head={12} tail={6} />
            </Spec>
            <Spec label="Rollup">{sealed.rollup.rollupId}</Spec>
          </div>
          <p className="text-[12.5px] leading-relaxed text-fg-faint">
            Your text was encrypted on this page. Qorva&apos;s server receives only these {sealed.envelope.length.toLocaleString()} sealed bytes, which
            will be public on chain. This page checks that the transaction Qorva builds carries exactly these bytes before QoreX sees it.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={review} disabled={busy !== null || w.status === "connecting"}>
              {busy === "build" ? "Building…" : w.status === "connected" ? "Review and sign with QoreX" : "Connect a wallet to send"}
            </Button>
            <Button variant="secondary" onClick={() => setSealed(undefined)} disabled={busy !== null}>
              Discard
            </Button>
          </div>
        </div>
      )}

      {sent && (
        <p className="mt-4 text-[13px] text-fg-muted">
          Sent:{" "}
          <a href={`${EXPLORER_TX}${sent}`} target="_blank" rel="noreferrer" className="u-link font-mono text-[12px] text-fg [overflow-wrap:anywhere]">
            {sent}
          </a>
        </p>
      )}

      {tx && (
        <ConfirmTx
          tx={tx}
          onClose={() => setTx(undefined)}
          onDone={(r) => {
            if (r.code === 0) {
              setSent(r.txHash);
              setSealed(undefined);
              setText("");
              setTimeout(onSent, 5000);
            }
          }}
        />
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------ */
/* Inbox                                                                     */
/* ------------------------------------------------------------------------ */

type Opened = { ok: true; body: ReturnType<typeof decodePlaintext> } | { ok: false; error: string };

function OpenedBody({ o, poster }: { o: Opened; poster: string }) {
  if (!o.ok) return <div className="mt-3 rounded-lg border border-bad/30 bg-bad-soft px-3 py-2 text-[12.5px] text-bad">{o.error}</div>;
  const b = o.body;
  return (
    <div className="mt-3 rounded-lg border border-line-strong bg-paper p-3">
      {b.kind === "message" ? (
        <>
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-fg [overflow-wrap:anywhere]">{b.message.text}</p>
          <p className="mt-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">
            sealed {when(b.message.sentAt)}
            {b.message.from && b.message.from !== poster && ` · claims to be from ${shortAddr(b.message.from)}; posted by ${shortAddr(poster)}`}
          </p>
        </>
      ) : b.kind === "json" ? (
        <pre className="max-h-72 overflow-auto font-mono text-[11.5px] leading-relaxed text-fg-muted">{JSON.stringify(b.json, null, 2)}</pre>
      ) : (
        <p className="whitespace-pre-wrap text-[13.5px] text-fg [overflow-wrap:anywhere]">{b.text}</p>
      )}
      <p className="mt-2 text-[11.5px] text-fg-faint">Decrypted in this browser. Nothing was sent anywhere.</p>
    </div>
  );
}

function Inbox({ refreshKey }: { refreshKey: number }) {
  const w = useQorex();
  const [data, setData] = useState<Listing>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState<LoadedKey>();
  const [keyError, setKeyError] = useState<string>();
  const [opened, setOpened] = useState<Record<string, Opened>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!w.address) return;
    setLoading(true);
    setError(undefined);
    try {
      setData(await getJson<Listing>(`/api/inbox?address=${encodeURIComponent(w.address)}`));
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [w.address]);

  useEffect(() => {
    setData(undefined);
    setOpened({});
    if (w.status === "connected") load();
  }, [w.status, load, refreshKey]);

  // The key lives only in this component's memory; switching accounts forgets it.
  useEffect(() => {
    setKey(undefined);
    setOpened({});
  }, [w.address]);

  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const onPaste = async () => {
    setKeyError(undefined);
    try {
      if (pasted.length > 64_000) throw new Error("That is too long to be a key.");
      const k = await readKeyFile(pasted.trim());
      if (k.address && w.address && k.address !== w.address) throw new Error(`This key belongs to ${shortAddr(k.address)}, not the connected ${shortAddr(w.address)}.`);
      setKey(k);
      setOpened({});
      setPasting(false);
      setPasted("");
    } catch (e) {
      setKeyError(errText(e));
    }
  };
  const onFile = async (f: File | undefined) => {
    setKeyError(undefined);
    if (!f) return;
    try {
      if (f.size > 64_000) throw new Error("That file is too large to be a key file.");
      const k = await readKeyFile(await f.text());
      if (k.address && w.address && k.address !== w.address) throw new Error(`This key file belongs to ${shortAddr(k.address)}, not the connected ${shortAddr(w.address)}.`);
      setKey(k);
      setOpened({});
    } catch (e) {
      setKeyError(errText(e));
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const open = async (m: Listing["received"][number]) => {
    if (!key || !w.address || !data) return;
    const entry = m.recipients.find((r) => r.member === w.address);
    if (entry && entry.fingerprint !== key.fingerprintHex) {
      setOpened((o) => ({ ...o, [m.tx + m.sequence]: { ok: false, error: `Sealed to key ${fp16(entry.fingerprint)}; the loaded key is ${fp16(key.fingerprintHex)}. Load the key file that was registered when this was sent.` } }));
      return;
    }
    try {
      const pt = await openEnvelope({ envelope: fromBase64(m.envelope), chainId: data.chainId, rollupId: data.rollupId, member: w.address, decapsulationKey: key.seed });
      setOpened((o) => ({ ...o, [m.tx + m.sequence]: { ok: true, body: decodePlaintext(pt) } }));
    } catch (e) {
      setOpened((o) => ({ ...o, [m.tx + m.sequence]: { ok: false, error: `Does not open with this key (${errText(e).replace(/^privpost: /, "")}).` } }));
    }
  };

  const keyMatches = key && data?.currentKey.fingerprint ? key.fingerprintHex === data.currentKey.fingerprint : null;

  return (
    <Panel
      title="Inbox"
      kicker={data ? `${data.received.length} to you · ${data.rollupId}` : w.status === "connected" ? "reading the chain…" : "connect to read"}
      className="lg:col-span-5"
      actions={
        w.status === "connected" ? (
          <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
            <RefreshCw className={cx("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
          </Button>
        ) : undefined
      }
    >
      {w.status !== "connected" ? (
        <div>
          <p className="text-[13.5px] leading-relaxed text-fg-muted">
            Connect QoreX to list the messages sealed to your address. Connecting shares only your public qor1 address.
          </p>
          <Button className="mt-4" onClick={w.connect} disabled={w.status === "connecting"}>
            {w.status === "connecting" ? "Connecting…" : "Connect a wallet"}
          </Button>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-line bg-surface/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13.5px] text-fg">Your ML-KEM key file</span>
              {key ? (
                <Button size="sm" variant="secondary" onClick={() => { setKey(undefined); setOpened({}); }}>
                  Forget key
                </Button>
              ) : (
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setPasting((v) => !v)}>
                    Paste key
                  </Button>
                  <Button size="sm" onClick={() => fileRef.current?.click()}>
                    Load key file
                  </Button>
                </span>
              )}
              <input ref={fileRef} type="file" accept=".json,application/json,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </div>
            {key && (
              <p className="mt-2 font-mono text-[11.5px] text-fg-faint">
                loaded · fingerprint {fp16(key.fingerprintHex)}
                {keyMatches === true && " · matches your registered key"}
                {keyMatches === false && " · not your currently registered key (opens only messages sealed to it)"}
              </p>
            )}
            {!key && pasting && (
              <div className="mt-3 space-y-2">
                <textarea
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  rows={5}
                  placeholder="Paste the key you copied from My account (it stays in this browser)"
                  className="w-full rounded-md border border-line-strong bg-paper p-2.5 font-mono text-[11px] text-fg outline-none focus:border-line-bold"
                  aria-label="Paste your ML-KEM key"
                />
                <Button size="sm" onClick={onPaste} disabled={!pasted.trim()}>
                  Use this key
                </Button>
              </div>
            )}
            {keyError && <p className="mt-2 text-[12.5px] text-bad">{keyError}</p>}
            <p className="mt-2 text-[12px] leading-relaxed text-fg-faint">
              The file you saved on My account. This page reads it locally; it is never uploaded, and closing the tab forgets it.
              {data && !data.currentKey.registered && " This address has no ML-KEM key registered yet, so nobody can seal to it."}
            </p>
          </div>

          {error && <div className="mt-4 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{error}</div>}

          <div className="mt-4">
            {!data && !error && <p className="text-[13px] text-fg-faint">Scanning {`qorva-l2`} posts for envelopes addressed to you…</p>}
            {data && data.received.length === 0 && (
              <p className="text-[13px] leading-relaxed text-fg-faint">
                No sealed messages to {shortAddr(data.address)} yet ({data.scannedTxs} posts on {data.rollupId} scanned).
              </p>
            )}
            <ul className="divide-y divide-line">
              {data?.received.map((m) => {
                const id = m.tx + m.sequence;
                const o = opened[id];
                return (
                  <li key={id} className="py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13.5px] text-fg">
                          From <span className="font-mono text-[12.5px]">{shortAddr(m.poster)}</span>
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-fg-faint">
                          {when(m.time)} · {m.bytes.toLocaleString()} B · {m.recipients.length} recipient{m.recipients.length === 1 ? "" : "s"}
                        </p>
                        <a href={`${EXPLORER_TX}${m.tx}`} target="_blank" rel="noreferrer" className="u-link font-mono text-[11px] text-fg-muted">
                          {shortHex(m.tx, 10, 6)} · block {m.height}
                        </a>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-2">
                        <Pill tone="ok" title="The envelope is in a transaction on QoreChain">On chain</Pill>
                        {o?.ok ? (
                          <Button size="sm" variant="ghost" onClick={() => setOpened((x) => { const n = { ...x }; delete n[id]; return n; })}>
                            Hide
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" onClick={() => open(m)} disabled={!key} title={key ? "Decrypt in this browser" : "Load your key file first"}>
                            Open
                          </Button>
                        )}
                      </div>
                    </div>
                    {m.sealedToCurrentKey === false && !o && (
                      <p className="mt-1 text-[11.5px] text-fg-faint">Sealed to an older key of yours ({fp16(m.recipients.find((r) => r.member === data.address)?.fingerprint)}).</p>
                    )}
                    {o && <OpenedBody o={o} poster={m.poster} />}
                  </li>
                );
              })}
            </ul>
            {data && data.sent.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">Sent by you · {data.sent.length}</p>
                <ul className="mt-2 space-y-1.5">
                  {data.sent.slice(0, 20).map((m) => (
                    <li key={m.tx + m.sequence} className="flex items-baseline justify-between gap-3 text-[12.5px] text-fg-muted">
                      <span className="min-w-0 truncate">to {m.recipients.map((r) => shortAddr(r.member)).join(", ")}</span>
                      <a href={`${EXPLORER_TX}${m.tx}`} target="_blank" rel="noreferrer" className="u-link shrink-0 font-mono text-[11px]">
                        {when(m.time)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------ */
/* Page                                                                      */
/* ------------------------------------------------------------------------ */

export function InboxView() {
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <div className="space-y-6">
      <HeroBand src="/images/lattice-cube.webp">
        <div className="max-w-3xl">
          <Kicker index="Y">Post-quantum inbox</Kicker>
          <h1 className="display-m mt-3">
            Send a message only they can open. <span className="text-fg-faint">Sealed with ML-KEM-1024 in your browser, posted on QoreChain.</span>
          </h1>
          <p className="mt-4 text-[14.5px] leading-relaxed text-fg-muted">
            Write to any qor1 address that has an ML-KEM-1024 key in QoreChain&apos;s KEM registry. Your browser encrypts the message to that
            key, QoreX signs the post, and the sealed envelope lands on the qorva-l2 rollup. The recipient opens it here with the key file
            they saved when they registered.
          </p>
        </div>
      </HeroBand>

      <div className="grid gap-6 lg:grid-cols-12">
        <Compose onSent={() => setRefreshKey((k) => k + 1)} />
        <Inbox refreshKey={refreshKey} />
      </div>

      <Panel title="What stays private" kicker="Read before you send">
        <div className="grid gap-5 text-[13px] leading-relaxed text-fg-muted md:grid-cols-2">
          <div>
            <p className="font-medium text-fg">Never leaves your browser</p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>The message text, before and after encryption.</li>
              <li>Your ML-KEM key file. It is read on this page and never uploaded.</li>
              <li>Your wallet keys. QoreX signs; Qorva never sees a key.</li>
            </ul>
          </div>
          <div>
            <p className="font-medium text-fg">Public on chain, to anyone</p>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>Who sent it (the signer) and every recipient&apos;s qor1 address: the envelope names them in clear so inboxes can find it.</li>
              <li>The envelope&apos;s size (so roughly the message length), the time, and the fee paid.</li>
              <li>The sealed bytes. Opening them takes a recipient&apos;s ML-KEM-1024 secret; ML-KEM (FIPS 203) is built to resist attacks by quantum computers.</li>
            </ul>
          </div>
        </div>
        <p className="mt-4 text-[12px] leading-relaxed text-fg-faint">
          There is no reply-to, no read receipt and no deletion: posts stay in the chain&apos;s transaction history. Lose the key file and the
          messages sealed to it cannot be opened by anyone, Qorva included. The sender field inside a message is what the sender typed; the
          signer shown as &ldquo;From&rdquo; is what the chain verified.
        </p>
      </Panel>
    </div>
  );
}
