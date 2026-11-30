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
  ["02", "How it works", "#how"],
  ["03", "Watchtower", "#fleet"],
  ["04", "Under the hood", "#stack"],
  ["05", "Build on Qorva", "#build"],
  ["06", "Honest by default", "#honest"],
];

export function SectionIndex() {
  return (
    <div className="mx-auto max-w-page px-6">
      <Reveal className="grid gap-8 border-t border-line py-10 md:grid-cols-12">
        <p className="body-l max-w-md md:col-span-5">
          Rollups on QoreChain already settle with post-quantum anchors. Qorva runs that discipline end to end, from
          the wallet key to the L1 receipt, and checks everyone else&apos;s anchors too.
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
    you: "Deposit QOR on QoreChain to a 32-byte Qorva account, controlled by an ML-DSA-44 key derived in your browser.",
    qorva: "Reads the deposit from the rollup inbox and credits the account in a 256-deep sparse Merkle tree.",
    leaves: "Inbox entry · account witness",
    status: { tone: "sim", label: "Local inbox", note: "Deposits are queued by the node; MsgDepositToRollup wiring is next." },
  },
  {
    n: "II",
    id: "chapter-2",
    mode: "Confidential orderflow",
    title: "Seal",
    you: "Submit a transfer, an OTC fill or an agent instruction. Sign it with your L2 key.",
    qorva: "Seals the intent to the sequencer with QoreSeal: ML-KEM-1024 + X25519 + AES-256-GCM. Only the sequencer can open it.",
    leaves: "qoreseal: envelope · ML-DSA-44 signature",
    status: { tone: "ok", label: "Real crypto", note: "FIPS 203 / 204 primitives from @qorechain/qoreseal and @qorechain/rdk." },
  },
  {
    n: "III",
    id: "chapter-3",
    mode: "qledger-v1 execution",
    title: "Sequence",
    you: "Nothing. Batches close on demand or on a schedule.",
    qorva: "Executes the batch with qledger-v1, computes the state root, the SHAKE-256 withdrawals root and the inbox range hash.",
    leaves: "Batch · state root · withdrawal proofs",
    status: { tone: "ok", label: "Real execution", note: "executeQledger, the same verifier the chain uses for fraud proofs." },
  },
  {
    n: "IV",
    id: "chapter-4",
    mode: "Post-quantum finality",
    title: "Anchor",
    you: "Verify it yourself: every anchor ships its canonical sign bytes.",
    qorva: "Signs the v2 anchor bytes with ML-DSA-87 (4,627-byte signature) and has QoreChain's EVM verify it through precompile 0x0A01.",
    leaves: "Anchor · 0x0A01 verdict · PRISM epoch",
    status: { tone: "sim", label: "Local sandbox", note: "Signature checked by 0x0A01 with eth_call; nothing is posted to x/rdk until qorva-l2 is funded." },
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
        index="02"
        label="How it works"
        lead="Four chapters."
        muted="One quantum-safe path from wallet to L1."
        aside="The four steps a transaction takes in Qorva's own sequencer. Each one says what you do, what Qorva does, what it leaves behind, and whether that step runs on-chain or only in the local sandbox today."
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
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* 03 · Watchtower                                                          */
/* ------------------------------------------------------------------------ */

export function FleetSection() {
  const { data, error, loading, reload } = useOverview();
  const s = fleetStats(data);
  return (
    <section id="fleet" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="03"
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
        index="04"
        label="Under the hood"
        lead="QoreChain's own primitives."
        muted="No wrapped crypto, no custom curves."
        aside="Qorva is built entirely on QoreChain's published SDKs: RDK for the rollup, QoreSeal for confidentiality, the EVM precompiles for on-chain verification."
      />
      <div className="mt-14 grid gap-10 lg:grid-cols-12">
        <Reveal className="hx-fig bg-paper/80 p-5 backdrop-blur-sm lg:col-span-7">
          <div className="mb-4 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Fig. 03 · Architecture</div>
          <Box title="Qorva console" sub="Next.js · React" items={["replay", "debugger", "watchtower", "receipts"]} />
          <Wire label="JSON-RPC 2.0 · /api/appchain/rpc" />
          <Box
            title="Qorva sequencer node"
            sub="qledger-v1 · based"
            items={["ML-DSA-44 accounts", "256-depth SMT", "QoreSeal intents", "withdrawal proofs"]}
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

const METHODS: [string, string][] = [
  ["qorva_getChainState", "State root, accounts, mempool, batches"],
  ["qorva_createAccount", "New ML-DSA-44 L2 account"],
  ["qorva_sendTransaction", "Signed transfer, optionally QoreSeal-sealed"],
  ["qorva_initiateWithdrawal", "L2 → L1 withdrawal with Merkle proof"],
  ["qorva_produceAnchoredBatch", "Execute, anchor, verify on 0x0A01"],
  ["qorva_getMerkleWitness", "256-depth account inclusion proof"],
  ["qorva_deployDapp", "Register an app account with liquidity"],
];

export function BuildSection() {
  const code = `curl -s localhost:3098/api/appchain/rpc \\
  -H 'content-type: application/json' \\
  -d '{
    "jsonrpc": "2.0", "id": 1,
    "method": "qorva_produceAnchoredBatch"
  }' | jq '.result.batch.pqcAnchor'

{
  "algorithm": "ML-DSA-87 (FIPS-204 Level 5)",
  "signatureBytes": 4627,
  "localVerified": true,
  "onChain0x0A01Verified": true,
  "onChainStatus": "verified",
  "prismEpoch": 1
}`;
  return (
    <section id="build" className="mx-auto max-w-page scroll-mt-20 px-6 pt-32">
      <SectionHeader
        index="05"
        label="Build on Qorva"
        lead="One JSON-RPC endpoint."
        muted="Post-quantum by construction."
        aside="A local qledger-v1 sandbox: post signed transfers and get back executed batches with ML-DSA-87 anchors you can check, without spending testnet QOR. It does not post to x/rdk."
      />
      <div className="mt-14 grid gap-6 lg:grid-cols-12">
        <Reveal className="hx-fig overflow-hidden bg-[#070707] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">Fig. 04 · JSON-RPC</span>
            <Pill tone="idle">sample output</Pill>
          </div>
          <pre className="overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.7] text-fg-muted">
            <code>{code}</code>
          </pre>
        </Reveal>
        <Reveal delay={90} className="lg:col-span-5">
          <ul className="border-t border-line">
            {METHODS.map(([m, d]) => (
              <li key={m} className="flex items-baseline justify-between gap-4 border-b border-line py-3">
                <span className="font-mono text-[12.5px] text-fg">{m}</span>
                <span className="text-right text-[13px] text-fg-faint">{d}</span>
              </li>
            ))}
          </ul>
          <Link href="/console?view=sequencer" className="u-link mt-5 inline-flex items-center gap-1.5 text-[13.5px] text-fg-muted">
            Try it in the console <ArrowUpRight className="h-3.5 w-3.5" />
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
        index="06"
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
