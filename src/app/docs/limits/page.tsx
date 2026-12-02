import { A, C, Callout, DocArticle, H2, H3, P, Table, UL } from "../../../components/docs/prose";
import { Pill } from "../../../components/ui";

export const metadata = { title: "Limits & FAQ" };

const real = <Pill tone="ok">Real</Pill>;
const cached = <Pill tone="ok">Real, cached</Pill>;
const local = <Pill tone="sim">Local</Pill>;
const notRun = <Pill tone="warn">Not yet run</Pill>;
const unreviewed = <Pill tone="idle">Not reviewed</Pill>;

export default function LimitsDoc() {
  return (
    <DocArticle
      href="/docs/limits"
      lead={
        <>
          <strong>
            Qorva&apos;s verdicts come from live testnet reads and real re-execution, but some parts are cached, some run only
            on your machine, and Qorva&apos;s own rollup has not run at all.
          </strong>{" "}
          This page labels each part, so the real parts can be taken at their word.
        </>
      }
    >
      <H2 id="real-or-preview">Real or preview</H2>
      <P>
        Green means read from the chain and checked; violet means real cryptography executed locally, not posted to L1;
        amber means written but never run on chain.
      </P>
      <Table
        head={["Part", "Status", "Details"]}
        minWidth={720}
        rows={[
          ["Replay (console, API, CLI)", real, "Reads the testnet inbox and re-executes with executeQledger. /api/replay caches finished runs for 120 s unless fresh=1."],
          ["Batch debugger", real, "Re-executes from the inbox; results cached 10 minutes per batch."],
          ["Settlement receipts", real, "Built and verified against live chain state, with a tampered copy every time."],
          ["Network board", cached, "Background sweep, served up to 5 minutes old; heavy rollups re-replayed every 30 minutes; at most 2,000 batches per rollup."],
          ["Badges", cached, "Checked live, cacheable 5 minutes (1 minute for unknown or checking)."],
          ["PQC hygiene score", cached, "Every point from a chain read; cached 10 minutes; unreadable checks score 0 and are reported as unmeasured."],
          ["Watchtower fleet anchor status", cached, "Latest anchor vs latest batch root, measured per rollup; cached 15 s."],
          ["Watchtower lane B (EVM)", real, "Real eth_call against evm-testnet.qore.host, a simulated execution: the app's calls write nothing. A deployed copy (0xe6d50ee848f2b11d56962365b9d2e95788b8f21f) holds one real on-chain attestation, setoff-1 batch 113 (npm run qorva:deploy-verifier)."],
          ["Unanchored-batch alert", local, "Sealed with QoreSeal to an auditor key generated in the same request and then discarded."],
          ["Fraud proofs", local, "Rebuilt from chain and checked with checkQledgerFraud locally (5/5 drill tests on 2026-11-30). No MsgChallengeBatch has ever been sent."],
          ["/api/sentinel qoreseal-incident, simulate-rdk", local, "Demonstrations computed in the request; nothing is sent."],
          ["Local sandbox sequencer", local, "In-memory ledger; L1 heights are a counter from 10,815,600; fixed-seed demo accounts; one live eth_call to 0x0A01 for the anchor signature, over an unregistered per-process key."],
          ["qorva-l2 testnet rollup", notRun, "Code complete in src/lib/testnet-sequencer.ts; operator not funded; no transactions; EVIDENCE.md is all pending."],
          ["Rollup CI", real, "Runs from this repository; not published to npm, and the action cannot be referenced by others while the repository is private."],
          ["/legacy", unreviewed, "An earlier UI kept in the tree. Its copy was not checked for these docs."],
        ]}
      />

      <H2 id="data">Keys and your data</H2>
      <UL>
        <li>Qorva has no accounts and no sign-in. Connecting the QoreX wallet is optional and shares only your public address; Qorva builds unsigned transactions and QoreX signs them, so Qorva never sees a key. Nothing you do in the app is stored about you.</li>
        <li>
          The only keys are the optional qorva-l2 operator and watchtower keys in <C>.env.local</C>, and the custodial L2 demo
          seeds in <C>.qorva/</C>, all on the machine that runs Qorva. The key scripts never print a mnemonic.
        </li>
        <li>
          Everything Qorva reads is public chain data, and anything posted to a qledger-v1 inbox is public forever.
        </li>
        <li>
          The site&apos;s <A href="/privacy">privacy policy</A>, <A href="/terms">terms</A>,{" "}
          <A href="/disclaimer">risk and testnet disclaimer</A> and <A href="/security">security and disclosure</A> pages have
          the formal versions.
        </li>
      </UL>

      <H2 id="limitations">Known limitations</H2>
      <UL>
        <li>
          <strong>Testnet only, not audited.</strong> No third party has reviewed Qorva, <C>QorvaAnchorVerifier.sol</C> or the
          integration with <C>@qorechain/rdk</C>.
        </li>
        <li>
          <strong>One trusted provider.</strong> Inbox content, batch views, anchors and keys come from{" "}
          <C>api-testnet.qore.host</C>. The <C>dataHash</C> check binds inbox to batch, but there is no light-client proof and
          no second provider.
        </li>
        <li>
          <strong>qledger-v1 only.</strong> Custom-VM rollups are listed and their receipts checked, but cannot be replayed.
        </li>
        <li>
          <strong>Replay needs the transaction index</strong> back to genesis, and starts at genesis every time.
        </li>
        <li>
          <strong>No authentication or rate limiting</strong> on any route; <C>POST /api/testnet</C> relies on a loopback bind.
        </li>
        <li>
          <strong>The qorva-l2 sequencer</strong> plans batches with the SDK&apos;s <C>planQledgerBatch</C>, which inherits the
          authz <C>MsgExec</C> reader bug, and its withdrawal claims depend on a list saved in <C>.qorva/</C> at batch time.
        </li>
      </UL>
      <P>
        The full analysis is in <C>THREAT_MODEL.md</C> and <C>LIMITS.md</C> at the repository root.
      </P>

      <H2 id="faq">FAQ</H2>
      <H3>Has Qorva put anything on chain?</H3>
      <P>
        No. Every receipt, anchor and replay in these docs is of another team&apos;s rollup. Qorva&apos;s own rollup needs about
        11,054 testnet QOR before its first transaction (<A href="/docs/testnet-rollup">qorva-l2 testnet rollup</A>).
      </P>
      <H3>Why does the board say partial for sealed-scouts-1 when the CLI passed?</H3>
      <P>
        The board replays at most 2,000 batches per rollup and re-replays heavy rollups only every 30 minutes, while{" "}
        <C>sealed-scouts-1</C> has about 2,950. The CLI has no cap: 2,950/2,950 in 550.9 s on 2026-11-30.
      </P>
      <H3>Does Qorva challenge a bad batch?</H3>
      <P>
        Not today. It detects one (Replay, CI exit 1, a red badge) and can build a fraud proof that the SDK&apos;s{" "}
        <C>checkQledgerFraud</C> upholds, but it has never sent <C>MsgChallengeBatch</C>.
      </P>
      <H3>What does RANGE BAD mean?</H3>
      <P>
        The inbox entries Qorva read for a batch do not hash to the <C>dataHash</C> the batch committed on L1, so the replay
        may not be running on the data the sequencer committed to. The batch is not counted as reproduced, and the CLI exits
        2.
      </P>
      <H3>Can I use the GitHub Action today?</H3>
      <P>
        From a copy of this repository, yes; Qorva&apos;s own workflow does. Other repositories cannot reference it until the
        repository is public, and <C>npx qorva</C> needs the package to be published first.
      </P>
      <H3>Is the source available?</H3>
      <P>
        The repository, <C>github.com/mrnetwork0001/Qorva</C>, is private for now. Access on request. It is licensed
        Apache-2.0.
      </P>

      <Callout tone="warn" title="In one line">
        <p>Real reads, real re-execution, real receipts; local proofs; no on-chain transactions of Qorva&apos;s own yet.</p>
      </Callout>
    </DocArticle>
  );
}
