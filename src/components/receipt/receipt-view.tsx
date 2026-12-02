"use client";

import { HeroBand } from "../hero-band";
import Link from "next/link";
import React, { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Download, FileCheck2, GitFork, RefreshCw } from "lucide-react";
import type { ReceiptVerification, SettlementReceipt } from "@qorechain/rdk";
import { Button, Hex, Kicker, Panel, Pill, Spec, cx } from "../ui";
import { fmt } from "../use-network";
import { verifyReceiptInBrowser, type BrowserVerification, type ReceiptForSignature } from "../../lib/receipt-browser-verify";

type Result =
  | {
      ok: true;
      receipt: SettlementReceipt;
      verification: ReceiptVerification;
      tampered: { valid: boolean; checks: ReceiptVerification["checks"] };
      ms: number;
    }
  | { ok: false; error: string };

const CHECKS: { key: keyof ReceiptVerification["checks"]; label: string; what: string }[] = [
  { key: "rollupLayerBinding", label: "Rollup ↔ layer", what: "The chain says this rollup id owns the receipt's layer." },
  { key: "batchStateRoot", label: "Batch state root", what: "The settled batch on x/rdk carries exactly this state root." },
  { key: "anchorOnChain", label: "Anchor on chain", what: "An x/multilayer anchor matches every field: root, heights, validator set, signature, time." },
  { key: "creatorAuthority", label: "Signer from chain", what: "The ML-DSA-87 public key was read from the chain, never from the receipt." },
  { key: "pqcSignature", label: "ML-DSA-87 signature", what: "The Dilithium-5 signature verifies over the canonical v2 anchor bytes." },
  { key: "chainBinding", label: "Chain binding", what: "The receipt names the chain that was queried, so it can't be replayed across networks." },
];

