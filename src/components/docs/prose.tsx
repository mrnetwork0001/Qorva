/**
 * Server-component prose primitives for the docs, so every page is plain JSX with no
 * client JavaScript. Tokens come from tailwind.config.ts / globals.css: ink-on-paper
 * monochrome, colour only for state (ok = verified, warn, bad, sim = local).
 */
import Link from "next/link";
import React from "react";
import { clsx } from "clsx";
import { DOC_GROUPS, docByHref, docNeighbours } from "./nav";

/* ------------------------------------------------------------------------ */
/* Article + pager                                                          */
/* ------------------------------------------------------------------------ */

export function DocArticle({
  href,
  lead,
  children,
}: {
  href: string;
  /** First sentence in <strong> (primary ink), the rest renders in secondary ink. */
  lead: React.ReactNode;
  children: React.ReactNode;
}) {
  const doc = docByHref(href);
  const group = DOC_GROUPS.find((g) => g.items.some((i) => i.href === href));
  return (
    <article className="max-w-[780px]">
      {group && <div className="kicker">{group.label}</div>}
      <h1 className="mt-4 text-balance text-[clamp(2.25rem,4.4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.03em] text-fg">
        {doc.title}
      </h1>
      <p className="mt-6 text-pretty text-[18px] leading-[1.65] text-fg-muted [&_strong]:font-medium [&_strong]:text-fg">
        {lead}
      </p>
      <div className="mt-4 text-[16px] leading-[1.75] text-fg-muted">{children}</div>
      <Pager href={href} />
    </article>
  );
}

function Pager({ href }: { href: string }) {
  const { prev, next } = docNeighbours(href);
  return (
    <nav aria-label="Previous and next page" className="mt-20 grid gap-3 border-t border-line pt-8 sm:grid-cols-2">
      {prev ? (
        <Link
          href={prev.href}
          className="group rounded-lg border border-line bg-paper-2/60 px-5 py-4 transition-colors hover:border-line-bold hover:bg-surface/70"
        >
          <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-fg-faint">Previous</div>
          <div className="mt-1.5 text-[16px] text-fg">{prev.title}</div>
        </Link>
      ) : (
        <span className="hidden sm:block" />
      )}
      {next && (
        <Link
          href={next.href}
          className="group rounded-lg border border-line bg-paper-2/60 px-5 py-4 text-right transition-colors hover:border-line-bold hover:bg-surface/70"
        >
          <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-fg-faint">Next</div>
          <div className="mt-1.5 text-[16px] text-fg">{next.title}</div>
        </Link>
      )}
    </nav>
  );
}

/* ------------------------------------------------------------------------ */
/* Headings and text                                                        */
/* ------------------------------------------------------------------------ */

export function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-14 scroll-mt-24 border-t border-line pt-10 text-[26px] font-semibold leading-tight tracking-[-0.015em] text-fg">
      {children}
    </h2>
  );
}

export function H3({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="mt-9 scroll-mt-24 text-[18px] font-medium tracking-[-0.01em] text-fg">
      {children}
    </h3>
  );
}

export function P({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={clsx("mt-4 text-pretty [&_strong]:font-medium [&_strong]:text-fg", className)}>{children}</p>;
}

/** Link in the accent ink (white) with the app's drawn underline. External links open in a new tab. */
export function A({ href, children }: { href: string; children: React.ReactNode }) {
  const cls = "u-link text-fg";
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={cls}>
      {children}
    </Link>
  );
}

