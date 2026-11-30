import { A, C, Callout, DocArticle, H2, P, Table, UL } from "../../../components/docs/prose";
import { CHECKS, gradeFor } from "../../../lib/pqc-hygiene";

export const metadata = { title: "PQC hygiene score" };

/** One-line "why" per check, condensed from the header comment of src/lib/pqc-hygiene.ts. */
const WHY: Record<(typeof CHECKS)[number]["id"], string> = {
  "mldsa87-key": "The creator has an ML-DSA-87 key (2,592-byte public key) in x/pqc. QoreChain requires it to sign every state anchor.",
  possession: "Precompile 0x0A02 reports possessionProven: the key was registered with MsgRegisterPQCKeyV2's proof of possession.",
  "hybrid-settlement": "The rollup's latest settlement transactions carry the hybrid (secp256k1 + ML-DSA-87) signature and the chain emitted pqc_hybrid_verify=verified.",
  "anchor-coverage": "Share of settled batches whose root has an x/multilayer anchor at the same height with the same root. Scored by ratio.",
  receipt: "Settlement receipts for sampled anchored batches re-verify against chain state; the latest is also checked by precompile 0x0A01.",
  "sign-bytes-v2": "Anchors are signed over the v2 canonical message, which binds the chain id (v1 is valid on every chain).",
  "mlkem-key": "The creator published an ML-KEM-1024 encapsulation key (1,568 bytes) in x/pqc's KEM registry.",
  "pq-settlement": "qledger-v1 with based sequencing and hash-based fraud proofs: anyone can re-execute, and only Grover applies.",
  replay: "Qorva Replay reproduces the settled state roots from the L1 inbox.",
};

export default function HygieneDoc() {
  const total = CHECKS.reduce((s, c) => s + c.weight, 0);
  const bands = [90, 80, 70, 60].map((min) => `${gradeFor(min)} from ${min}`).join(", ");
  return (
    <DocArticle
      href="/docs/pqc-hygiene"
      lead={
        <>
          <strong>
            The PQC hygiene score grades a rollup&apos;s post-quantum posture out of {total}, from nine checks that each
            point at the on-chain fact behind them.
          </strong>{" "}
          Every point is earned by a REST read, an <C>eth_call</C> or a re-verified settlement receipt, and every check
          shows the exact URL or calldata so anyone can run it again.
        </>
      }
    >
      <H2 id="use">Where to see it</H2>
      <P>
        <A href="/console?view=hygiene">/console?view=hygiene</A> shows a leaderboard of every rollup and, for the selected
        one, each check with its evidence. <C>/console?view=hygiene&amp;rollup=&lt;id&gt;</C> opens a rollup directly. The
        API is <C>GET /api/pqc-hygiene</C> (all rollups) or <C>?rollup=&lt;id&gt;</C>, with <C>fresh=1</C> to re-measure and{" "}
        <C>replay=0</C> to skip the replay check.
      </P>

      <H2 id="checks">The nine checks</H2>
      <P>Weights are imported from <C>CHECKS</C> in the code.</P>
      <Table
        head={["Check", "Group", "Weight", "What earns it"]}
        minWidth={720}
        rows={CHECKS.map((c) => [
          <span key="l">
            {c.label}
            <br />
            <C>{c.id}</C>
          </span>,
          c.group,
          String(c.weight),
          WHY[c.id],
        ])}
      />

      <H2 id="scoring">Scoring</H2>
      <UL>
        <li>
          <strong>pass</strong> earns the full weight; <strong>partial</strong> earns weight × the measured ratio (ratio
          checks only, such as anchor coverage); <strong>fail</strong> earns 0.
        </li>
        <li>
          <strong>unknown</strong> earns 0 but is never counted as a fail: the fact could not be read, the error is shown,
          and the points are reported separately as unmeasured.
        </li>
        <li>Grades: {bands}, F below 60.</li>
        <li>
          Evidence is one of three kinds: a REST URL (with the decoded value), an <C>eth_call</C> (the RPC, target, calldata
          and raw return data), or a receipt (the URLs the verifier re-read).
        </li>
      </UL>

      <H2 id="built">How it is built</H2>
      <P>
        <C>src/lib/pqc-hygiene.ts</C>. One rollup is scored with up to six reads in parallel, then possession, coverage and
        receipts. All rollups are scored three at a time. Results are cached for 10 minutes in memory and in{" "}
        <C>.qorva/pqc-hygiene.json</C>; older entries are served marked stale while they refresh in the background. The replay
        check reuses a network-board replay younger than 30 minutes, otherwise it replays the first 200 batches itself.
      </P>
      <P>
        <C>0x0A02</C>&apos;s fourth return word (<C>possessionProven</C>) is not in <C>@qorechain/evm</C> 0.14&apos;s ABI, so
        Qorva encodes and decodes that call with an extended ABI (covered by <C>tests/pqc-hygiene.test.ts</C> against a
        captured response). Layers whose full anchor list exceeds the node&apos;s 10 MiB gRPC limit (for example{" "}
        <C>sealed-scouts-1</C>) fall back to counting <C>state_anchored</C> events, labelled as such in the evidence.
      </P>

      <H2 id="snapshot">Snapshot, 2026-11-30</H2>
      <P>Measured between 16:03 and 16:06 UTC, from the cache file. Scores change as rollups settle new batches.</P>
      <Table
        head={["Grade", "Rollups"]}
        minWidth={520}
        rows={[
          ["A", "14 rollups between 94 and 100. 100: exit-kit-diana, ledgerpump, sealed-scouts-1, tree-rings, veilbooks-rail."],
          ["B", "cloister-dev-1, -2, -3 and -5, each 80 (custom-VM rollups)."],
          ["C", "rdk-v328-e2e-mwd5v89d, 77."],
          ["F", "quill-ledger-1, 55 (no anchor coverage, no valid receipt, no ML-KEM key; 5 points unmeasured). augury-oracle, 47 (48 points unmeasured: it has no batches)."],
        ]}
      />

      <Callout tone="note" title="What the score is not">
        <p>
          It measures what the chain shows about a rollup&apos;s keys, anchors and settlement design. It is not an audit of the
          rollup&apos;s code, and the weights are Qorva&apos;s judgement, explained in the source. A check that could not be read
          scores nothing rather than a guess, so a low score can mean &quot;unmeasured&quot;: read the unmeasured figure next to
          it.
        </p>
      </Callout>
    </DocArticle>
  );
}
