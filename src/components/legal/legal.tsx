import Link from "next/link";
import React from "react";
import { SiteFooter, SiteHeader } from "../chrome";
import { LEGAL, isPlaceholder } from "../../lib/legal";

export const LEGAL_PAGES = [
  { href: "/terms", title: "Terms of Use" },
  { href: "/privacy", title: "Privacy Policy" },
  { href: "/disclaimer", title: "Risk & Testnet Disclaimer" },
  { href: "/security", title: "Security & Disclosure" },
] as const;

/** A value from src/lib/legal.ts; an unfilled placeholder is marked so it can never pass as final. */
export function V({ k }: { k: keyof typeof LEGAL }) {
  const v = String(LEGAL[k]);
  if (!isPlaceholder(v)) return <>{v}</>;
  return (
    <mark title="To be completed by the operator in src/lib/legal.ts" className="rounded bg-warn-soft px-1 font-mono text-[0.9em] text-warn">
      {v}
    </mark>
  );
}

export function LegalPage({ href, title, summary, children }: { href: string; title: string; summary: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid max-w-page grid-cols-[minmax(0,1fr)] gap-8 px-6 pb-24 pt-10 min-[901px]:grid-cols-[220px_minmax(0,1fr)] min-[901px]:gap-12 min-[901px]:pt-14">
        <nav aria-label="Legal" className="min-w-0 min-[901px]:sticky min-[901px]:top-24 min-[901px]:self-start">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-fg-faint">Legal</div>
          {/* Phones: one scrollable row of pills. Desktop: a list with a left rule, like the docs sidebar. */}
          <ul className="-mx-6 mt-3 flex gap-2 overflow-x-auto px-6 pb-1 [scrollbar-width:none] min-[901px]:mx-0 min-[901px]:block min-[901px]:overflow-visible min-[901px]:border-l min-[901px]:border-line min-[901px]:px-0 min-[901px]:pb-0">
            {LEGAL_PAGES.map((p) => {
              const on = p.href === href;
              return (
                <li key={p.href}>
                  <Link
                    href={p.href}
                    aria-current={on ? "page" : undefined}
                    className={`block whitespace-nowrap rounded-full border px-3.5 py-2 text-[13.5px] min-[901px]:-ml-px min-[901px]:rounded-none min-[901px]:border-0 min-[901px]:border-l min-[901px]:px-4 min-[901px]:py-2 min-[901px]:text-[14px] ${
                      on
                        ? "border-fg bg-fg text-paper min-[901px]:bg-transparent min-[901px]:text-fg"
                        : "border-line-strong text-fg-muted hover:text-fg min-[901px]:border-transparent"
                    }`}
                  >
                    {p.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <article className="min-w-0 max-w-[760px] min-[901px]:rounded-2xl min-[901px]:border min-[901px]:border-line min-[901px]:bg-paper/80 min-[901px]:px-10 min-[901px]:py-10 min-[901px]:backdrop-blur-sm">
          <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-fg-faint">
            {LEGAL.status === "draft" ? <>Draft · version {LEGAL.version}</> : <>Version {LEGAL.version} · effective {LEGAL.effective}</>}
          </div>
          <h1 className="mt-4 text-[clamp(2rem,4vw,2.8rem)] font-light leading-[1.05] tracking-[-0.03em]">{title}</h1>
          {LEGAL.status === "draft" && (
            <div role="note" className="mt-6 rounded-xl border border-warn/30 bg-warn-soft px-5 py-4 text-[14px] leading-relaxed text-fg-muted">
              <span className="font-medium text-warn">Draft.</span> This page is still being written and will be updated soon.
              It is not final yet: details marked in amber are still to be completed.
            </div>
          )}
          <div className="mt-8 rounded-xl border border-line-strong bg-surface/70 p-5">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint">In plain words</div>
            <div className="mt-2 text-[15px] leading-[1.7] text-fg">{summary}</div>
          </div>
          <div className="legal-prose mt-10">{children}</div>
          <p className="mt-12 border-t border-line pt-6 text-[13px] leading-relaxed text-fg-faint">
            Questions about this document: <V k="contactEmail" />. These documents are provided in English; if a translation
            differs, the English text applies.
          </p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

export function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-10 scroll-mt-24 border-t border-line pt-8 text-[22px] font-medium tracking-[-0.01em] text-fg first:mt-0 first:border-0 first:pt-0">
      {children}
    </h2>
  );
}
export function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 text-[15.5px] leading-[1.75] text-fg-muted">{children}</p>;
}
export function UL({ children }: { children: React.ReactNode }) {
  return <ul className="mt-4 list-disc space-y-2 pl-5 text-[15.5px] leading-[1.7] text-fg-muted marker:text-fg-faint">{children}</ul>;
}
export function C({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[0.88em] text-fg [overflow-wrap:anywhere]">{children}</code>;
}
export function A({ href, children }: { href: string; children: React.ReactNode }) {
  const ext = href.startsWith("http");
  return (
    <a href={href} className="u-link text-fg" {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}
export function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <>
      {/* Phones: one card per row, each field labelled with its column */}
      <div className="mt-5 space-y-3 sm:hidden">
        {rows.map((r, i) => (
          <dl key={i} className="rounded-xl border border-line bg-paper-2/70 p-4">
            {r.map((c, j) => (
              <div key={j} className={j ? "mt-3" : ""}>
                <dt className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">{head[j]}</dt>
                <dd className={`mt-1 text-[14.5px] leading-relaxed [overflow-wrap:anywhere] ${j === 0 ? "text-fg" : "text-fg-muted"}`}>{c}</dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
    <div className="mt-5 hidden overflow-x-auto rounded-xl border border-line sm:block">
      <table className="w-full min-w-[560px] text-left text-[14px]">
        <thead>
          <tr className="border-b border-line">
            {head.map((h) => (
              <th key={h} className="px-4 py-3 font-mono text-[10.5px] font-normal uppercase tracking-[0.12em] text-fg-faint">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line align-top last:border-0">
              {r.map((c, j) => (
                <td key={j} className={`px-4 py-3 leading-relaxed ${j === 0 ? "text-fg" : "text-fg-muted"}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}
