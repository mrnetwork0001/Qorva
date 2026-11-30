import { A, C, Callout, DocArticle, H2, P, Pre, Table, UL } from "../../../components/docs/prose";
import { LiveBoardTotals } from "../../../components/docs/live";

export const metadata = { title: "Network board & badges" };

export default function NetworkDoc() {
  return (
    <DocArticle
      href="/docs/network"
      lead={
        <>
          <strong>
            The network health board replays every qledger-v1 rollup on QoreChain testnet in the background and shows how
            many of its settled batches reproduce, plus whether its latest batch yields a valid settlement receipt.
          </strong>{" "}
          The same measurements power README badges that any rollup team can embed.
        </>
      }
    >
      <H2 id="live">The board right now</H2>
      <P>
        These totals are read from this server&apos;s <C>/api/health-board</C> as the page opens; the full table is at{" "}
        <A href="/network">/network</A>.
      </P>
      <LiveBoardTotals />
      <P>
        For the record, the sweep at 16:20 UTC on 2026-11-30 listed 21 rollups, 17 of them qledger-v1 with 3,447 settled
        batches between them: 2,011 batches replayed, 2,011 matched, <strong>0 diverged</strong>, 1,422 skipped, and 14 of the
        17 fully reproduced. 17 of the 20 latest-batch receipts it checked were valid (<C>quill-ledger-1</C> and{" "}
        <C>rdk-v328-e2e-mwd5v89d</C> unanchored, <C>sealed-scouts-1</C> could not be checked).
      </P>

      <H2 id="verdicts">Verdicts</H2>
      <Table
        head={["Verdict", "Meaning"]}
        mono={[0]}
        minWidth={480}
        rows={[
          ["reproduced", "Every settled batch re-executed to the chain's state root."],
          ["diverged", "At least one batch re-executed to a different root (the first ten indexes are listed)."],
          ["partial", "No divergence, but not every batch was replayed (skipped, capped, or new batches since a carried-over replay)."],
          ["no-batches", "Nothing settled yet."],
          ["not-replayable", "A custom VM: listed, with its receipt, but Qorva has no reference executor for it."],
          ["error", "The check itself failed (RPC, decoding). Not a statement about the rollup."],
        ]}
      />

      <H2 id="built">How it is built</H2>
      <P>
        <C>src/lib/network-health.ts</C>. A sweep lists every rollup, then checks three at a time, qledger-v1 rollups first.
        For each one it reads the batch list, replays up to 2,000 batches with <C>replayRollup</C>, and builds and verifies the
        latest batch&apos;s receipt (<C>checkLatestReceipt</C>). A value that was not measured is <C>null</C>, shown as a dash.
      </P>
      <UL>
        <li>
          <strong>Stale-while-revalidate.</strong> The board is served from memory and refreshed in the background once it is
          older than 5 minutes; <C>?fresh=1</C> forces a new sweep. Each finished board is written to{" "}
          <C>.qorva/health.json</C> and loaded from there after a restart.
        </li>
        <li>
          <strong>Unchanged rollups are not replayed again</strong> when their batch count and latest root are the same as
          last time.
        </li>
        <li>
          <strong>Heavy rollups</strong> (a replay over 30 s) are re-replayed at most every 30 minutes; in between, the last
          replay&apos;s numbers are carried over with a note such as &quot;2 batches settled since the last replay&quot;.
        </li>
        <li>
          <strong>Receipts</strong> are cached per batch: 10 minutes when valid or invalid, 1 minute when unanchored or
          errored. Only the chain&apos;s own &quot;nothing anchors this&quot; answers count as unanchored.
        </li>
      </UL>

      <H2 id="badges">README badges</H2>
      <P>
        Each badge is checked against the testnet when it is requested, through the same per-rollup report (
        <C>getRollupHealth</C>, reused for 60 s).
      </P>
      <Table
        head={["URL", "Shows"]}
        mono={[0]}
        minWidth={600}
        rows={[
          ["/badge/<id>.svg", <>Replay: &quot;59/59 reproduced&quot; in green, &quot;diverged N&quot; in red, a partial count in amber, or &quot;no batches&quot; / &quot;not replayable&quot; / &quot;unknown&quot; in grey.</>],
          ["/badge/<id>.svg?type=receipt", <>The latest batch&apos;s receipt: &quot;receipt valid · batch N&quot;, &quot;receipt invalid · batch N&quot;, or &quot;unanchored · batch N&quot;.</>],
          ["/badge/<id>.json", <>The shields.io endpoint schema: <C>{`{ schemaVersion: 1, label, message, color }`}</C>. Works with either type.</>],
        ]}
      />
      <P>Live, from this server:</P>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/badge/setoff-1.svg" alt="qorva replay badge for setoff-1" height={20} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/badge/setoff-1.svg?type=receipt" alt="qorva receipt badge for setoff-1" height={20} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/badge/vigil-pay-1.svg" alt="qorva replay badge for vigil-pay-1" height={20} />
      </div>
      <Pre label="Markdown, as /network generates it">{`[![qorva replay](https://<your-qorva-host>/badge/my-rollup-1.svg)](https://<your-qorva-host>/network#my-rollup-1)
[![qorva receipt](https://<your-qorva-host>/badge/my-rollup-1.svg?type=receipt)](https://<your-qorva-host>/network#my-rollup-1)
![shields](https://img.shields.io/endpoint?url=https%3A%2F%2F<your-qorva-host>%2Fbadge%2Fmy-rollup-1.json)`}</Pre>
      <P>
        <A href="/network">/network</A> generates these snippets for any rollup, using <C>NEXT_PUBLIC_QORVA_URL</C> as the
        host if it is set, otherwise the page&apos;s own origin. A badge answers within 20 s: if a first check takes longer, it
        says &quot;checking&quot; and the check finishes in the background. Responses carry{" "}
        <C>access-control-allow-origin: *</C> and are cacheable for 5 minutes (1 minute for unknown, checking or error
        states).
      </P>

      <Callout tone="warn" title="Honest caveats">
        <p>
          The board replays at most 2,000 batches per rollup, so a rollup larger than that (<C>sealed-scouts-1</C> has about
          2,950) shows as partial even when every batch reproduces; its full replay is a CLI job (2,950/2,950 on 2026-11-30,
          see <A href="/docs/results">Real runs</A>). A carried-over row can be older than the sweep time: on 2026-11-30 the
          board&apos;s <C>sealed-scouts-1</C> row still showed a replay from before the inbox reader&apos;s page limit was raised
          (1,521 replayed, the rest skipped). Qorva does not host a public instance in this repository, so badge URLs need a
          reachable Qorva server.
        </p>
      </Callout>
    </DocArticle>
  );
}