export function ReceiptView({ rollupId, batchIndex }: { rollupId?: string; batchIndex?: number }) {
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasted, setPasted] = useState("");
  // A pasted receipt that fails is reported inside the paste box; it never replaces the page's own result.
  const [pasteError, setPasteError] = useState<string>();

  const build = useCallback(async () => {
    if (!rollupId || batchIndex === undefined) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/receipt?rollup=${encodeURIComponent(rollupId)}&batch=${batchIndex}`, { cache: "no-store" });
      setRes(await r.json());
    } catch (e) {
      setRes({ ok: false, error: String(e) });
    } finally {
      setBusy(false);
    }
  }, [rollupId, batchIndex]);

  useEffect(() => {
    build();
  }, [build]);

  const verifyPasted = async () => {
    setBusy(true);
    setPasteError(undefined);
    try {
      const body = JSON.parse(pasted);
      const r = await fetch("/api/receipt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = (await r.json()) as Result;
      if (j.ok) {
        setRes(j);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        setPasteError(j.error);
      }
    } catch (e) {
      setPasteError(e instanceof SyntaxError ? "That is not valid JSON. Paste the whole receipt, from { to }." : String(e));
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    if (!res?.ok) return;
    const blob = new Blob([JSON.stringify(res.receipt, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `receipt-${res.receipt.rollupId}-${res.receipt.batchIndex}.json`;
    a.click();
  };

  const r = res?.ok ? res : null;
  const valid = r?.verification.valid;
  const title = r ? `${r.receipt.rollupId} · batch ${r.receipt.batchIndex}` : rollupId ? `${rollupId} · batch ${batchIndex}` : "Verify a receipt";

  return (
    <div className="mx-auto max-w-page px-6 pb-24 pt-14">
      <HeroBand src="/images/receipt.webp">
      <Kicker index="R">Settlement receipt</Kicker>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
        <h1 className="display-l">
          {title}.{" "}
          <span className="text-fg-faint">
            {!res || busy ? "Checking against the chain…" : valid ? "Valid on QoreChain." : res.ok ? "Not valid." : "Could not be built."}
          </span>
        </h1>
        <div className="flex gap-2">
          {rollupId && (
            <Button variant="secondary" size="sm" onClick={build} disabled={busy}>
              <RefreshCw className={cx("h-3.5 w-3.5", busy && "animate-spin")} /> Re-verify
            </Button>
          )}
          {r && (
            <Button variant="secondary" size="sm" onClick={download}>
              <Download className="h-3.5 w-3.5" /> receipt.json
            </Button>
          )}
        </div>
      </div>
      <p className="body-l mt-5 max-w-3xl">
        A settlement receipt is a portable proof that a rollup batch was anchored on QoreChain with a post-quantum
        signature. Anyone can check it: every field is re-read from live chain state, and the signer&apos;s key comes from
        the chain, not from the receipt.
      </p>

      </HeroBand>

      {res && !res.ok && (
        <div className="mt-8 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{res.error}</div>
      )}

      {r && (
        <div className="mt-10 grid gap-6 lg:grid-cols-12">
          <Panel
            className="lg:col-span-7"
            kicker={`Mode: ${r.verification.mode} · ${r.ms} ms`}
            title="Six checks against live chain state"
            actions={<Pill tone={valid ? "ok" : "bad"}>{valid ? "valid" : "not valid"}</Pill>}
            padded={false}
          >
            <ul>
              {CHECKS.map((c) => {
                const pass = r.verification.checks[c.key];
                const tamperPass = r.tampered.checks[c.key];
                return (
                  <li key={c.key} className="flex items-start gap-4 border-b border-line px-5 py-3.5 last:border-b-0">
                    <Pill tone={pass ? "ok" : "bad"} className="mt-0.5 w-[62px] justify-center">
                      {pass ? "pass" : "fail"}
                    </Pill>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] text-fg">{c.label}</div>
                      <div className="text-[12.5px] leading-relaxed text-fg-faint">{c.what}</div>
                    </div>
                    <span
                      className={cx("mt-1 whitespace-nowrap font-mono text-[10.5px] uppercase tracking-[0.08em]", tamperPass ? "text-fg-faint" : "text-bad")}
                      title="The same receipt with one hex digit of the state root changed"
                    >
                      tampered: {tamperPass ? "pass" : "fail"}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-line px-5 py-3.5 text-[12.5px] text-fg-faint">
              Control: the same receipt with one hex digit of the state root changed is{" "}
              <span className={r.tampered.valid ? "text-bad" : "text-ok"}>{r.tampered.valid ? "VALID (unexpected)" : "NOT VALID"}</span>.
            </div>
          </Panel>

          <Panel className="lg:col-span-5" kicker={`Receipt v${r.receipt.version}`} title="What was anchored" actions={<FileCheck2 className="h-4 w-4 text-fg-faint" />}>
            <Spec label="Chain">{r.receipt.chainId ?? "—"}</Spec>
            <Spec label="Rollup / layer">
              {r.receipt.rollupId} / {r.receipt.layerId}
            </Spec>
            <Spec label="Batch">{r.receipt.batchIndex}</Spec>
            <Spec label="State root">
              <Hex value={r.receipt.stateRoot} />
            </Spec>
            <Spec label="Creator">
              <Hex value={r.receipt.creator} head={10} tail={6} />
            </Spec>
            <Spec label="Algorithm">{r.receipt.algorithm}</Spec>
            <Spec label="Signature">
              <Hex value={r.receipt.pqcSignature} head={10} tail={6} /> <span className="text-fg-faint">({r.receipt.pqcSignature.length / 2} B)</span>
            </Spec>
            <Spec label="Main chain height">{fmt(r.receipt.mainChainHeight)}</Spec>
            <Spec label="Anchored at">{new Date(r.receipt.anchoredAt * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC</Spec>
            <Spec label="Sign bytes">{r.verification.signBytesVersion ?? "—"}</Spec>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" href={`/console?view=replay&rollup=${r.receipt.rollupId}`}>
                <GitFork className="h-3.5 w-3.5" /> Replay this rollup
              </Button>
            </div>
          </Panel>

          <InBrowserCheck receipt={r.receipt} />

          <Panel className="lg:col-span-12" kicker="Reproduce it yourself" title="No Qorva required">
            <pre className="overflow-x-auto rounded-lg border border-line bg-paper p-4 font-mono text-[12px] leading-relaxed text-fg-muted">
{`npm i @qorechain/rdk
node --input-type=module -e '
import { createRdkClient, buildSettlementReceipt, verifySettlementReceipt } from "@qorechain/rdk";
const rdk = createRdkClient({ network: "testnet" });
const r = await buildSettlementReceipt(rdk, "${r.receipt.rollupId}", ${r.receipt.batchIndex});
console.log(await verifySettlementReceipt(r, { client: rdk }));'`}
            </pre>
          </Panel>
        </div>
      )}

      <Panel className="mt-6" kicker="Someone sent you a receipt?" title="Paste it to verify">
        <textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder='{"version":2,"chainId":"qorechain-diana","rollupId":"…","batchIndex":0,…}'
          className="h-32 w-full resize-y rounded-md border border-line-strong bg-paper p-3 font-mono text-[12px] text-fg outline-none focus:border-line-bold"
        />
        <div className="mt-3 flex items-center justify-between gap-4">
          <p className="text-[12.5px] text-fg-faint">Checked against qorechain-diana. A fabricated receipt can&apos;t pass.</p>
          <Button size="sm" disabled={!pasted.trim() || busy} onClick={verifyPasted}>
            Verify receipt
          </Button>
        </div>
        {pasteError && <p className="mt-3 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{pasteError}</p>}
      </Panel>

      <div className="mt-10 flex items-center gap-2 text-[12.5px] text-fg-faint">
        <Link href="/console?view=watchtower" className="inline-flex items-center gap-1 hover:text-fg">
          Find more batches in the Watchtower <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

/**
 * The ML-DSA-87 signature checked again in this browser, with no Qorva server involved: the creator's
 * key is read from QoreChain's REST API, the signed bytes are rebuilt from the receipt, and the
 * signature is verified with QoreChain's own FIPS-204 library (@qorechain/pqc).
 */
function InBrowserCheck({ receipt }: { receipt: SettlementReceipt }) {
  const [v, setV] = useState<BrowserVerification | null>(null);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true);
    setErr(undefined);
    try {
      setV(await verifyReceiptInBrowser(receipt as unknown as ReceiptForSignature));
    } catch (e) {
      setV(null);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [receipt]);
  useEffect(() => {
    run();
  }, [run]);
  return (
    <Panel
      className="lg:col-span-12"
      kicker="No Qorva server involved"
      title="Checked again in your browser"
      actions={
        <span className="flex items-center gap-2">
          {v && <Pill tone={v.ok ? "ok" : "bad"}>{v.ok ? "signature valid" : "signature invalid"}</Pill>}
          <Button size="sm" variant="ghost" onClick={run} disabled={busy}>
            <RefreshCw className={cx("h-3.5 w-3.5", busy && "animate-spin")} /> Check again
          </Button>
        </span>
      }
    >
      <p className="text-[13px] leading-relaxed text-fg-faint">
        This browser fetched the creator&apos;s public key straight from QoreChain, rebuilt the bytes the creator signed from
        the receipt, and verified the ML-DSA-87 signature with QoreChain&apos;s own FIPS-204 library,{" "}
        <span className="font-mono text-fg-muted">@qorechain/pqc</span>. Nothing went through Qorva.
      </p>
      {err && <p className="mt-3 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">{err}</p>}
      {!v && !err && <p className="mt-3 text-[13px] text-fg-faint">Checking…</p>}
      {v && (
        <div className="mt-3">
          <Spec label="Creator key">
            {v.key.algorithm} · {v.key.bytes.toLocaleString("en-US")} bytes · possession {v.key.possessionProven ? "proven" : "not proven"}
          </Spec>
          <Spec label="Read from">
            <a href={v.key.url} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-fg-muted [overflow-wrap:anywhere] hover:text-fg">
              {v.key.url.replace(/^https:\/\//, "")}
            </a>
          </Spec>
          <Spec label="ML-DSA-87 signature">
            <span className={v.ok ? "text-ok" : "text-bad"}>{v.ok ? `valid over the ${v.version} anchor bytes` : "does not verify"}</span>
          </Spec>
          <Spec label="Tampered copy">
            <span className={v.tamperedRejected ? "text-ok" : "text-bad"}>
              {v.tamperedRejected ? "rejected (one digit of the root changed)" : "accepted (unexpected)"}
            </span>
          </Spec>
          <Spec label="Time in this browser">{v.ms} ms</Spec>
        </div>
      )}
    </Panel>
  );
}
