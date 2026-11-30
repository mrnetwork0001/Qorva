/**
 * The one source of truth for the docs: sidebar, mobile drawer, pager and the
 * reading-order list all derive from DOC_GROUPS. Adding a page is one line here
 * plus its route under src/app/docs/<slug>/page.tsx.
 */

export type DocLink = { href: string; title: string; blurb: string };
export type DocGroup = { label: string; items: DocLink[] };

export const DOC_GROUPS: DocGroup[] = [
  {
    label: "Getting started",
    items: [
      { href: "/docs", title: "Welcome to Qorva", blurb: "what it is and where everything lives" },
      { href: "/docs/how-it-works", title: "How it works", blurb: "the core loop, and one real batch end to end" },
    ],
  },
  {
    label: "The tools",
    items: [
      { href: "/docs/replay", title: "Replay", blurb: "re-execute a rollup from its L1 inbox" },
      { href: "/docs/debugger", title: "Batch debugger", blurb: "one inbox entry at a time, with no-op reasons" },
      { href: "/docs/watchtower", title: "Watchtower & fraud proofs", blurb: "dual-lane anchor audit and an independent fraud proof" },
      { href: "/docs/network", title: "Network board & badges", blurb: "every rollup replayed, plus README badges" },
      { href: "/docs/pqc-hygiene", title: "PQC hygiene score", blurb: "nine evidence-backed post-quantum checks" },
      { href: "/docs/receipts", title: "Settlement receipts", blurb: "build, verify and tamper-test a receipt" },
      { href: "/docs/testnet-rollup", title: "qorva-l2 testnet rollup", blurb: "Qorva's own rollup, written and waiting for funding" },
    ],
  },
  {
    label: "Results",
    items: [{ href: "/docs/results", title: "Real runs", blurb: "every run quoted in these docs, with time and result" }],
  },
  {
    label: "Build",
    items: [
      { href: "/docs/rollup-ci", title: "Rollup CI", blurb: "CLI, exit codes and the GitHub Action" },
      { href: "/docs/api", title: "HTTP API", blurb: "every route, its parameters and its limits" },
      { href: "/docs/self-hosting", title: "Self-hosting", blurb: "commands, environment variables, repository map" },
    ],
  },
  {
    label: "Trust",
    items: [{ href: "/docs/limits", title: "Limits & FAQ", blurb: "what is real, local, cached or not yet run" }],
  },
];

export const DOC_ORDER: DocLink[] = DOC_GROUPS.flatMap((g) => g.items);

export function docByHref(href: string): DocLink {
  const d = DOC_ORDER.find((x) => x.href === href);
  if (!d) throw new Error(`No docs page registered for ${href} in src/components/docs/nav.ts`);
  return d;
}

export function docNeighbours(href: string): { prev?: DocLink; next?: DocLink } {
  const i = DOC_ORDER.findIndex((d) => d.href === href);
  return { prev: i > 0 ? DOC_ORDER[i - 1] : undefined, next: i >= 0 ? DOC_ORDER[i + 1] : undefined };
}
