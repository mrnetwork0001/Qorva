"use client";

import Link from "next/link";
import React, { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { clsx } from "clsx";

export const cx = clsx;

/* ------------------------------------------------------------------------ */
/* Typography                                                               */
/* ------------------------------------------------------------------------ */

export function Kicker({
  index,
  children,
  className,
}: {
  index?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("kicker flex items-center gap-2", className)}>
      {index && <span className="text-fg-muted">{index}</span>}
      {index && <span className="text-fg-dim">·</span>}
      <span>{children}</span>
    </div>
  );
}

/** Headline where the second clause recedes: "Statement. <muted>Consequence.</muted>" */
export function Headline({
  lead,
  muted,
  as: Tag = "h2",
  size = "l",
  className,
}: {
  lead: React.ReactNode;
  muted?: React.ReactNode;
  as?: "h1" | "h2" | "h3";
  size?: "xl" | "l" | "m";
  className?: string;
}) {
  const sizeClass = size === "xl" ? "display-xl" : size === "l" ? "display-l" : "display-m";
  const leadWords = typeof lead === "string" ? lead.split(" ").length : 1;
  return (
    <Tag className={cx(sizeClass, "text-balance text-fg", className)}>
      {riseWords(lead, 0)} {muted && <span className="text-fg-faint">{riseWords(muted, leadWords)}</span>}
    </Tag>
  );
}

/**
 * Splits a string headline into words that each rise out of their own line mask when the
 * enclosing <Reveal> is shown (CSS in globals.css). Non-string nodes rise as one piece.
 */
function riseWords(node: React.ReactNode, offset: number): React.ReactNode {
  const words = typeof node === "string" ? node.split(" ") : [node];
  return words.map((w, i) => (
    <React.Fragment key={i}>
      {i > 0 && " "}
      <span className="rw">
        <span style={{ "--w": offset + i } as React.CSSProperties}>{w}</span>
      </span>
    </React.Fragment>
  ));
}

export function SectionHeader({
  index,
  label,
  lead,
  muted,
  aside,
}: {
  index: string;
  label: string;
  lead: React.ReactNode;
  muted?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <Reveal className="grid gap-8 border-t border-line pt-6 lg:grid-cols-12 lg:items-end">
      <div className="lg:col-span-7">
        <Kicker index={index} className="kicker-line">
          {label}
        </Kicker>
        <Headline lead={lead} muted={muted} className="mt-5" />
      </div>
      {aside && <div className="body-l max-w-xl text-pretty lg:col-span-5 lg:pb-1">{aside}</div>}
    </Reveal>
  );
}

/* ------------------------------------------------------------------------ */
/* Status                                                                   */
/* ------------------------------------------------------------------------ */

export type Tone = "ok" | "warn" | "bad" | "sim" | "idle" | "checking";

const toneClasses: Record<Tone, { dot: string; pill: string }> = {
  ok: { dot: "bg-ok", pill: "border-ok/30 bg-ok-soft text-ok" },
  warn: { dot: "bg-warn", pill: "border-warn/30 bg-warn-soft text-warn" },
  bad: { dot: "bg-bad", pill: "border-bad/30 bg-bad-soft text-bad" },
  sim: { dot: "bg-sim", pill: "border-sim/30 bg-sim-soft text-sim" },
  idle: { dot: "bg-fg-faint", pill: "border-line-strong bg-surface text-fg-muted" },
  checking: { dot: "bg-fg-faint live-dot", pill: "border-line-strong bg-surface text-fg-faint" },
};

export function Dot({ tone, live }: { tone: Tone; live?: boolean }) {
  return (
    <span
      className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", toneClasses[tone].dot, live && "live-dot")}
    />
  );
}

export function Pill({
  tone = "idle",
  live,
  children,
  className,
  title,
}: {
  tone?: Tone;
  live?: boolean;
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-[3px] font-mono text-[10.5px] uppercase tracking-[0.1em]",
        toneClasses[tone].pill,
        className
      )}
    >
      <Dot tone={tone} live={live} />
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* Actions                                                                  */
/* ------------------------------------------------------------------------ */

