import { A, C, Callout, DocArticle, H2, H3, P, Table, UL } from "../../../components/docs/prose";

export const metadata = { title: "Watchtower & fraud proofs" };

export default function WatchtowerDoc() {
  return (
    <DocArticle
      href="/docs/watchtower"
      lead={
        <>
          <strong>
            The watchtower lists every RDK rollup on the testnet, checks whether each latest batch has a matching
            post-quantum anchor, and audits any batch two ways: the native settlement receipt and ML-DSA-87 verification
            inside the EVM.
          </strong>{" "}
          A separate module rebuilds a batch&apos;s fraud proof from the chain alone. Qorva detects; it has not yet sent a
          challenge on chain.
        </>
      }
    >
      <H2 id="fleet">The fleet table</H2>
      <P>
        <A href="/console?view=watchtower">/console?view=watchtower</A> (and the landing page&apos;s fleet section) shows every
        rollup returned by <C>x/rdk</C> with its creator, VM, batch count, last batch, whether its challenge window is open,
        and a <strong>PQC anchor</strong> status. The data comes from <C>fetchLiveSentinelOverview</C> in{" "}
        <C>src/lib/qore-sentinel-engine.ts</C> through <C>GET /api/sentinel?action=overview</C>, cached for 15 s and shared
        by all visitors.
      </P>
      <Table
        head={["Anchor status", "How it is measured"]}
        mono={[0]}
        minWidth={520}
        rows={[
          ["verified", "The chain's latest anchor for the layer carries the same state root as the latest batch."],
          ["unanchored", "The latest anchor carries a different root, or the anchor lookup returned 404."],
          ["unknown", "The lookup failed for another reason (network, 5xx). Not counted either way."],
          ["no-batches", "The rollup has not settled a batch."],
        ]}
      />

      <H2 id="audit">The dual-lane audit</H2>
      <P>
        Click Audit on a row, or open <C>/console?view=watchtower&amp;rollup=&lt;id&gt;</C>. The view posts{" "}
        <C>{`{ action: "verify-batch", rollupId }`}</C> to <C>/api/sentinel</C>, which runs{" "}
        <C>verifyRollupBatchOnChain</C> on the rollup&apos;s latest batch (the API also accepts a <C>batchIndex</C>).
      </P>
      <H3>Lane A: native receipt</H3>
      <P>
        <C>buildSettlementReceipt</C> and <C>verifySettlementReceipt</C> from <C>@qorechain/rdk</C> re-read the rollup, the
        batch, the <C>x/multilayer</C> anchor and the creator&apos;s registered ML-DSA-87 key, and report six checks (listed on{" "}
        <A href="/docs/receipts">Settlement receipts</A>).
      </P>
      <H3>Lane B: EVM 9800</H3>
      <P>
        <C>contracts/QorvaAnchorVerifier.sol</C> runs inside the testnet EVM through a deployless runner: the runner&apos;s
        creation code carries the call, so a single <C>eth_call</C> deploys and executes it in simulation.{" "}
        <C>inspectRollupAnchorAndConsensus</C> reads the creator&apos;s key status from precompile <C>0x0A02</C>, verifies the
        anchor signature over the canonical v2 sign bytes with <C>0x0A01</C>, and reads PRISM consensus parameters from{" "}
        <C>0x0C01</C>.
      </P>
      <H3>Verdict</H3>
      <P>
        <C>verified</C> is true only when lane A&apos;s receipt is valid <strong>and</strong> <C>0x0A01</C> returns valid; the
        view also shows whether the two lanes agree. Only a missing anchor (an anchor lookup 404, or &quot;no anchor commits
        batch&quot;) produces the unanchored result. Any other failure is returned as an error, never as a finding about the
        rollup.
      </P>
      <P>
        For an unanchored batch the audit also computes the batch&apos;s v2 transition root, seals an alert with QoreSeal
        (ML-KEM-1024 + X25519, hybrid mode), and runs <C>submitWatchtowerAlert</C> in the same simulated <C>eth_call</C>.
      </P>
      <Callout tone="sim" title="What lane B does not do">
        <p>
          The app writes nothing on chain: its calls run in a simulation, and the &quot;attestation key&quot; it returns is computed
          there. (A copy of the contract is deployed at <C>0xe6d50ee848f2b11d56962365b9d2e95788b8f21f</C> with one real attestation, setoff-1 batch 113, made by
          <C>npm run qorva:deploy-verifier</C>.) The sealed alert is encrypted to an auditor key generated inside the same request and then
          discarded, so it demonstrates the primitive rather than delivering a message to anyone.
        </p>
      </Callout>

      <H2 id="fraud-proof">Independent fraud proofs</H2>
      <P>
        <C>src/lib/watchtower.ts</C> rebuilds everything a qledger-v1 fraud proof needs straight from the chain, without
        trusting anything an operator saved:
      </P>
      <UL>
        <li>
          <C>rebuildBatchContext(rest, rollupId, batchIndex)</C> re-executes every earlier batch and checks each against its
          stored root, then checks the rebuilt parent against the target&apos;s <C>prevStateRoot</C>, folds the inbox
          accumulator from sequence 0, and checks the batch&apos;s entries against its <C>dataHash</C>. It then calls{" "}
          <C>buildQledgerFraudProof</C>.
        </li>
        <li>
          <C>isFraud(rollupId, claim, proof)</C> decides a claim with <C>checkQledgerFraud</C>, the SDK function that mirrors
          how the chain judges a challenge.
        </li>
        <li>
          <C>fraudUpheldEvents</C> reads <C>rdk_fraud_upheld</C> events, and <C>fetchPostedPayload</C> reads a post back from
          its transaction and checks it against the chain&apos;s data hash.
        </li>
      </UL>
      <P>
        <C>tests/watchtower-drills.test.ts</C> runs this against a real finalized batch of <C>vigil-pay-1</C>. On 2026-11-30
        at 16:23 UTC all 5 tests passed: the honest claim is not fraud, the same claim with one state-root bit flipped is
        fraud, a forged withdrawals root is fraud, and a proof for a shifted inbox range is refused.
      </P>

      <Callout tone="warn" title="Detects, does not challenge (yet)">
        <p>
          <strong>Qorva has never sent <C>MsgChallengeBatch</C>.</strong> The code that would (the <C>cheat</C> and{" "}
          <C>challenge</C> drills of the testnet sequencer) needs the qorva-l2 operator and a second watchtower account to be
          funded first (<A href="/docs/testnet-rollup">qorva-l2 testnet rollup</A>). The fleet&apos;s anchor status looks only at
          each rollup&apos;s latest batch, and all lane B results are only as honest as <C>evm-testnet.qore.host</C>.
        </p>
      </Callout>
    </DocArticle>
  );
}
