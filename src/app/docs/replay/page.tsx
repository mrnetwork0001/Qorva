import { A, C, Callout, DocArticle, H2, P, Pre, Table, UL } from "../../../components/docs/prose";

export const metadata = { title: "Replay" };

export default function ReplayDoc() {
  return (
    <DocArticle
      href="/docs/replay"
      lead={
        <>
          <strong>
            Replay forks any qledger-v1 rollup on QoreChain testnet from its real L1 inbox, re-executes every settled batch,
            and tells you whether each state root reproduces.
          </strong>{" "}
          A batch that does not reproduce is one the chain would let anyone challenge while its window is open.
        </>
      }
    >
      <H2 id="use">How to use it</H2>
      <Table
        head={["Where", "How", "Batches per run"]}
        minWidth={640}
        rows={[
          [
            <A key="a" href="/console?view=replay">Console</A>,
            <>
              Pick a rollup (the list holds qledger-v1 rollups with at least one batch, largest first; <C>veil-pay-1</C> is
              preselected) and run. <C>/console?view=replay&amp;rollup=&lt;id&gt;</C> starts the run on load. Click a row to
              see both roots.
            </>,
            "400 (the console asks for max=400)",
          ],
          [
            <C key="c">GET /api/replay</C>,
            <>
              NDJSON stream, one event per line: <C>start</C>, one <C>batch</C> per batch, <C>skip</C>, <C>done</C> or{" "}
              <C>error</C>. Parameters <C>rollup</C>, <C>max</C>, <C>fresh=1</C> (<A href="/docs/api">HTTP API</A>).
            </>,
            "max, 1 to 400, default 200",
          ],
          [
            <C key="c">npm run qorva:replay -- &lt;id&gt;</C>,
            <>
              <C>scripts/replay-rollup.mts</C> prints one line per batch and exits 1 if any root diverges. Defaults to{" "}
              <C>veil-pay-1</C>.
            </>,
            "400 (the engine's default)",
          ],
          [
            <C key="c">qorva replay &lt;id...&gt;</C>,
            <>
              The packaged CLI with exit codes, JSON and GitHub annotations (<A href="/docs/rollup-ci">Rollup CI</A>).
            </>,
            "all, unless --max N",
          ],
        ]}
      />

      <H2 id="output">Reading the output</H2>
      <Table
        head={["Column", "Meaning"]}
        minWidth={520}
        rows={[
          [<C key="c">INBOX (a,b]</C>, "The inbox sequence range the batch consumed."],
          [<C key="c">DEP XFER WD REJ</C>, "Deposits, transfers, withdrawals, and entries the qledger-v1 rules turn into no-ops (bad encoding or bad ML-DSA-44 signature). Counted by classify() in replay-engine.ts."],
          [<C key="c">RANGE</C>, <>ok if the range hashes to the batch&apos;s on-chain <C>dataHash</C>, BAD if not, n/a if the batch carries no <C>dataHash</C>.</>],
          [<C key="c">RESULT</C>, <>MATCH if the replayed root equals the settled root and the range is not BAD; DIVERGE otherwise.</>],
        ]}
      />
      <P>Real output from the CLI, run on 2026-11-30 (from <C>packages/qorva-cli/README.md</C>, middle rows trimmed):</P>
      <Pre label="qorva replay veil-pay-1">{`Replaying veil-pay-1 on qorechain-diana  qledger-v1, based sequencing, 8 batches, creator qor1a5j8wjpxpqc6f7htyv92042nrt7gaegpezdhx4
  BATCH   INBOX            ENTRIES  DEP  XFER  WD  REJ  RANGE  RESULT   REPLAYED STATE ROOT
  #0      (0,3]                  3    1     1   0    1  ok     MATCH    0x03a597edc1…8c32742e
  #3      (5,11]                 6    0     1   0    5  ok     MATCH    0x658b7a896f…7b7cd8bb
  #7      (19,21]                2    0     1   0    1  ok     MATCH    0xf249de7967…b0a33e08
PASS  veil-pay-1: 8/8 state roots reproduce, 0 diverge, 0 inbox mismatches, 0 skipped  (0.8 s)`}</Pre>

      <H2 id="built">How it is built</H2>
      <P>
        Everything lives in <C>src/lib/replay-engine.ts</C>, which the console, the API, the network board, the PQC hygiene
        score, the debugger, the watchtower module, the testnet sequencer and the CLI all import.
      </P>
      <UL>
        <li>
          <C>fetchWholeInbox(rest, rollupId)</C> runs two <C>searchTxs</C> queries with <C>maxPages: 1000</C> (up to
          100,000 transactions each at the SDK&apos;s 100 per page; the SDK default is 50 pages). It flattens authz{" "}
          <C>MsgExec</C> recursively and matches each <C>MsgPostRollupData</C> payload to its <C>rdk_data_posted</C> event by{" "}
          <C>postedDataHash</C> and poster. Deposits are re-encoded with <C>encodeQledgerDeposit</C>.
        </li>
        <li>
          <C>replayRollup(rollupId, emit, {"{ maxBatches }"})</C> refuses non-qledger-v1 rollups, sorts batches, then for each
          one folds the accumulator, computes <C>inboxRangeHash</C>, runs <C>executeQledger</C> and emits a <C>batch</C> event
          with timings.
        </li>
        <li>
          On an inbox gap or a missing inbox entry it emits <C>skip</C> with the reason and stops: later batches cannot be
          replayed from genesis without it.
        </li>
        <li>
          The final ledger is kept in server memory as a fork (<C>getFork</C>); the testnet sequencer uses it as the parent
          state of its next batch.
        </li>
      </UL>

      <H2 id="why-own-reader">Why Qorva has its own inbox reader</H2>
      <P>
        While building Replay we found two problems in the SDK&apos;s <C>fetchQledgerEntries</C> (<C>@qorechain/rdk</C> 0.9.0).
        Both reproduce on the live testnet, and the drafts with repro scripts are in <C>docs/upstream/</C> (not filed yet):
      </P>
      <UL>
        <li>
          <strong>Posts wrapped in authz MsgExec are not matched.</strong> <C>wicketgate-pay</C> inbox entry 43 makes the SDK
          throw &quot;payload could not be matched&quot;; with <C>MsgExec</C> flattened, all 76 batch ranges then on chain hashed
          to their <C>dataHash</C>.
        </li>
        <li>
          <strong>Old ranges cannot be re-read once the posted-data record is pruned</strong> (648,000 blocks on testnet).{" "}
          <C>veil-pay-1</C> batch 0 fails with &quot;the chain no longer holds the accumulator at 3&quot;. Checking each range
          against the batch&apos;s own <C>dataHash</C> keeps old batches verifiable.
        </li>
      </UL>

      <Callout tone="warn" title="Limits">
        <p>
          qledger-v1 only; custom-VM rollups are refused with a message. Replay always starts at genesis, so run time grows
          with history: the full 2,950 batches of <C>sealed-scouts-1</C> took 550.9 s with the CLI on 2026-11-30, which is
          longer than <C>/api/replay</C>&apos;s 300 s budget, so use the CLI for rollups that large. Replay trusts one REST
          provider (<C>api-testnet.qore.host</C>) for both the inbox and the batch views; the <C>dataHash</C> check binds the
          two together, but there is no light-client proof. Forks live in server memory and vanish on restart.
        </p>
      </Callout>
    </DocArticle>
  );
}
