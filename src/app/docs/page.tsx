import Image from "next/image";
import { A, C, Callout, DocArticle, H2, OL, P, Places, UL } from "../../components/docs/prose";
import { DOC_ORDER } from "../../components/docs/nav";

export const metadata = { title: { absolute: "Welcome · Qorva Docs" } };

const READING: { href: string; why: string }[] = [
  { href: "/docs/how-it-works", why: "follows one real batch (setoff-1 #113) from inbox to receipt." },
  { href: "/docs/replay", why: "the core: re-execute a rollup and compare every state root." },
  { href: "/docs/debugger", why: "see exactly why an inbox entry was a no-op." },
  { href: "/docs/receipts", why: "the post-quantum part: an ML-DSA-87 anchor checked against the chain." },
  { href: "/docs/rollup-ci", why: "how a rollup team would put this in CI." },
  { href: "/docs/limits", why: "what is real, what is local, and what has not run yet." },
];

export default function DocsHome() {
  const title = (href: string) => DOC_ORDER.find((d) => d.href === href)?.title ?? href;
  return (
    <DocArticle
      href="/docs"
      lead={
        <>
          <strong>
            Qorva re-executes any QoreChain rollup from its L1 inbox and tells you, batch by batch, whether the state root
            the sequencer settled is the one the inbox actually produces.
          </strong>{" "}
          It is rollup developer tooling for the QoreChain testnet <C>qorechain-diana</C> (EVM chain id 9800), entered in
          the Build Before Q-Day hackathon in the Protocol Builders category.
        </>
      }
    >
      <P>
        An optimistic rollup is only as safe as the people who re-execute it. QoreChain accepts a sequencer&apos;s state
        root and opens a challenge window (3,600 s on testnet, read from the <C>x/rdk</C> params on 2026-11-30). If nobody
        re-executes the batch inside that window, a wrong root becomes final, together with every withdrawal it authorises.
        Qorva turns re-execution into one page, one command or one CI step, and checks the post-quantum parts (ML-DSA-87
        anchors and settlement receipts) against the chain at the same time.
      </P>
      <UL>
        <li>
          <strong>Replay</strong> - re-execute every settled batch of a qledger-v1 rollup and compare each state root.
        </li>
        <li>
          <strong>Receipts</strong> - build a post-quantum settlement receipt from chain state and verify it, with a
          tampered copy that must fail.
        </li>
        <li>
          <strong>Rollup CI</strong> - fail a build the moment a settled root stops reproducing.
        </li>
      </UL>

      <figure className="hx-fig relative mt-8 overflow-hidden bg-paper-2">
        <div className="relative aspect-[3/1] w-full">
          <Image
            src="/images/featured.webp"
            alt="Inbox routes on a drafting grid meet at a green anchored state root, beside a lattice cube and a settlement receipt"
            fill
            sizes="(max-width: 900px) 100vw, 780px"
            className="object-cover object-right"
          />
        </div>
        <figcaption className="border-t border-line px-4 py-2.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fg-faint">
          Fig. 00 · inbox entries route into a batch; its state root is anchored with ML-DSA-87 and proven by a receipt
        </figcaption>
      </figure>

      <H2 id="where">Where everything lives</H2>
      <P>Every route and deep link below exists in this app. The console views read their state from the query string.</P>
      <Places
        rows={[
          ["Landing page", <A key="a" href="/">/</A>],
          [
            "Console, Replay view",
            <>
              <A href="/console?view=replay">/console?view=replay</A>; add <C>&amp;rollup=veil-pay-1</C> to start a replay on
              load
            </>,
          ],
          [
            "Batch debugger",
            <A key="a" href="/console?view=debugger&rollup=wicketgate-pay&batch=13">
              /console?view=debugger&amp;rollup=wicketgate-pay&amp;batch=13
            </A>,
          ],
          [
            "Watchtower",
            <>
              <A href="/console?view=watchtower">/console?view=watchtower</A>; add <C>&amp;rollup=&lt;id&gt;</C> to audit that
              rollup&apos;s latest batch on load
            </>,
          ],
          [
            "PQC hygiene score",
            <>
              <A href="/console?view=hygiene">/console?view=hygiene</A>; add <C>&amp;rollup=&lt;id&gt;</C> to open one rollup
            </>,
          ],
          ["qorva-l2 testnet rollup", <A key="a" href="/console?view=testnet">/console?view=testnet</A>],
          ["Local sandbox sequencer", <A key="a" href="/console?view=sequencer">/console?view=sequencer</A>],
          ["Network health board", <A key="a" href="/network">/network</A>],
          ["Verify a pasted receipt", <A key="a" href="/receipt">/receipt</A>],
          ["Receipt for one batch", <A key="a" href="/receipt/setoff-1/113">/receipt/setoff-1/113</A>],
          [
            "README badges",
            <>
              <A href="/badge/setoff-1.svg">/badge/setoff-1.svg</A>, <C>/badge/&lt;id&gt;.svg?type=receipt</C>,{" "}
              <A href="/badge/setoff-1.json">/badge/setoff-1.json</A>
            </>,
          ],
          [
            "HTTP API",
            <>
              <C>/api/replay</C>, <C>/api/debug</C>, <C>/api/sentinel</C>, <C>/api/health-board</C>, <C>/api/pqc-hygiene</C>,{" "}
              <C>/api/receipt</C>, <C>/api/pulse</C>, <C>/api/testnet</C>, <C>/api/appchain/rpc</C>. See{" "}
              <A href="/docs/api">HTTP API</A>.
            </>,
          ],
          [
            "Chain liveness",
            <A key="a" href="/api/pulse">/api/pulse</A>,
          ],
          [
            "CLI and GitHub Action",
            <>
              <C>packages/qorva-cli</C> (<C>qorva replay | receipt | verify-receipt</C>) and{" "}
              <C>packages/qorva-cli/action/action.yml</C>. Not published to npm yet. See <A href="/docs/rollup-ci">Rollup CI</A>.
            </>,
          ],
          [
            "Repository",
            <>
              <C>github.com/mrnetwork0001/Qorva</C>, private for now: access on request
            </>,
          ],
          [
            "Hackathon project page",
            <A key="a" href="https://build.qorechain.io/p/qorva">build.qorechain.io/p/qorva</A>,
          ],
          [
            "Testnet endpoints Qorva reads",
            <>
              REST <C>https://api-testnet.qore.host</C>, CometBFT RPC <C>https://rpc-testnet.qore.host</C>, EVM JSON-RPC{" "}
              <C>https://evm-testnet.qore.host</C>
            </>,
          ],
          ["Explorer links", <C key="c">https://explore.qore.network/tx/&lt;hash&gt;?network=testnet</C>],
          [
            "Judge documents (repository root)",
            <>
              <C>README.md</C>, <C>LIMITS.md</C>, <C>THREAT_MODEL.md</C>, <C>EVIDENCE.md</C>, <C>AI_USAGE.md</C>,{" "}
              <C>docs/ROLLUP_CI.md</C>, and two upstream SDK bug drafts in <C>docs/upstream/</C>
            </>,
          ],
          [
            "Other routes in the tree",
            <>
              <C>/legacy</C> (an earlier UI, not reviewed for these docs) and <C>/heroes/1</C> to <C>/heroes/4</C> (landing
              hero concepts)
            </>,
          ],
        ]}
      />

      <H2 id="stack">The stack, in one paragraph</H2>
      <P>
        A Next.js 15 App Router app (15.5.29 installed) on React 19.3 and TypeScript 5.8.2, styled with Tailwind CSS 3.4.
        All chain logic goes through QoreChain&apos;s published SDKs: <C>@qorechain/rdk</C> 0.9.0 for the rollup client,
        the qledger-v1 executor (<C>executeQledger</C>), inbox hashing, settlement receipts and fraud proofs;{" "}
        <C>@qorechain/evm</C> 0.14.0 for the precompile ABIs; <C>@qorechain/qoreseal</C> 0.1.0 for ML-KEM-1024 sealing;{" "}
        <C>@qorechain/qoresign</C> 0.2.0 and <C>@qorechain/sdk</C> 0.14.0; and viem 2.58.7 for <C>eth_call</C>. The
        verification code lives in <C>src/lib/</C> and runs on the server; API routes in <C>src/app/api/</C> stream or
        return its results. Reads go to the public testnet endpoints above. Caches live in memory and in the git-ignored{" "}
        <C>.qorva/</C> folder (<C>health.json</C>, <C>pqc-hygiene.json</C>). Keys exist only for the qorva-l2 testnet
        sequencer, in a git-ignored <C>.env.local</C> (on 2026-11-30 <C>GET /api/testnet</C> reported{" "}
        <C>configured: false</C>). The CLI
        in <C>packages/qorva-cli</C> is bundled with esbuild from the same <C>src/lib/replay-engine.ts</C>, with{" "}
        <C>@qorechain/rdk</C> as its only runtime dependency. Tests run on Vitest 3.2 against the live testnet.
      </P>

      <H2 id="reading-order">Reading order</H2>
      <OL>
        {READING.map((r) => (
          <li key={r.href}>
            <A href={r.href}>{title(r.href)}</A>: {r.why}
          </li>
        ))}
      </OL>

      <Callout tone="warn" title="Before you start">
        <p>
          Testnet only, not audited, no value at risk. <strong>Qorva&apos;s own rollup, qorva-l2, is not funded yet, so it has
          no on-chain transactions</strong>: every replay, receipt and anchor shown in these docs belongs to other teams&apos;
          rollups on the testnet. Numbers that change over time are dated. The repository is private for now; access on
          request.
        </p>
      </Callout>
    </DocArticle>
  );
}
