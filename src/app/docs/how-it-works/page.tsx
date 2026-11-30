import { A, C, Callout, DocArticle, H2, H3, P, Stages, Table } from "../../../components/docs/prose";

export const metadata = { title: "How it works" };

export default function HowItWorks() {
  return (
    <DocArticle
      href="/docs/how-it-works"
      lead={
        <>
          <strong>
            Every Qorva tool runs the same loop: read a rollup&apos;s inbox from QoreChain, check it against what the batch
            committed, re-execute it with the chain&apos;s own qledger-v1 rules, and compare the result with what was settled.
          </strong>{" "}
          The tools differ only in what they show you: a streaming table, one entry at a time, a board of every rollup, a
          score, a receipt, or a CI exit code.
        </>
      }
    >
      <H2 id="loop">The core loop</H2>
      <Stages
        stages={[
          {
            title: "Read the inbox",
            body: (
              <>
                <C>fetchWholeInbox</C> reads every post and deposit of the rollup in two indexed transaction searches
                (<C>rdk_data_posted</C>, <C>rdk_rollup_deposit</C>). Posts wrapped in authz <C>MsgExec</C> are unwrapped, and
                each payload is matched to its event&apos;s <C>data_hash</C> and poster.
              </>
            ),
          },
          {
            title: "Check the range",
            body: (
              <>
                For each batch, the inbox accumulator is folded forward (<C>qledgerAccumulate</C>) and{" "}
                <C>inboxRangeHash</C> of the batch&apos;s range is compared with the <C>dataHash</C> the batch committed on L1.
                So the replay runs on exactly the bytes the sequencer committed to.
              </>
            ),
          },
          {
            title: "Re-execute",
            body: (
              <>
                <C>executeQledger</C> from <C>@qorechain/rdk</C> applies the range to a <C>QledgerLedger</C>. These are the
                same qledger-v1 rules the chain uses when it judges a fraud proof.
              </>
            ),
          },
          {
            title: "Compare and report",
            body: (
              <>
                The replayed root is compared with the settled <C>stateRoot</C>. A batch counts as reproduced only if the
                roots match <strong>and</strong> its range hashed to <C>dataHash</C>. The result becomes a table row, a
                board row, a badge or an exit code.
              </>
            ),
          },
        ]}
      />
      <P>
        Separately from the loop, Qorva checks the post-quantum anchor of a batch: the rollup creator&apos;s ML-DSA-87
        signature over the batch&apos;s state root, stored in <C>x/multilayer</C>. That check is a settlement receipt (
        <A href="/docs/receipts">Settlement receipts</A>), and the watchtower runs it a second time inside the EVM through
        precompile <C>0x0A01</C> (<A href="/docs/watchtower">Watchtower</A>).
      </P>

      <H2 id="one-batch">The life of one batch: setoff-1 #113</H2>
      <P>
        <C>setoff-1</C> is another team&apos;s qledger-v1 rollup with based sequencing. Its batch #113 is small enough to follow
        completely. Every value below was read from the testnet on 2026-11-30, through Qorva.
      </P>

      <H3>1. Two withdrawals reach the inbox</H3>
      <P>
        Two ML-DSA-44-signed L2 withdrawals were posted to the rollup&apos;s L1 inbox at heights 11,034,833 and 11,034,850. The
        inbox gave them sequence numbers 2261 and 2262.
      </P>

      <H3>2. The sequencer settles them</H3>
      <P>
        Batch #113 consumed inbox range <C>(2260, 2262]</C> and was submitted at height 11,034,883 with state root{" "}
        <C>0x0ce83fe0…1461836b</C>. Its status is <C>finalized</C>: the challenge window has closed.
      </P>

      <H3>3. Replay reproduces the root</H3>
      <P>
        Replay starts at genesis, because state is cumulative. In a CLI run on 2026-11-30, all 114 batches of setoff-1
        that existed then reproduced (114/114, 27.5 s), batch #113 included: its range hashed to its committed{" "}
        <C>dataHash</C> (<C>RANGE ok</C>) and the replayed root equals the settled one (<C>MATCH</C>).
      </P>

      <H3>4. The debugger shows each entry</H3>
      <P>
        <A href="/console?view=debugger&rollup=setoff-1&batch=113">/console?view=debugger&amp;rollup=setoff-1&amp;batch=113</A>{" "}
        rebuilt the parent state (root <C>0x292b3260…f0193d34</C>, equal to batch #112&apos;s settled root) and stepped the two
        entries, 25.4 s on a cold cache:
      </P>
      <Table
        head={["Seq", "Entry", "Effect", "State change"]}
        mono={[0]}
        minWidth={620}
        rows={[
          [
            "2261",
            "withdrawal, 1.25 QOR to qor18j8j…hujpcwq",
            "applied",
            <>
              sender <C>0xcb5b6a70a8…</C>: 36,880,000 to 35,630,000 uqor, nonce 18 to 19; withdrawal index 81
            </>,
          ],
          [
            "2262",
            "withdrawal, 2.25 QOR to qor1dwu7…lk8jl6",
            "applied",
            <>
              sender <C>0x58d654b745…</C>: 114,450,000 to 112,200,000 uqor, nonce 11 to 12; withdrawal index 82
            </>,
          ],
        ]}
      />
      <P>
        The rollup&apos;s reserved withdrawal-counter slot moved from 81 to 83. The stepwise root, the whole-batch root and the
        chain&apos;s root are the same, and the withdrawals root <C>0x230d7ed7…4431f089</C> matches the one the chain stored.
      </P>

      <H3>5. The anchor and the receipt</H3>
      <P>
        The rollup creator <C>qor1svla8sel903wmht50367j4m6w8xxuy693ys9k5</C> signed the batch&apos;s v2 anchor bytes with
        ML-DSA-87 (a 4,627-byte signature), anchored at main-chain height 11,034,883 on 2026-11-30 at 15:11:50 UTC.{" "}
        <A href="/receipt/setoff-1/113">/receipt/setoff-1/113</A> builds a settlement receipt from that chain state and verifies
        it: all six checks passed in 2.1 s. The same receipt with the last hex digit of its state root changed failed five
        of the six (only the rollup-to-layer binding still holds).
      </P>

      <H3>6. CI keeps checking it</H3>
      <P>
        <C>.github/workflows/qorva-self-check.yml</C> replays <C>setoff-1</C> and <C>vigil-pay-1</C> through the local
        action, then builds and independently verifies this same receipt (<C>receipt setoff-1 113</C>,{" "}
        <C>verify-receipt</C>) on every push to main, every pull request and every six hours.
      </P>

      <Callout tone="note" title="Whose batch is this">
        <p>
          setoff-1 belongs to another team. Qorva only reads it. Qorva&apos;s own rollup, qorva-l2, has no batches yet because
          its operator is not funded (<A href="/docs/testnet-rollup">qorva-l2 testnet rollup</A>).
        </p>
      </Callout>

      <H2 id="at-a-glance">The app at a glance</H2>
      <Table
        head={["Area", "What it holds"]}
        minWidth={520}
        rows={[
          [<A key="a" href="/console?view=replay">Console · Replay</A>, "Pick a qledger-v1 rollup, stream its replay batch by batch, inspect any row."],
          [<A key="a" href="/console?view=debugger">Console · Debugger</A>, "Rollup and batch pickers, one step per inbox entry, account diffs, no-op reasons."],
          [<A key="a" href="/console?view=watchtower">Console · Watchtower</A>, "The fleet table of every rollup, and the dual-lane audit of a batch."],
          [<A key="a" href="/console?view=hygiene">Console · PQC hygiene</A>, "Leaderboard of every rollup and the evidence behind each of nine checks."],
          [<A key="a" href="/console?view=sequencer">Console · Sequencer</A>, "An in-memory sandbox ledger. Local only, never posted to x/rdk."],
          [<A key="a" href="/console?view=testnet">Console · Testnet rollup</A>, "The qorva-l2 operator console: setup steps, live params, drills. Not funded yet."],
          [<A key="a" href="/network">/network</A>, "Every rollup replayed in a background sweep, receipts for latest batches, badge snippets."],
          [<A key="a" href="/receipt">/receipt</A>, "Paste a receipt to verify it, or open /receipt/<rollup>/<batch> to build one."],
          ["CLI and Action", <>Replay and receipts in any CI (<A href="/docs/rollup-ci">Rollup CI</A>).</>],
        ]}
      />
    </DocArticle>
  );
}
