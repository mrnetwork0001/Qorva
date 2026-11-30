import { A, C, Callout, DocArticle, H2, Kbd, P, Table, UL } from "../../../components/docs/prose";
import { NOOP_REASON_LABEL, type NoopReason } from "../../../lib/batch-debugger";

export const metadata = { title: "Batch debugger" };

export default function DebuggerDoc() {
  const reasons = Object.entries(NOOP_REASON_LABEL) as [NoopReason, string][];
  return (
    <DocArticle
      href="/docs/debugger"
      lead={
        <>
          <strong>
            The batch debugger steps through one settled qledger-v1 batch one inbox entry at a time, showing the exact
            accounts each entry changed and, for an entry the rules ignored, why.
          </strong>{" "}
          It answers the question a Replay table cannot: what happened inside this batch.
        </>
      }
    >
      <H2 id="try">Try it</H2>
      <P>
        Open{" "}
        <A href="/console?view=debugger&rollup=wicketgate-pay&batch=13">
          /console?view=debugger&amp;rollup=wicketgate-pay&amp;batch=13
        </A>
        . Batch #13 of <C>wicketgate-pay</C> settles inbox range <C>(43, 47]</C>: four entries, two applied and two no-ops.
        Stepped live on 2026-11-30 in 1.75 s:
      </P>
      <Table
        head={["Seq", "Kind", "Effect", "What the debugger says"]}
        mono={[0]}
        minWidth={640}
        rows={[
          ["44", "deposit", "applied", <>account <C>0x9554c942c0…</C>: 9,700,000 to 13,700,000 uqor</>],
          ["45", "transfer", "no-op", <>Nonce mismatch: &quot;Tx nonce is 0; the sender&apos;s account nonce is 35.&quot;</>],
          ["46", "withdrawal", "no-op", <>Nonce mismatch: &quot;Tx nonce is 1; the sender&apos;s account nonce is 35.&quot;</>],
          ["47", "withdrawal", "applied", <>2 QOR out as withdrawal index 27; sender nonce 35 to 36</>],
        ]}
      />
      <P>
        The parent root it rebuilt equals batch #12&apos;s settled root, and the stepwise root, the whole-batch root and the
        chain&apos;s root agree (<C>0xe20d72aa…0b3e9834</C>).
      </P>

      <H2 id="controls">Controls</H2>
      <Table
        head={["Control", "What it does"]}
        minWidth={480}
        rows={[
          ["Rollup picker", "qledger-v1 rollups with at least one batch, A to Z, with batch counts (setoff-1 is preselected). Changing it loads that rollup's settled batches."],
          ["Batch picker", "Settled batches, newest first, with their entry counts. Defaults to the latest batch."],
          [<><Kbd>←</Kbd> <Kbd>→</Kbd> or <Kbd>j</Kbd> <Kbd>k</Kbd></>, "Step one entry back or forward."],
          [<Kbd key="k">space</Kbd>, "Play or pause stepping."],
          [<><Kbd>home</Kbd> <Kbd>end</Kbd></>, "Jump to the first or last entry."],
          ["URL", <>The view writes <C>rollup</C> and <C>batch</C> into the query string, so any state can be shared as a link.</>],
        ]}
      />

      <H2 id="built">How it is built</H2>
      <P>
        <C>src/lib/batch-debugger.ts</C>, served by <C>GET /api/debug?rollup=&lt;id&gt;&amp;batch=&lt;n&gt;</C> (without{" "}
        <C>batch</C> it lists the rollup&apos;s settled batches for the picker).
      </P>
      <UL>
        <li>
          <strong>Parent state.</strong> Every earlier batch is re-executed from the inbox read by Replay&apos;s{" "}
          <C>fetchWholeInbox</C>. Ledger checkpoints are kept every 64 batches (plus a few recent exact parents), and stay
          valid while the batch before them still carries the same settled root.
        </li>
        <li>
          <strong>Reference.</strong> The whole batch is run once through <C>executeQledger</C> on a clone of the parent.
        </li>
        <li>
          <strong>Steps.</strong> Each entry is then run through <C>executeQledger</C> on its own, through a recording state
          wrapper, so every balance and nonce write is captured as it happens. An entry with no writes is a no-op.
        </li>
        <li>
          <strong>Reasons.</strong> <C>explainEntry</C> mirrors the check order of <C>executeQledger</C>. Its reason is shown
          only when it agrees with what execution did. If execution ignored an entry that the mirror expected to apply, the
          step says &quot;reason not determined&quot; instead of guessing.
        </li>
        <li>
          <strong>Checks.</strong> <C>parentAgrees</C> (rebuilt parent vs the previous batch&apos;s settled root),{" "}
          <C>rootsAgree</C> (stepwise = whole batch = chain), <C>withdrawalsRootsAgree</C> (stepwise vs whole batch), and{" "}
          <C>inboxVerified</C> (range vs <C>dataHash</C>).
        </li>
        <li>
          <strong>Caches.</strong> Batch lists for 30 s, the inbox re-read after 30 s, results for 10 minutes per rollup and
          batch, all in server memory.
        </li>
      </UL>

      <H2 id="reasons">Every no-op reason</H2>
      <P>
        These labels are imported from <C>NOOP_REASON_LABEL</C> in the code, so this table cannot drift from what the
        console shows.
      </P>
      <Table
        head={["Reason id", "Label"]}
        mono={[0]}
        minWidth={520}
        rows={reasons.map(([id, label]) => [id, label])}
      />

      <Callout tone="note" title="Caveat">
        <p>
          The reason analysis is Qorva&apos;s mirror of the SDK&apos;s rules (<C>src/qledger/exec.ts</C> in{" "}
          <C>@qorechain/rdk</C>), not the SDK itself; the effect and the diff always come from <C>executeQledger</C>. A
          wrong-binding reason (signed for another chain or rollup) is found by trying every rollup id listed on the chain.
          Stepping a late batch of a large rollup first rebuilds everything before it, so the first request can take as long
          as a replay.
        </p>
      </Callout>
    </DocArticle>
  );
}
