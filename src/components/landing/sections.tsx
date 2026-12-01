"use client";

import Image from "next/image";
import Link from "next/link";
import React from "react";
import { ArrowUpRight } from "lucide-react";
import { Button, Kicker, Pill, Reveal, SectionHeader, Stat, type Tone } from "../ui";
import { FleetTable, fleetStats } from "../fleet-table";
import { fmt, useOverview } from "../use-network";

/* ------------------------------------------------------------------------ */
/* Index                                                                    */
/* ------------------------------------------------------------------------ */

const INDEX = [
  ["01", "The problem", "#problem"],
  ["02", "The toolkit", "#toolkit"],
  ["03", "qorva-l2, live", "#how"],
  ["04", "Watchtower", "#fleet"],
  ["05", "Under the hood", "#stack"],
  ["06", "Build on Qorva", "#build"],
  ["07", "Honest by default", "#honest"],
];

export function SectionIndex() {
  return (
    <div className="mx-auto max-w-page px-6">
      <Reveal className="grid gap-8 border-t border-line py-10 md:grid-cols-12">
        <p className="body-l max-w-md md:col-span-5">
          Qorva is the developer toolkit for QoreChain rollups. Re-execute any rollup, check every post-quantum anchor,
          claim what you are owed, and run your own rollup on the same rules: qorva-l2 is live on testnet.
        </p>
        <ol className="grid grid-cols-2 gap-x-8 gap-y-2.5 md:col-span-6 md:col-start-7 md:grid-cols-3">
          {INDEX.map(([n, l, href]) => (
            <li key={n}>
              <Link href={href} className="group flex items-baseline gap-2.5 text-[14px] text-fg-muted hover:text-fg">
                <span className="font-mono text-[11px] text-fg-faint group-hover:text-fg-muted">{n}</span>
                {l}
              </Link>
            </li>
          ))}
        </ol>
      </Reveal>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 01 · Problem                                                             */
/* ------------------------------------------------------------------------ */

export function ProblemSection() {
  const { data } = useOverview();
  const s = fleetStats(data);
  const cards = [
    {
      n: "i",
      title: "Harvest now, decrypt later",
      body: "Orderflow, agent prompts and invoices posted in the clear today can be stored and read once a large quantum computer exists. Confidentiality has to start before Q-Day, not on it.",
    },
    {
      n: "ii",
      title: "Forgeable history",
      body: "A state root anchored with ECDSA is only as permanent as ECDSA. Once Shor's algorithm runs at scale, an anchor can be re-signed and a rollup's past rewritten.",
    },
    {
      n: "iii",
      title: "Nobody is watching",
      body: "An anchor nobody checks protects nobody. Rollups ship unanchored batches and challenge windows close without anyone looking.",
    },
  ];
  return (
    <section id="problem" className="mx-auto max-w-page scroll-mt-20 px-6 pt-24">
      <SectionHeader
        index="01"
        label="The problem"
        lead="Classical signatures have an expiry date."
        muted="Nobody printed it on the label."
        aside="Every L2 that settles with ECDSA is betting that its history never needs to outlive elliptic curves. Qorva doesn't take that bet."
      />
      <div className="mt-14 grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-3">
        {cards.map((c, i) => (
          <Reveal key={c.n} delay={i * 90} className="bg-paper p-7">
            <span className="font-mono text-[12px] text-fg-faint">{c.n}</span>
            <h3 className="mt-6 text-[19px] font-normal tracking-[-0.01em] text-fg">{c.title}</h3>
            <p className="mt-3 text-[14.5px] leading-relaxed text-fg-muted">{c.body}</p>
          </Reveal>
        ))}
      </div>
      <div className="mt-16 grid gap-10 md:grid-cols-3">
        <Reveal>
          <Stat
            value="2035"
            label="NIST's proposed date to disallow RSA and elliptic-curve signatures."
            note={
              <a href="https://csrc.nist.gov/pubs/ir/8547/ipd" target="_blank" rel="noreferrer" className="hover:text-fg-muted">
                Source · NIST IR 8547 draft ↗
              </a>
            }
          />
        </Reveal>
        <Reveal delay={90}>
          <Stat
            value={s ? fmt(s.total) : "—"}
            label="RDK rollups registered on QoreChain testnet right now."
            note="Source · x/rdk, live"
          />
        </Reveal>
        <Reveal delay={180}>
          <Stat
            value={s ? fmt(s.unanchored) : "—"}
            label="of them have a latest batch with no PQC anchor."
            note="Source · Qorva watchtower, live"
          />
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 02 · How it works                                                        */
/* ------------------------------------------------------------------------ */

type Chapter = {
  n: string;
  id: string;
  mode: string;
  title: string;
  you: string;
  qorva: string;
  leaves: string;
  status: { tone: Tone; label: string; note: string };
};

/** Implementation status is declared here, in one place, so the page can never claim more than the code does. */
const CHAPTERS: Chapter[] = [
  {
    n: "I",
    id: "chapter-1",
    mode: "L1 → L2 bridge",
    title: "Bridge",
    you: "Deposit QOR on QoreChain to a 32-byte qorva-l2 account, controlled by an ML-DSA-44 key.",
    qorva: "The deposit lands in the rollup's L1 inbox (MsgDepositToRollup) and is credited when the next batch executes.",
    leaves: "Inbox entry · L2 balance",
    status: { tone: "ok", label: "On testnet", note: "qorva-l2 deposits at block 11,040,324 and 11,040,326." },
  },
  {
    n: "II",
    id: "chapter-2",
    mode: "Confidential orderflow",
    title: "Seal",
    you: "Send an L2 transfer signed with your ML-DSA-44 key, or a message sealed to someone's ML-KEM-1024 key.",
    qorva: "Posts the signed transfer to the inbox. Inbox messages are sealed in your browser and posted as envelopes only the recipient can open.",
    leaves: "ML-DSA-44 signature · ML-KEM-1024 envelope",
    status: { tone: "ok", label: "On testnet", note: "ML-DSA-44 transfer posted at block 11,040,329. Browser sealing is byte-identical to the SDK." },
  },
  {
    n: "III",
    id: "chapter-3",
    mode: "qledger-v1 execution",
    title: "Sequence",
    you: "Nothing. Batches are planned from the L1 inbox.",
    qorva: "Plans the batch with planQledgerBatch, re-executes it with qledger-v1, and refuses to submit unless its own earlier roots replay.",
    leaves: "Batch · state root · withdrawals root",
    status: { tone: "ok", label: "On testnet", note: "Batch 0: 5 inbox entries, replayed 1 of 1 with the inbox range verified." },
  },
  {
    n: "IV",
    id: "chapter-4",
    mode: "Post-quantum finality",
    title: "Anchor",
    you: "Verify it yourself: rebuild the settlement receipt from chain state, no Qorva needed.",
    qorva: "Submits the batch with its ML-DSA-87 anchor required; the chain anchors the state root in x/multilayer. After the 1-hour window, withdrawals are claimed with Merkle proofs.",
    leaves: "Anchor · settlement receipt · withdrawal proofs",
    status: { tone: "ok", label: "Verified on-chain", note: "Batch 0 anchored at block 11,040,338; its settlement receipt verifies on all 6 checks." },
  },
];

/** FIG. 01: the lattice. The post-quantum answer to the problem above, between "why" and "how". */
export function LatticeInterlude() {
  return (
    <section className="mx-auto max-w-page px-6 pt-24">
      <Reveal className="hx-fig relative overflow-hidden bg-paper-2">
        <div className="relative aspect-[3/1] min-h-[300px] w-full">
          <Image
            src="/images/lattice-cube.webp"
            alt="A cube of lattice points with one signed path through it, ending in a green anchor point"
            fill
            sizes="(max-width: 900px) 100vw, 1340px"
            className="q-drift object-cover object-bottom"
          />
          <div className="absolute inset-x-0 top-0 flex flex-col items-center px-6 pt-10 text-center md:pt-14">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-fg-faint">Fig. 01 · The lattice</div>
            <p className="mt-4 max-w-2xl text-balance text-[clamp(1.1rem,2vw,1.6rem)] font-light leading-snug tracking-[-0.01em] text-fg">
              ML-DSA and ML-KEM rest on lattice problems believed to stay hard even for a quantum computer.{" "}
              <span className="text-fg-faint">Every anchor Qorva checks is signed this way.</span>
            </p>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

export function HowSection() {
  return (
    <section id="how" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="03"
        label="qorva-l2, live"
        lead="Four chapters."
        muted="Each one a real testnet transaction."
        aside="qorva-l2 is Qorva's own qledger-v1 rollup on QoreChain testnet. These are the four steps every transaction takes, what each leaves behind, and the block it happened in."
      />
      <div className="mt-14 border-t border-line">
        {CHAPTERS.map((c, i) => (
          <Reveal key={c.n} delay={i * 60} className="grid gap-6 border-b border-line py-9 lg:grid-cols-12" as="article">
            <div id={c.id} className="scroll-mt-24 lg:col-span-3">
              <div className="kicker">Chapter {c.n} · {c.mode}</div>
              <h3 className="mt-3 text-[30px] font-light tracking-[-0.025em] text-fg">{c.title}</h3>
              <div className="mt-4">
                <Pill tone={c.status.tone} title={c.status.note}>
                  {c.status.label}
                </Pill>
              </div>
            </div>
            <div className="grid gap-6 sm:grid-cols-2 lg:col-span-6">
              <div>
                <div className="kicker">You</div>
                <p className="mt-2.5 text-[14.5px] leading-relaxed text-fg-muted">{c.you}</p>
              </div>
              <div>
                <div className="kicker">Qorva</div>
                <p className="mt-2.5 text-[14.5px] leading-relaxed text-fg">{c.qorva}</p>
              </div>
            </div>
            <div className="lg:col-span-3">
              <div className="kicker">Leaves behind</div>
              <p className="mt-2.5 font-mono text-[12.5px] leading-relaxed text-fg-muted">{c.leaves}</p>
              <p className="mt-4 text-[12px] leading-relaxed text-fg-faint">{c.status.note}</p>
            </div>
          </Reveal>
        ))}
      </div>
      <Reveal className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 text-[13.5px]">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Check it yourself</span>
        <Link href="/receipt/qorva-l2/0" className="u-link text-fg-muted">
          Settlement receipt, batch 0
        </Link>
        <Link href="/console?view=replay&rollup=qorva-l2" className="u-link text-fg-muted">
          Replay qorva-l2
        </Link>
        <a
          href="https://explore.qore.network/tx/5FFEAC8521852639637212EFEF3CA704879C7A5522120C9F19E146FCA80CEEAD?network=testnet"
          target="_blank"
          rel="noreferrer"
          className="u-link text-fg-muted"
        >
          Batch transaction on the explorer
        </a>
      </Reveal>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 02 · Toolkit                                                             */
/* ------------------------------------------------------------------------ */

type Tool = { name: string; line: string; href: string };
type ToolGroup = { name: string; job: string; wallet: boolean; note?: string; tools: Tool[] };

// Grouped the way the console's sidebar is, so the landing page and the app read the same.
const TOOL_GROUPS: ToolGroup[] = [
  {
    name: "Verify",
    job: "Check that a rollup did what it claims.",
    wallet: false,
    tools: [
      { name: "Replay", line: "Re-execute any qledger-v1 rollup from its L1 inbox and compare every state root.", href: "/console?view=replay" },
      { name: "Debugger", line: "Step through a settled batch one entry at a time, with diffs and no-op reasons.", href: "/console?view=debugger" },
      { name: "What-if", line: "Fork a rollup, add hypothetical entries, and see the exact root before anyone posts.", href: "/console?view=whatif" },
      { name: "Settlement receipts", line: "Rebuild a post-quantum receipt from chain state; a tampered copy must fail.", href: "/receipt" },
    ],
  },
  {
    name: "Watch",
    job: "Keep every rollup on QoreChain honest, all the time.",
    wallet: false,
    tools: [
      { name: "Watchtower", line: "Two lanes, one verdict: the native receipt and the EVM precompile must agree.", href: "/console?view=watchtower" },
      { name: "Network board", line: "Every rollup re-executed continuously, with README badges.", href: "/network" },
      { name: "Reliability", line: "Cadence, anchoring, finality and liveness, measured from the chain.", href: "/console?view=reliability" },
      { name: "PQC hygiene", line: "Nine evidence-backed post-quantum checks per rollup, each re-runnable.", href: "/console?view=hygiene" },
      { name: "Alerts", line: "Divergence, missing anchors and upheld fraud proofs, to Telegram or a signed webhook.", href: "/alerts" },
      { name: "Bounties", line: "Every upheld fraud challenge and who earned the bond, plus a hunter that only challenges proven fraud.", href: "/bounties" },
    ],
  },
  {
    name: "Build",
    job: "Test your rollup before and after you ship it.",
    wallet: false,
    note: "No wallet needed: nothing here signs or posts for you",
    tools: [
      { name: "Rollup CI", line: "A CLI and GitHub Action that fail your build the moment a root diverges.", href: "/docs/rollup-ci" },
      { name: "Sequencer sandbox", line: "A local qledger-v1 sequencer: deposit, transfer, batch and replay, with nothing posted.", href: "/console?view=sequencer" },
      { name: "qorva-l2", line: "A working example: our own rollup on testnet, with every transaction and receipt to inspect.", href: "/console?view=testnet" },
    ],
  },
  {
    name: "Your account",
    job: "Act on your own funds and messages.",
    wallet: true,
    tools: [
      { name: "Exits", line: "Withdrawals owed to you on any rollup, claimed with a Merkle proof in one signature.", href: "/console?view=exits" },
      { name: "Inbox", line: "Messages sealed with ML-KEM-1024 in your browser; only the recipient can open them.", href: "/console?view=inbox" },
      { name: "My account", line: "Your address's ML-DSA-87 and ML-KEM-1024 status, read live from the chain.", href: "/console?view=account" },
    ],
  },
];

const cxs = (...c: (string | false)[]) => c.filter(Boolean).join(" ");

export function ToolkitSection() {
  return (
    <section id="toolkit" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="02"
        label="The toolkit"
        lead="One console, four jobs."
        muted="Only your own account needs a wallet."
        aside="Verify, Watch and Build only read the chain, so they open for anyone: no sign-up, no wallet. The tools under Your account move your funds or post your messages, so they ask you to sign in QoreX, QoreChain's post-quantum wallet. Qorva never sees your key."
      />
      <div className="mt-14 border-t border-line">
        {TOOL_GROUPS.map((g, gi) => (
          <Reveal key={g.name} className="grid gap-6 border-b border-line py-9 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)] md:gap-12">
            <div>
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-[11px] text-fg-faint">0{gi + 1}</span>
                <h3 className="text-[22px] font-light tracking-[-0.01em] text-fg">{g.name}</h3>
              </div>
              <p className="mt-2 text-[14px] leading-relaxed text-fg-muted">{g.job}</p>
              {g.wallet ? (
                <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-line-strong px-3 py-1.5 text-[12px] text-fg">
                  <Image src="/brand/qorex.png" alt="" width={14} height={14} className="h-3.5 w-3.5 rounded-[3px]" />
                  Sign with your QoreX wallet
                </p>
              ) : (
                <p className="mt-4 inline-flex items-center gap-2 text-[12px] text-fg-faint">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                  {g.note ?? "Open to anyone, no wallet needed"}
                </p>
              )}
            </div>
            <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
              {g.tools.map((t, ti) => (
                <li key={t.name} className={cxs("bg-paper", g.tools.length % 2 === 1 && ti === g.tools.length - 1 && "sm:col-span-2")}>
                  <Link href={t.href} className="group flex h-full flex-col p-5 transition-colors hover:bg-surface">
                    <span className="text-[15.5px] text-fg underline-offset-4 group-hover:underline">{t.name}</span>
                    <span className="mt-1.5 text-[13.5px] leading-relaxed text-fg-muted">{t.line}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 04 · Watchtower                                                          */
/* ------------------------------------------------------------------------ */

export function FleetSection() {
  const { data, error, loading, reload } = useOverview();
  const s = fleetStats(data);
  return (
    <section id="fleet" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="04"
        label="Watchtower"
        lead={s ? `${s.total} rollups on QoreChain.` : "Every rollup on QoreChain."}
        muted="Qorva checks all of them."
        aside="Qorva's watchtower reads every RDK rollup from x/rdk and checks that each latest batch's state root is anchored in x/multilayer. Audit any rollup to re-verify a batch two ways: the native settlement receipt, and ML-DSA-87 inside the EVM via 0x0A01."
      />
      <div className="mt-12 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-5">
        {[
          ["Rollups", s?.total],
          ["Active", s?.active],
          ["Anchored", s?.verified],
          ["Unanchored", s?.unanchored],
          ["Batches settled", s?.batches],
        ].map(([l, v]) => (
          <div key={l as string} className="bg-paper px-5 py-5">
            <div className="kicker">{l}</div>
            <div className={`num mt-2 text-[28px] font-light tracking-[-0.02em] ${l === "Unanchored" && Number(v) > 0 ? "text-bad" : "text-fg"}`}>
              {v === undefined ? "—" : fmt(v as number)}
            </div>
          </div>
        ))}
      </div>
      <Reveal className="hx-fig mt-6 bg-paper/80 p-4 backdrop-blur-sm">
        <div className="mb-3 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">
          <span>Fig. 02 · The fleet · latest settled batches</span>
          <span>{data ? `read ${new Date(data.timestamp).toISOString().slice(11, 19)} UTC` : "reading…"}</span>
        </div>
        <FleetTable overview={data} loading={loading} error={error} onReload={reload} pageSize={5} />
      </Reveal>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <p className="text-[13px] text-fg-faint">
          Live from <span className="font-mono">api-testnet.qore.host</span>. Sorted by most recent batch. Cached for
          15 seconds.
        </p>
        <Button href="/console?view=watchtower" variant="secondary" size="sm">
          Open the watchtower
        </Button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 04 · Stack                                                               */
/* ------------------------------------------------------------------------ */

function Box({ title, sub, items, accent }: { title: string; sub: string; items?: string[]; accent?: boolean }) {
  return (
    <div className={`rounded-lg border ${accent ? "border-line-bold bg-surface" : "border-line bg-paper-2"} px-5 py-4`}>
      <div className="flex items-baseline justify-between gap-4">
        <div className="text-[15px] text-fg">{title}</div>
        <div className="font-mono text-[11px] text-fg-faint">{sub}</div>
      </div>
      {items && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {items.map((i) => (
            <span key={i} className="rounded border border-line px-2 py-0.5 font-mono text-[11px] text-fg-muted">
              {i}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Wire({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-2 pl-6">
      <div className="h-6 w-px bg-line-bold" />
      <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-faint">{label}</span>
    </div>
  );
}

export function StackSection() {
  return (
    <section id="stack" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="05"
        label="Under the hood"
        lead="QoreChain's own primitives."
        muted="No wrapped crypto, no custom curves."
        aside="Qorva is built entirely on QoreChain's published SDKs: RDK for the rollup, QoreSeal for confidentiality, the EVM precompiles for on-chain verification."
      />
      <div className="mt-14 grid gap-10 lg:grid-cols-12">
        <Reveal className="hx-fig bg-paper/80 p-5 backdrop-blur-sm lg:col-span-7">
          <div className="mb-4 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Fig. 03 · Architecture</div>
          <Box title="Qorva console + QoreX" sub="Next.js · React" items={["replay · debugger · what-if", "receipts · exits · inbox", "hygiene · reliability", "QoreX signs, ML-DSA-87"]} />
          <Wire label="HTTP API · /api/* · CLI · GitHub Action" />
          <Box
            title="qorva-l2 sequencer"
            sub="qledger-v1 · based · on testnet"
            items={["planQledgerBatch", "ML-DSA-87 anchor required", "Replay-gated batches", "withdrawal proofs"]}
            accent
          />
          <Wire label="x/rdk · x/multilayer · eth_call" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Box title="QoreChain native" sub="Cosmos SDK" items={["x/rdk", "x/multilayer", "x/pqc", "PRISM RL"]} />
            <Box title="QoreChain EVM" sub="chain 9800" items={["0x0A01 pqcVerify", "0x0A02 keyStatus", "0x0C01 PRISM", "0x0901 cross-VM"]} />
          </div>
        </Reveal>
        <div className="grid content-start gap-4 lg:col-span-5">
          {[
            {
              t: "Two lanes, one verdict",
              b: "An anchor counts as verified only when the native receipt check and the EVM precompile agree. If they disagree, that is an incident.",
            },
            {
              t: "Your wallet signs, not Qorva",
              b: "Exits and the inbox are built unsigned on the server and handed to QoreX, which adds the hybrid secp256k1 + ML-DSA-87 signature. Qorva never holds a key. Messages are sealed in your browser.",
            },
            {
              t: "Contract, not a mock",
              b: "QorvaAnchorVerifier.sol runs inside the live testnet EVM through a deployless runner, so every visitor can reproduce the verdict with one eth_call.",
            },
            {
              t: "Watchtower by default",
              b: "Fraud proofs are built and checked with the SDK's checkQledgerFraud, the same qledger rules the chain re-executes. Verified against real testnet batches; no on-chain challenge has been sent yet.",
            },
          ].map((c, i) => (
            <Reveal key={c.t} delay={i * 80} className="rounded-lg border border-line p-5">
              <h4 className="text-[15px] text-fg">{c.t}</h4>
              <p className="mt-2 text-[14px] leading-relaxed text-fg-muted">{c.b}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 05 · Build                                                               */
/* ------------------------------------------------------------------------ */

const ENDPOINTS: [string, string][] = [
  ["GET /api/replay?rollup=", "Stream a replay, one batch per line"],
  ["GET /api/receipt?rollup=&batch=", "Build and verify a settlement receipt"],
  ["GET /api/debug?rollup=&batch=", "Step-by-step batch execution"],
  ["POST /api/whatif", "Run a hypothetical scenario on a fork"],
  ["GET /api/health-board", "Every rollup, re-executed"],
  ["GET /api/pqc-hygiene · /api/reliability", "Scores with their evidence"],
  ["GET /api/exits?address=", "Withdrawals owed to an address"],
  ["GET /badge/<rollup>.svg", "Live README badge"],
];

export function BuildSection() {
  const code = `# .github/workflows/qorva-replay.yml
on: [push]
jobs:
  replay:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: <owner>/qorva/packages/qorva-cli/action@main
        with:
          rollup-id: my-rollup

# README
[![qorva replay](https://<qorva-host>/badge/my-rollup.svg)](https://<qorva-host>/network)`;
  return (
    <section id="build" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="06"
        label="Build on Qorva"
        lead="Put Qorva in your CI."
        muted="And its proof in your README."
        aside="The qorva CLI replays your rollup on every push and fails the build the moment a settled root stops reproducing. Every tool in the console is also an HTTP endpoint."
      />
      <div className="mt-14 grid gap-6 lg:grid-cols-12">
        <Reveal className="hx-fig overflow-hidden bg-[#070707] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Fig. 04 · Rollup CI</span>
            <Pill tone="idle">exit 1 on divergence</Pill>
          </div>
          <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.7] text-fg-muted">
            <code>{code}</code>
          </pre>
        </Reveal>
        <Reveal delay={90} className="lg:col-span-5">
          <ul className="border-t border-line">
            {ENDPOINTS.map(([m, d]) => (
              <li key={m} className="flex flex-col gap-0.5 border-b border-line py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <span className="font-mono text-[12px] text-fg">{m}</span>
                <span className="text-[13px] text-fg-faint sm:text-right">{d}</span>
              </li>
            ))}
          </ul>
          <Link href="/docs/api" className="u-link mt-5 inline-flex items-center gap-1.5 text-[13.5px] text-fg-muted">
            Full API reference <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 06 · Honest by default + CTA                                             */
/* ------------------------------------------------------------------------ */

export function HonestSection() {
  return (
    <section id="honest" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="07"
        label="Honest by default"
        lead="If it wasn't checked on-chain,"
        muted="the screen says so."
      />
      <div className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
        {[
          { tone: "ok" as Tone, l: "Verified", b: "Checked on QoreChain testnet in this session. The source is linked." },
          { tone: "sim" as Tone, l: "Local", b: "Real cryptography, executed by the Qorva node, not yet posted to L1." },
          { tone: "bad" as Tone, l: "Failed / unreachable", b: "The chain said no or didn't answer. Never quietly rounded up to a pass." },
          { tone: "idle" as Tone, l: "—", b: "Not measured. A dash instead of a plausible-looking number." },
        ].map((x) => (
          <div key={x.l} className="bg-paper p-6">
            <Pill tone={x.tone}>{x.l}</Pill>
            <p className="mt-4 text-[14px] leading-relaxed text-fg-muted">{x.b}</p>
          </div>
        ))}
      </div>

      <Reveal className="relative mt-32 overflow-hidden rounded-2xl border border-line bg-paper-2 px-8 py-16 text-center md:px-16 md:py-24">
        {/* The anchor field at rest: lattice, an anchored root, and a settlement receipt (decorative). */}
        <Image
          src="/images/cta-field.webp"
          alt=""
          aria-hidden
          fill
          sizes="(max-width: 900px) 100vw, 1340px"
          className="q-drift pointer-events-none object-cover object-center opacity-90"
        />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(42%_60%_at_50%_45%,rgb(10_10_10/0.92),rgb(10_10_10/0.55)_60%,transparent)]" />
        <div className="relative">
          <Kicker className="justify-center">The console</Kicker>
          <h2 className="display-l mx-auto mt-5 max-w-3xl text-balance">
            Take the watchtower seat. <span className="text-fg-faint">Replay a rollup in under a minute.</span>
          </h2>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Button href="/console">
            Launch console
          </Button>
          <Button href="/console?view=watchtower" variant="secondary">
            Audit a rollup
          </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
