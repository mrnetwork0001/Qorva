import { A, C, Callout, DocArticle, H2, P, Table } from "../../../components/docs/prose";

export const metadata = { title: "Real runs" };

export default function ResultsDoc() {
  return (
    <DocArticle
      href="/docs/results"
      lead={
        <>
          <strong>
            Every number quoted in these docs comes from one of the runs below, all against the live QoreChain testnet on
            2026-11-30.
          </strong>{" "}
          None is from Qorva&apos;s own rollup, which has not run yet; all are reads of other teams&apos; rollups. Times are
          UTC.
        </>
      }
    >
      <H2 id="runs">The runs</H2>
      <Table
        head={["Run", "Method", "Result", "When"]}
        minWidth={760}
        rows={[
          [
            "sealed-scouts-1, full replay",
            <>CLI, <C>qorva replay sealed-scouts-1</C>, no batch cap</>,
            <><strong>2,950/2,950</strong> state roots reproduce, 0 diverge, 0 inbox mismatches, 0 skipped, 550.9 s, exit 0</>,
            "~16:18",
          ],
          [
            "Every qledger-v1 rollup",
            <>CLI, <C>qorva replay</C> with all 17 ids (sealed-scouts-1 capped at 400 batches)</>,
            <>ALL PASS: <strong>890 of 890</strong> replayed batches reproduce, every range matches its <C>dataHash</C></>,
            "~16:05",
          ],
          [
            "Network health board sweep",
            <><C>/api/health-board</C>, background sweep</>,
            <>21 rollups, 2,011 replayed, 2,011 matched, <strong>0 diverged</strong>, 14 of 17 fully reproduced, 17 of 20 latest receipts valid</>,
            "16:20",
          ],
          [
            "setoff-1 #113 receipt",
            <><C>GET /api/receipt?rollup=setoff-1&amp;batch=113</C></>,
            <>valid, 6 of 6 checks; tampered copy rejected (5 checks fail); 2.1 s</>,
            "~16:22",
          ],
          [
            "setoff-1 #113, stepped",
            <><C>GET /api/debug?rollup=setoff-1&amp;batch=113</C></>,
            "2 withdrawals applied; parent, stepwise, whole-batch and chain roots agree; 25.4 s cold",
            "~16:22",
          ],
          [
            "wicketgate-pay #13, stepped",
            <><C>GET /api/debug?rollup=wicketgate-pay&amp;batch=13</C></>,
            "4 entries: 2 applied, 2 no-ops (nonce mismatch); roots agree; 1.75 s",
            "~16:22",
          ],
          [
            "Fraud proof on a real batch",
            <><C>npx vitest run tests/watchtower-drills.test.ts</C></>,
            "5/5 passed: vigil-pay-1's latest finalized batch rebuilt from chain; honest claim not fraud, flipped root fraud",
            "16:23",
          ],
          [
            "PQC hygiene, every rollup",
            <><C>/api/pqc-hygiene</C> (cache file)</>,
            "14 rollups grade A, 4 B, 1 C, 2 F",
            "16:03 to 16:06",
          ],
          [
            "qorva-l2 status",
            <><C>GET /api/testnet</C></>,
            <>configured false, rollup does not exist; x/rdk params: stake 10,000 QOR, bond 1,000 QOR, window 3,600 s</>,
            "~16:21",
          ],
        ]}
      />
      <P>
        Earlier runs recorded in the repository: the two upstream SDK reproductions (<C>docs/upstream/</C>,{" "}
        <C>wicketgate-pay</C> entry 43 and <C>veil-pay-1</C> batch 0), the CLI examples and failure-path runs in{" "}
        <C>packages/qorva-cli/README.md</C> and <C>docs/ROLLUP_CI.md</C> (a test-only fetch hook flipped one settled root:
        exit 1; one <C>dataHash</C>: exit 2), and <C>EVIDENCE.md</C>, generated at height 11,037,040, which lists every
        qorva-l2 requirement as pending.
      </P>

      <H2 id="see">Where to see each one in the app</H2>
      <Table
        head={["Run", "Open"]}
        minWidth={520}
        rows={[
          ["Replays", <><A href="/console?view=replay&rollup=veil-pay-1">/console?view=replay&amp;rollup=veil-pay-1</A> (the console runs up to 400 batches; larger rollups need the CLI)</>],
          ["Board", <A key="a" href="/network">/network</A>],
          ["Receipt", <A key="a" href="/receipt/setoff-1/113">/receipt/setoff-1/113</A>],
          ["Debugger", <><A href="/console?view=debugger&rollup=setoff-1&batch=113">setoff-1 #113</A> and <A href="/console?view=debugger&rollup=wicketgate-pay&batch=13">wicketgate-pay #13</A></>],
          ["Hygiene", <A key="a" href="/console?view=hygiene">/console?view=hygiene</A>],
          ["qorva-l2", <A key="a" href="/console?view=testnet">/console?view=testnet</A>],
        ]}
      />

      <Callout tone="note" title="Numbers that roll">
        <p>
          Rollups keep settling batches, so counts on the live pages will be higher than the ones above, and a heavy rollup
          can show partial on the board between its 30-minute replays. The board&apos;s current totals are on{" "}
          <A href="/docs/network">Network board &amp; badges</A>.
        </p>
      </Callout>
    </DocArticle>
  );
}