type ButtonProps = {
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  href?: string;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">;

export function Button({ variant = "primary", size = "md", href, className, children, ...rest }: ButtonProps) {
  const classes = cx(
    "group/btn inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors duration-200 ease-thread disabled:cursor-not-allowed disabled:opacity-50",
    size === "md" ? "h-11 px-5 text-[14px]" : "h-8 px-3 text-[13px]",
    variant === "primary" && "bg-fg text-paper hover:bg-[#e4e4e7]",
    variant === "secondary" && "border border-line-strong bg-transparent text-fg hover:border-line-bold hover:bg-surface",
    variant === "ghost" && "text-fg-muted hover:bg-surface hover:text-fg",
    className
  );
  if (href) {
    const external = href.startsWith("http");
    return (
      <Link href={href} className={classes} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
        {children}
      </Link>
    );
  }
  return (
    <button className={classes} {...rest}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/* Data display                                                             */
/* ------------------------------------------------------------------------ */

export function shortHex(value: string, head = 10, tail = 8) {
  if (!value) return "—";
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function Hex({
  value,
  head = 10,
  tail = 8,
  copy = true,
  className,
}: {
  value: string;
  head?: number;
  tail?: number;
  copy?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <span className={cx("hex inline-flex items-center gap-1.5", className)} title={value}>
      <span>{shortHex(value, head, tail)}</span>
      {copy && value && (
        <button
          type="button"
          aria-label="Copy"
          className="text-fg-faint transition-colors hover:text-fg"
          onClick={() => {
            navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
        </button>
      )}
    </span>
  );
}

/** Label/value row used in spec sheets. Missing values render as an em dash, never as an invented number. */
export function Spec({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0", className)}>
      <span className="min-w-0 font-mono text-[11px] uppercase tracking-[0.1em] text-fg-faint">{label}</span>
      <span className="num min-w-0 text-right text-[13px] text-fg [overflow-wrap:anywhere]">{children ?? "—"}</span>
    </div>
  );
}

export function Stat({
  value,
  label,
  note,
  className,
}: {
  value: React.ReactNode;
  label: string;
  note?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col gap-2", className)}>
      <div className="num text-[clamp(2.25rem,4vw,3.25rem)] font-light leading-none tracking-[-0.03em] text-fg">
        {value}
      </div>
      <div className="text-[14px] text-fg-muted">{label}</div>
      {note && <div className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{note}</div>}
    </div>
  );
}

export function Panel({
  children,
  className,
  title,
  kicker,
  actions,
  padded = true,
}: {
  children: React.ReactNode;
  className?: string;
  title?: React.ReactNode;
  kicker?: React.ReactNode;
  actions?: React.ReactNode;
  padded?: boolean;
}) {
  return (
    <section className={cx("rounded-xl border border-line bg-paper-2", className)}>
      {(title || kicker || actions) && (
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {kicker && <div className="kicker mb-1">{kicker}</div>}
            {title && <h3 className="truncate text-[14px] font-medium text-fg">{title}</h3>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(padded && "p-5")}>{children}</div>
    </section>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span className={cx("block animate-pulse rounded bg-surface-muted", className)} />;
}

/* ------------------------------------------------------------------------ */
/* Motion                                                                   */
/* ------------------------------------------------------------------------ */

export function Reveal({
  children,
  className,
  delay = 0,
  as: Tag = "div",
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "section" | "li" | "article";
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<"idle" | "armed" | "shown">("idle");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.92) {
      setState("shown");
      return;
    }
    setState("armed");
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setState("shown");
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return React.createElement(
    Tag,
    {
      ref,
      className,
      "data-reveal": state === "idle" ? undefined : state,
      style: { "--at": `${delay}ms` } as React.CSSProperties,
    },
    children
  );
}
