import Image from "next/image";
import React from "react";
import { Reveal } from "../ui";

/**
 * "Built on / Built with": the real projects Qorva runs on. QoreChain's wordmark is QoreChain's own
 * file (qorechain.io/assets), QoreX's icon ships in @qorechain/qorex-types, the stack marks are
 * Simple Icons. All are served from /public/brand, so the page loads nothing from third parties.
 */

const ON = [
  { name: "QoreChain", href: "https://www.qorechain.io", logo: "/brand/qorechain-logo-white.png", w: 148, h: 20, wordmark: true },
  { name: "QoreX", href: "https://www.qorechain.io", logo: "/brand/qorex.png", w: 20, h: 20, round: true },
] as const;

const SDKS = ["@qorechain/rdk", "@qorechain/sdk", "@qorechain/evm", "@qorechain/qoreseal", "@qorechain/pqc"];

const WITH = [
  { name: "Next.js", href: "https://nextjs.org", logo: "/brand/nextdotjs.svg" },
  { name: "React", href: "https://react.dev", logo: "/brand/react.svg" },
  { name: "TypeScript", href: "https://www.typescriptlang.org", logo: "/brand/typescript.svg" },
  { name: "Tailwind CSS", href: "https://tailwindcss.com", logo: "/brand/tailwindcss.svg" },
  { name: "Vitest", href: "https://vitest.dev", logo: "/brand/vitest.svg" },
  { name: "GitHub Actions", href: "https://github.com/features/actions", logo: "/brand/githubactions.svg" },
];

export function BuiltOn() {
  return (
    <section aria-label="Built on" className="mx-auto max-w-page px-6">
      <Reveal className="grid gap-x-10 gap-y-6 border-y border-line py-8 md:grid-cols-[120px_1fr]">
        <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint md:pt-1">Built on</div>
        <ul className="flex flex-wrap items-center gap-x-9 gap-y-5">
          {ON.map((p) => (
            <li key={p.name}>
              <a
                href={p.href}
                target="_blank"
                rel="noreferrer"
                className="group inline-flex items-center gap-2.5 opacity-80 transition-opacity hover:opacity-100"
                aria-label={p.name}
              >
                <Image
                  src={p.logo}
                  alt={"wordmark" in p ? p.name : ""}
                  width={p.w}
                  height={p.h}
                  className={"round" in p ? "h-5 w-5 rounded-[5px]" : "h-5 w-auto"}
                />
                {!("wordmark" in p) && <span className="text-[14px] font-medium text-fg">{p.name}</span>}
              </a>
            </li>
          ))}
          <li className="flex flex-wrap items-center gap-2">
            {SDKS.map((s) => (
              <a
                key={s}
                href={`https://www.npmjs.com/package/${s}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-line-strong px-2.5 py-1 font-mono text-[11px] text-fg-muted transition-colors hover:border-line-bold hover:text-fg"
              >
                {s}
              </a>
            ))}
          </li>
          <li>
            <a
              href="https://csrc.nist.gov/pubs/fips/204/final"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 font-mono text-[11.5px] uppercase tracking-[0.1em] text-fg-muted transition-colors hover:text-fg"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-ok" />
              NIST FIPS 203 · 204
            </a>
          </li>
        </ul>

        <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint md:pt-0.5">Built with</div>
        <ul className="flex flex-wrap items-center gap-x-7 gap-y-4">
          {WITH.map((t) => (
            <li key={t.name}>
              <a
                href={t.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-[13px] text-fg-muted opacity-70 transition-opacity hover:opacity-100"
              >
                <Image src={t.logo} alt="" width={16} height={16} className="h-4 w-4" />
                {t.name}
              </a>
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  );
}
