"use client";

import React, { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button, Pill, cx } from "../ui";
import { Select, plural, type SelectOption } from "../select";
import type { AlertKind, AlertKindInfo } from "../../lib/alerts";
import { useRollupOptions } from "./use-alerts";

const input =
  "mt-1.5 h-10 w-full rounded-md border border-line-strong bg-paper px-3 font-mono text-[13px] text-fg outline-none placeholder:text-fg-faint focus:border-line-bold";

function CopyBox({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">{label}</div>
      <div className="mt-1.5 flex items-center gap-2 rounded-md border border-line-strong bg-paper px-3 py-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-fg">{value}</code>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className="shrink-0 text-fg-faint transition-colors hover:text-fg"
          onClick={() => {
            navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      {note && <p className="mt-1.5 text-[12px] text-fg-faint">{note}</p>}
    </div>
  );
}

interface Created {
  id: string;
  secret: string;
  url: string;
  rollup: string;
  kinds: AlertKind[];
}

const VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from "node:crypto";

// header = request.headers["x-qorva-signature"], rawBody = the exact bytes received
export function verifyQorva(secret, rawBody, header) {
  const p = Object.fromEntries(header.split(",").map((kv) => kv.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(p.t)) > 300) return false; // replay window
  const mac = createHmac("sha256", secret).update(\`\${p.t}.\${rawBody}\`).digest();
  const got = Buffer.from(p.v1 ?? "", "hex");
  return got.length === mac.length && timingSafeEqual(mac, got);
}`;

export function WebhookForm({ kinds }: { kinds: AlertKindInfo[] }) {
  const rollups = useRollupOptions();
  const [url, setUrl] = useState("");
  const [rollup, setRollup] = useState("all");
  const [picked, setPicked] = useState<Set<AlertKind>>(() => new Set(kinds.map((k) => k.kind)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const [unsubSecret, setUnsubSecret] = useState("");
  const [unsubMsg, setUnsubMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const options: SelectOption[] = useMemo(
    () => [
      { value: "all", label: "All rollups", hint: rollups ? plural(rollups.length, "rollup") : undefined },
      ...(rollups ?? []).map((r) => ({ value: r.id, label: r.id, hint: r.batches === null ? undefined : plural(r.batches, "batch", "batches") })),
    ],
    [rollups]
  );

  async function subscribe(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/alerts/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: url.trim(), rollup, kinds: [...picked] }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || `Subscribe failed (${res.status})`);
      setCreated(j as Created);
      setUrl("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function unsubscribe(e: React.FormEvent) {
    e.preventDefault();
    setUnsubMsg(null);
    try {
      const res = await fetch("/api/alerts/subscribe", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret: unsubSecret.trim() }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || `Unsubscribe failed (${res.status})`);
      setUnsubMsg({ ok: true, text: `Removed ${j.id}. No more deliveries.` });
      setUnsubSecret("");
    } catch (err) {
      setUnsubMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <div className="space-y-6">
      {created ? (
        <div className="space-y-4 rounded-lg border border-line-strong bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[14px] font-medium text-fg">Subscribed</div>
            <Pill tone="idle">{created.rollup === "all" ? "all rollups" : created.rollup}</Pill>
          </div>
          <p className="text-[13px] text-fg-muted">
            Copy the secret now. It is shown once, signs every delivery, and is what unsubscribes. Your endpoint gets a signed{" "}
            <code className="font-mono text-[12px] text-fg">qorva.ping</code> on the worker&apos;s next check.
          </p>
          <CopyBox label="Signing secret" value={created.secret} />
          <CopyBox label="Subscription id" value={created.id} note={created.url} />
          <Button variant="secondary" size="sm" onClick={() => setCreated(null)}>
            Add another
          </Button>
        </div>
      ) : (
        <form onSubmit={subscribe} className="space-y-4">
          <label className="block">
            <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Endpoint URL</span>
            <input
              className={input}
              type="url"
              inputMode="url"
              required
              placeholder="https://hooks.your-team.dev/qorva"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <div>
            <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Rollup</span>
            <div className="mt-1.5">
              <Select value={rollup} onChange={setRollup} options={options} aria-label="Rollup to watch" placeholder="Loading rollups…" />
            </div>
          </div>
          <fieldset>
            <legend className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Events</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {kinds.map((k) => {
                const on = picked.has(k.kind);
                return (
                  <button
                    key={k.kind}
                    type="button"
                    aria-pressed={on}
                    title={k.rule}
                    onClick={() => {
                      const next = new Set(picked);
                      if (on) next.delete(k.kind);
                      else next.add(k.kind);
                      setPicked(next);
                    }}
                    className={cx(
                      "rounded-full border px-3 py-1 text-[12px] transition-colors",
                      on ? "border-line-bold bg-surface-muted text-fg" : "border-line text-fg-faint hover:text-fg-muted"
                    )}
                  >
                    {k.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {error && <p className="rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-[13px] text-bad">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || !url.trim() || picked.size === 0}>
              {busy ? "Checking URL…" : "Subscribe webhook"}
            </Button>
            <span className="text-[12px] text-fg-faint">https only · public hosts only · no QOR needed</span>
          </div>
        </form>
      )}

      <details className="group rounded-lg border border-line">
        <summary className="cursor-pointer select-none px-4 py-3 text-[13px] text-fg-muted transition-colors hover:text-fg">
          Payload and signature
        </summary>
        <div className="space-y-3 border-t border-line px-4 py-4 text-[13px] text-fg-muted">
          <p>
            Each alert is a <code className="font-mono text-[12px] text-fg">POST</code> with a JSON body{" "}
            <code className="font-mono text-[12px] text-fg">{"{ type, version, deliveryId, subscriptionId, sentAt, event }"}</code>. The header{" "}
            <code className="font-mono text-[12px] text-fg">X-Qorva-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</code> is HMAC-SHA256 of{" "}
            <code className="font-mono text-[12px] text-fg">&lt;t&gt;.&lt;raw body&gt;</code> with your secret. Answer 2xx within 10 s; other
            answers are retried with backoff (30 s, 2 min, 8 min, 32 min, 1 h). Redirects are not followed. Deduplicate on{" "}
            <code className="font-mono text-[12px] text-fg">event.key</code>.
          </p>
          <pre className="overflow-x-auto rounded-md border border-line bg-paper p-3 font-mono text-[12px] leading-relaxed text-fg">{VERIFY_SNIPPET}</pre>
        </div>
      </details>

      <form onSubmit={unsubscribe} className="border-t border-line pt-5">
        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">Unsubscribe</span>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <input
            className={cx(input, "mt-0")}
            placeholder="qwhsec_…"
            value={unsubSecret}
            onChange={(e) => setUnsubSecret(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-label="Signing secret"
          />
          <Button type="submit" variant="secondary" disabled={!unsubSecret.trim()} className="shrink-0">
            Unsubscribe
          </Button>
        </div>
        {unsubMsg && <p className={cx("mt-2 text-[12.5px]", unsubMsg.ok ? "text-fg-muted" : "text-bad")}>{unsubMsg.text}</p>}
      </form>
    </div>
  );
}
