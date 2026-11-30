"use client";

import { useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Loader2, Lock, ShieldCheck } from "lucide-react";
import { QorvaMark } from "@/components/chrome";
import { Accent } from "@/components/heroes/shared";
import { safeNext } from "@/lib/gate";

/** The private-preview sign-in, styled like the wallet picker. */
export function GateForm() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await fetch("/api/gate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && json.ok) {
        window.location.replace(next);
        return;
      }
      setError(res.status === 429 ? "Too many tries. Wait a minute, then try again." : json.error || "That password is not right.");
      setPassword("");
      input.current?.focus();
    } catch {
      setError("Could not reach Qorva. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center px-4 py-10">
      <div className="relative w-full max-w-[440px] overflow-hidden rounded-3xl border border-line-strong bg-paper shadow-elev-3">
        {/* faint drafting grid behind the top of the card, as on the wallet picker */}
        <div aria-hidden className="grid-paper pointer-events-none absolute inset-x-0 top-0 h-56 opacity-70 [mask-image:linear-gradient(to_bottom,#000,transparent)]" />

        <form onSubmit={submit} className="relative px-7 pb-7 pt-7">
          <div className="flex items-start justify-between">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-line-strong bg-surface/80">
              <QorvaMark className="h-6 w-6" />
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">
              <Lock className="h-3 w-3" />
              Private preview
            </span>
          </div>

          <h1 className="mt-6 text-[34px] font-light leading-[1.05] tracking-[-0.03em] text-fg">
            Enter <Accent className="text-ok">Qorva.</Accent>
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-fg-muted">
            Rollup devtools for QoreChain, open to the team until the Build Before Q-Day submission. Enter the preview
            password to continue.
          </p>

          <label htmlFor="gate-password" className="mt-7 block font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">
            Password
          </label>
          <div className="relative mt-2">
            <input
              id="gate-password"
              ref={input}
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-14 w-full rounded-full border border-line-strong bg-surface/60 pl-5 pr-14 text-[15.5px] text-fg outline-none transition-colors placeholder:text-fg-faint focus:border-line-bold focus:bg-surface"
              placeholder="••••••••••"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-fg-faint hover:bg-surface hover:text-fg"
            >
              {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
            </button>
          </div>

          {error && <p className="mt-3 rounded-xl border border-bad/30 bg-bad-soft px-4 py-2.5 text-center text-[13px] text-bad">{error}</p>}

          <button
            type="submit"
            disabled={!password || busy}
            className="mt-5 flex h-14 w-full items-center justify-center gap-3 rounded-full bg-fg text-[15.5px] font-medium text-paper transition-[background-color,transform,opacity] hover:bg-[#e4e4e7] active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                Checking…
              </>
            ) : (
              "Continue"
            )}
          </button>

          <div className="my-6 flex items-center gap-4 text-[13px] text-fg-faint">
            <span className="h-px flex-1 bg-line-strong" />
            no password?
            <span className="h-px flex-1 bg-line-strong" />
          </div>
          <p className="text-center text-[13px] leading-relaxed text-fg-muted">
            Qorva opens to everyone with the hackathon submission on 2 December. Ask the team for early access.
          </p>

          <p className="mt-6 flex items-center justify-center gap-2 text-center text-[12px] text-fg-faint">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Checked on the server · this browser stays signed in for 30 days</span>
          </p>
        </form>
      </div>
    </main>
  );
}
