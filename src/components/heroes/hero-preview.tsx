"use client";

import Link from "next/link";
import { cx } from "../ui";
import { SiteFooter, SiteHeader } from "../chrome";
import { HERO_OPTIONS } from "./shared";
import { HeroField } from "./hero-1-field";
import { HeroStrata } from "./hero-2-strata";
import { HeroTape } from "./hero-3-tape";
import { HeroLattice } from "./hero-4-lattice";

const HEROES: Record<string, () => React.JSX.Element> = { "1": () => <HeroField withField={false} />, "2": HeroStrata, "3": HeroTape, "4": HeroLattice };

export function HeroPreview({ id }: { id: string }) {
  const Hero = HEROES[id] ?? HeroField;
  const opt = HERO_OPTIONS.find((o) => o.id === id) ?? HERO_OPTIONS[0];
  return (
    <>
      <SiteHeader />
      <Hero />
      <div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line-strong bg-paper/85 p-1 shadow-elev-3 backdrop-blur-md">
        <span className="px-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-fg-faint">Hero</span>
        {HERO_OPTIONS.map((o) => (
          <Link
            key={o.id}
            href={`/heroes/${o.id}`}
            className={cx("rounded-full px-3.5 py-1.5 text-[12.5px] transition-colors", o.id === opt.id ? "bg-fg text-paper" : "text-fg-muted hover:text-fg")}
          >
            {o.id} · {o.name}
          </Link>
        ))}
      </div>
      <SiteFooter />
    </>
  );
}