/** Inline code: routes, files, identifiers. Wraps anywhere so long ids never push the page sideways. */
export function C({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded border border-line bg-surface/80 px-[5px] py-px font-mono text-[0.84em] text-fg [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}

export function UL({ children }: { children: React.ReactNode }) {
  return (
    <ul className="mt-4 space-y-2.5 pl-5 marker:text-fg-faint [&>li]:list-disc [&>li]:pl-1 [&_strong]:font-medium [&_strong]:text-fg">
      {children}
    </ul>
  );
}

export function OL({ children }: { children: React.ReactNode }) {
  return (
    <ol className="mt-4 space-y-2.5 pl-5 marker:font-mono marker:text-[13px] marker:text-fg-faint [&>li]:list-decimal [&>li]:pl-1.5 [&_strong]:font-medium [&_strong]:text-fg">
      {children}
    </ol>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-line-strong bg-surface px-1.5 py-px font-mono text-[12px] text-fg-muted">{children}</kbd>
  );
}

/* ------------------------------------------------------------------------ */
/* Blocks                                                                   */
/* ------------------------------------------------------------------------ */

/** Tables scroll inside their wrapper; the page never scrolls sideways. */
export function Table({
  head,
  rows,
  minWidth = 560,
  mono = [],
}: {
  head: React.ReactNode[];
  rows: React.ReactNode[][];
  minWidth?: number;
  /** Column indexes rendered in mono. */
  mono?: number[];
}) {
  return (
    <div className="mt-6 overflow-x-auto rounded-lg border border-line bg-paper-2/70">
      <table className="w-full border-collapse text-left text-[14px] leading-[1.6]" style={{ minWidth }}>
        <thead>
          <tr className="border-b border-line">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-4 py-2.5 font-mono text-[10.5px] font-normal uppercase tracking-[0.12em] text-fg-faint">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-b-0">
              {r.map((cell, j) => (
                <td
                  key={j}
                  className={clsx(
                    "px-4 py-3 align-top text-fg-muted [&_strong]:font-medium [&_strong]:text-fg",
                    j === 0 && "text-fg",
                    mono.includes(j) && "font-mono text-[12.5px]"
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type CalloutTone = "note" | "ok" | "warn" | "bad" | "sim";
const CALLOUT: Record<CalloutTone, { box: string; label: string }> = {
  note: { box: "border-line-strong bg-surface/60", label: "text-fg-muted" },
  ok: { box: "border-ok/35 bg-ok-soft", label: "text-ok" },
  warn: { box: "border-warn/35 bg-warn-soft", label: "text-warn" },
  bad: { box: "border-bad/35 bg-bad-soft", label: "text-bad" },
  sim: { box: "border-sim/35 bg-sim-soft", label: "text-sim" },
};

export function Callout({ tone = "note", title, children }: { tone?: CalloutTone; title: string; children: React.ReactNode }) {
  const t = CALLOUT[tone];
  return (
    <aside className={clsx("mt-7 rounded-lg border-l-2 border-y border-r border-y-line border-r-line px-5 py-4", t.box)}>
      <div className={clsx("font-mono text-[10.5px] uppercase tracking-[0.16em]", t.label)}>{title}</div>
      <div className="mt-2 text-[15px] leading-[1.7] text-fg-muted [&_strong]:font-medium [&_strong]:text-fg [&>p:first-child]:mt-0">
        {children}
      </div>
    </aside>
  );
}

/** Code or terminal output. Scrolls horizontally inside itself. */
export function Pre({ label, children }: { label?: string; children: string }) {
  return (
    <figure className="hx-fig mt-6 bg-[#070707]/90">
      {label && (
        <figcaption className="border-b border-line px-4 py-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">
          {label}
        </figcaption>
      )}
      <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-[1.7] text-fg-muted">
        <code>{children}</code>
      </pre>
    </figure>
  );
}

/** Two-column "where everything lives" rows. */
export function Places({ rows }: { rows: [React.ReactNode, React.ReactNode][] }) {
  return (
    <div className="mt-6 border-t border-line">
      {rows.map(([k, v], i) => (
        <div key={i} className="grid gap-1 border-b border-line py-3.5 sm:grid-cols-[0.8fr_1.2fr] sm:gap-6 sm:px-3">
          <div className="text-fg">{k}</div>
          <div className="min-w-0 text-[15px] [overflow-wrap:anywhere]">{v}</div>
        </div>
      ))}
    </div>
  );
}

/** Numbered stage cards for a loop or pipeline. */
export function Stages({ stages }: { stages: { title: string; body: React.ReactNode }[] }) {
  return (
    <ol className="mt-6 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2">
      {stages.map((s, i) => (
        <li key={s.title} className="bg-paper-2/90 p-5">
          <div className="font-mono text-[11px] text-fg-faint">{String(i + 1).padStart(2, "0")}</div>
          <div className="mt-3 text-[16px] font-medium text-fg">{s.title}</div>
          <div className="mt-2 text-[14.5px] leading-[1.65] text-fg-muted">{s.body}</div>
        </li>
      ))}
    </ol>
  );
}

/** A dated label for numbers that roll (batch counts, scores). */
export function Dated({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[12px] uppercase tracking-[0.08em] text-fg-faint">{children}</span>;
}
