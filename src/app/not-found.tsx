import Link from "next/link";
import { SiteFooter, SiteHeader } from "../components/chrome";
import { Button } from "../components/ui";

export const metadata = { title: "Not found · Qorva" };

const EXITS = [
  { href: "/console", title: "Console", line: "Replay, debug and audit any rollup." },
  { href: "/network", title: "Network board", line: "Every rollup on QoreChain, re-executed." },
  { href: "/receipt", title: "Verify a receipt", line: "Check a settlement receipt against the chain." },
  { href: "/docs", title: "Docs", line: "How every tool works, and its limits." },
];

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-page px-6 pb-24 pt-20 md:pt-28">
        <div className="mx-auto max-w-3xl text-center">
          <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-fg-faint">Fig. 404 · route not in the inbox</div>
          <h1 className="mt-6 text-[clamp(2.6rem,6vw,4.8rem)] font-light leading-[1.02] tracking-[-0.04em]">
            Nothing settled here. <span className="text-fg-faint">There is no batch to replay at this address.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-[16px] leading-relaxed text-fg-muted">
            The page you asked for does not exist, or it moved. Every real route in Qorva is listed in the docs.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Button href="/">Back to Qorva</Button>
            <Button href="/docs" variant="secondary">
              Where everything lives
            </Button>
          </div>
        </div>

        <div className="hx-fig mx-auto mt-20 grid max-w-4xl gap-px bg-line sm:grid-cols-2">
          {EXITS.map((e) => (
            <Link key={e.href} href={e.href} className="group bg-paper/90 p-6 backdrop-blur-sm transition-colors hover:bg-surface">
              <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-fg-faint">{e.href}</div>
              <div className="mt-2 text-[17px] text-fg">{e.title}</div>
              <div className="mt-1 text-[13.5px] text-fg-muted">{e.line}</div>
            </Link>
          ))}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
