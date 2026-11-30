import { A, C, Callout, DocArticle, H2, P, Pre, Table } from "../../../components/docs/prose";

export const metadata = { title: "Settlement receipts" };

export default function ReceiptsDoc() {
  return (
    <DocArticle
      href="/docs/receipts"
      lead={
        <>
          <strong>
            A settlement receipt is a small JSON document that says &quot;batch N of this rollup settled this state root, and
            the rollup creator signed it with ML-DSA-87&quot;, and Qorva verifies it by re-reading every field from the chain.
          </strong>{" "}
          Nothing in the receipt is trusted, and every verification also runs on a tampered copy that has to fail.
        </>
      }
    >
      <H2 id="use">How to use it</H2>
      <Table
        head={["Where", "What happens"]}
        minWidth={560}
        rows={[
          [
            <A key="a" href="/receipt/setoff-1/113">/receipt/&lt;rollup&gt;/&lt;batch&gt;</A>,
            "Builds the receipt from chain state, verifies it, verifies a tampered copy, and offers the JSON as a download.",
          ],
          [<A key="a" href="/receipt">/receipt</A>, <>Paste a receipt (bare, or wrapped as <C>{`{ "receipt": … }`}</C>) and verify it.</>],
          [<C key="c">GET /api/receipt?rollup=&amp;batch=</C>, "Build and verify. Returns receipt, verification, tampered and ms."],
          [<C key="c">POST /api/receipt</C>, "Verify a receipt someone handed you. The body is checked with receiptSchemaError first."],
          [<C key="c">qorva receipt &lt;id&gt; &lt;batch&gt;</C>, <>CLI: build, verify, tamper-test; <C>--out FILE</C> saves it, exit 1 if not valid.</>],
          [<C key="c">qorva verify-receipt &lt;file&gt;</C>, "CLI: verify a file; exit 1 if not valid, 3 if the file is not a receipt."],
        ]}
      />

      <H2 id="checks">The six checks</H2>
      <P>
        All come from <C>verifySettlementReceipt(receipt, {"{ client }"})</C> in <C>@qorechain/rdk</C> 0.9.0, in{" "}
        <C>chain</C> mode, which is the only mode that can return valid.
      </P>
      <Table
        head={["Check", "Passes when"]}
        mono={[0]}
        minWidth={560}
        rows={[
          ["rollupLayerBinding", "The chain says this rollup id owns the receipt's layer."],
          ["batchStateRoot", "The settled batch on x/rdk carries exactly this state root."],
          ["anchorOnChain", "An x/multilayer anchor matches every field: root, heights, validator set, signature, time."],
          ["creatorAuthority", "The ML-DSA-87 public key was read from the chain, never from the receipt."],
          ["pqcSignature", "The ML-DSA-87 signature verifies over the canonical v2 anchor bytes."],
          ["chainBinding", "The receipt names the chain that was queried, so it cannot be replayed on another network."],
        ]}
      />
      <P>
        The tampered copy changes the last hex digit of <C>stateRoot</C> (to 1 if it was 0, otherwise to 0). It is built in{" "}
        <C>src/app/api/receipt/route.ts</C> and verified in parallel with the original.
      </P>

      <H2 id="example">A real receipt: setoff-1 #113</H2>
      <P>Built and verified through <C>GET /api/receipt?rollup=setoff-1&amp;batch=113</C> on 2026-11-30 (2.1 s):</P>
      <Pre label="receipt (signature shortened)">{`{
  "version": 2,
  "chainId": "qorechain-diana",
  "rollupId": "setoff-1",
  "layerId": "setoff-1",
  "batchIndex": 113,
  "creator": "qor1svla8sel903wmht50367j4m6w8xxuy693ys9k5",
  "algorithm": "ML-DSA-87",
  "stateRoot": "0ce83fe0c92cfedae97cdb60847969ed1c556100019c7de56c4626b51461836b",
  "layerHeight": 113,
  "validatorSetHash": "",
  "mainChainHeight": 11034883,
  "anchoredAt": 1796051510,
  "pqcSignature": "3ff81880309f…24292e32",
  "batchStateRoot": "0ce83fe0c92cfedae97cdb60847969ed1c556100019c7de56c4626b51461836b",
  "transactionCount": 2,
  "compressedStateProof": ""
}`}</Pre>
      <Table
        head={["Check", "Receipt", "Tampered copy"]}
        mono={[0]}
        minWidth={480}
        rows={[
          ["rollupLayerBinding", "ok", "ok"],
          ["batchStateRoot", "ok", "fail"],
          ["anchorOnChain", "ok", "fail"],
          ["creatorAuthority", "ok", "fail"],
          ["pqcSignature", "ok", "fail"],
          ["chainBinding", "ok", "fail"],
          [<strong key="s">valid</strong>, <strong key="s">true</strong>, "false"],
        ]}
      />
      <P>
        <C>anchoredAt</C> is a Unix time: 2026-11-30 15:11:50 UTC. The signature is 4,627 bytes, the size of an ML-DSA-87
        signature.
      </P>

      <Callout tone="note" title="Caveats">
        <p>
          A receipt can only be built for an anchored batch; for an unanchored one the build fails with the chain&apos;s answer
          (that is what the board and badges show as &quot;unanchored&quot;). Verification trusts the REST provider&apos;s view of
          the batch, the anchor and the creator key; there is no light-client proof. Qorva has no receipt for a batch of its
          own yet, because qorva-l2 has not settled one.
        </p>
      </Callout>
    </DocArticle>
  );
}
