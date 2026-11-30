import Image from "next/image";
import React from "react";
import { Reveal } from "../ui";

/**
 * "Built on": the real projects Qorva runs on. QoreChain's wordmark is QoreChain's own
 * file (qorechain.io/assets) and QoreX's icon ships in @qorechain/qorex-types. Both are served from
 * /public/brand, so the page loads nothing from third parties.
 */

const ON = [
  { name: "QoreChain", href: "https://www.qorechain.io", logo: "/brand/qorechain-logo-white.png", w: 148, h: 20, wordmark: true },
  { name: "QoreX", href: "https://www.qorechain.io", logo: "/brand/qorex.png", w: 20, h: 20, round: true },
] as const;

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
        </ul>
      </Reveal>
    </section>
  );
}
