import { A, C, Callout, DocArticle, H2, P, Pre, Table, UL } from "../../../components/docs/prose";

export const metadata = { title: "Rollup CI" };

export default function RollupCiDoc() {
  return (
    <DocArticle
      href="/docs/rollup-ci"
      lead={
        <>
          <strong>
            Rollup CI is a CLI and a GitHub Action that replay your rollup on every push and fail the job when a settled
            state root does not reproduce from the L1 inbox.
          </strong>{" "}
          A red build on a divergent batch is a challenge you can still file, if the schedule runs inside your challenge
          window.
        </>
      }
    >
      <Callout tone="warn" title="Availability">
        <p>
          The <C>qorva</C> package (version 0.1.0 in <C>packages/qorva-cli/package.json</C>) is <strong>not published to npm
          yet</strong>, so <C>npx qorva</C> does not work today, and the repository is private, so other teams cannot reference
          the action yet. Both work from a checkout of this repository, as shown below.
        </p>
      </Callout>

      <H2 id="cli">The CLI</H2>
      <Pre label="from this repository">{`npm run qorva:cli:build                       # bundles packages/qorva-cli/dist/cli.js
node packages/qorva-cli/dist/cli.js replay setoff-1 vigil-pay-1
node packages/qorva-cli/dist/cli.js receipt setoff-1 113 --out receipt.json
node packages/qorva-cli/dist/cli.js verify-receipt receipt.json`}</Pre>
      <P>
        Node.js 20 or newer. <C>packages/qorva-cli/build.mjs</C> bundles <C>src/cli.ts</C> together with the app&apos;s own{" "}
        <C>src/lib/replay-engine.ts</C> using esbuild, so the CLI, the action and the console run the same replay code;{" "}
        <C>@qorechain/rdk</C> stays external as the only runtime dependency.
      </P>
      <Table
        head={["Command", "What it does"]}
        mono={[0]}
        minWidth={560}
        rows={[
          ["replay <id...>", "Re-executes every batch from genesis and prints one row per batch. Several ids (space or comma separated) run in turn."],
          ["receipt <id> <batch>", "Builds a settlement receipt, verifies it against the chain, and checks that a copy with one flipped state-root digit is rejected."],
          ["verify-receipt <file>", "Verifies a receipt file (bare or { receipt }). Every field is re-read from the chain."],
        ]}
      />
      <Table
        head={["Flag", "Meaning"]}
        mono={[0]}
        minWidth={560}
        rows={[
          ["--max N", "Replay at most N batches per rollup (default: all)."],
          ["--from-batch N", "Only list batches from N on. Replay still starts at genesis, and a failure before N still fails."],
          ["--json", "Machine-readable result on stdout; annotations go to stderr."],
          ["--report FILE", "Also write the JSON result to FILE."],
          ["--allow-skip", "Do not fail when batches cannot be replayed because their inbox is no longer indexed."],
          ["--out FILE", "receipt: write the receipt JSON."],
          ["--github / --no-github", "GitHub annotations and job summary; on automatically when GITHUB_ACTIONS=true."],
          ["--rest URL", "REST endpoint (default https://api-testnet.qore.host, or $QORVA_REST_URL). Must serve qorechain-diana."],
          ["--timeout SEC", "Per-request timeout, default 90. GET requests retry twice on network errors, 429 and 5xx."],
        ]}
      />

      <H2 id="exit-codes">Exit codes</H2>
      <P>CI depends on these; the source says not to renumber them.</P>
      <Table
        head={["Code", "replay", "receipt / verify-receipt"]}
        mono={[0]}
        minWidth={600}
        rows={[
          ["0", "Every replayed state root matches", "Receipt is valid"],
          ["1", "A state root diverges: the batch is challengeable", "Receipt is not valid"],
          ["2", <>An inbox range does not hash to the committed <C>dataHash</C>, or batches were skipped (see <C>--allow-skip</C>)</>, "not used"],
          ["3", "Usage or network error, unknown rollup, or not a qledger-v1 rollup", "Usage or network error, missing batch, no anchor yet; 3 also when the file is not a receipt"],
        ]}
      />
      <P>With several rollups, divergence (1) outranks inbox problems (2), which outrank errors (3).</P>

      <H2 id="action">The GitHub Action</H2>
      <P>
        <C>packages/qorva-cli/action/action.yml</C> is a composite action. By default it builds the CLI from its own checkout,
        so it runs the replay core at the ref you pinned; with <C>qorva-version</C> it would run the npm package instead.
        A ready-to-copy workflow is in <C>docs/ci/qorva-replay.yml</C> (push, a <C>*/20 * * * *</C> schedule, and manual
        dispatch).
      </P>
      <Pre label="workflow step">{`- uses: OWNER/qorva/packages/qorva-cli/action@main
  with:
    rollup-id: my-rollup-1        # several: "a-1 b-2" or "a-1,b-2"
    fail-on-skip: "true"`}</Pre>
      <Table
        head={["Input", "Default", "Meaning"]}
        mono={[0]}
        minWidth={600}
        rows={[
          ["rollup-id", "required", "One or more rollup ids, separated by spaces, commas or newlines."],
          ["max-batches", "empty (all)", "Replay at most this many batches per rollup."],
          ["fail-on-skip", "true", "Fail (exit 2) when batches cannot be replayed. Mismatches and divergences always fail."],
          ["from-batch", "empty", "Only list batches from this index on."],
          ["rest-url", "empty (public testnet)", "REST endpoint serving qorechain-diana."],
          ["node-version", "22", "Node.js version for the CLI."],
          ["qorva-version", "empty", "Run this published npm version instead of building from source."],
        ]}
      />
      <P>
        Outputs: <C>exit-code</C> and <C>report</C> (path to the JSON report, for <C>actions/upload-artifact</C>). Inside
        GitHub Actions the CLI adds <C>::error::</C> annotations naming the batch and both roots, a <C>::notice::</C> when
        everything reproduces, per-rollup log groups and a Markdown job summary.
      </P>

      <H2 id="dogfood">Qorva runs it on itself</H2>
      <P>
        <C>.github/workflows/qorva-self-check.yml</C> runs on every push to main, every pull request and every six hours: it
        replays <C>setoff-1</C> and <C>vigil-pay-1</C> through the local action, builds and verifies the <C>setoff-1</C> #113
        receipt, verifies the saved file again with <C>verify-receipt</C>, and runs the Vitest suite.
      </P>

      <H2 id="evidence">Evidence</H2>
      <UL>
        <li>
          2026-11-30, every qledger-v1 rollup listed by the testnet (17): all pass, 890 of 890 replayed batches reproduce
          (sealed-scouts-1 capped at 400 in that run).
        </li>
        <li>
          2026-11-30, <C>sealed-scouts-1</C> in full: 2,950/2,950 in 550.9 s, exit 0.
        </li>
        <li>
          Failure paths, from <C>docs/ROLLUP_CI.md</C>: a test-only fetch hook that flips one settled root gives exit 1, a
          flipped <C>dataHash</C> gives exit 2, a dropped deposit gives exit 2 as a skip (0 with <C>--allow-skip</C>), and a
          custom-VM rollup, an unknown id or bad arguments give exit 3.
        </li>
      </UL>

      <Callout tone="note" title="What it does not cover">
        <p>
          qledger-v1 only. Replay starts at genesis on every run, so time grows with history (setoff-1 took 27.5 s;
          sealed-scouts-1 about nine minutes). It needs a node with transaction indexing that still serves the rollup&apos;s
          posts. It detects a bad batch; it does not file the challenge. Testnet only: the chain id is part of every hash,
          so pointing <C>--rest</C> at another chain produces divergences, not a pass. See <A href="/docs/limits">Limits</A>.
        </p>
      </Callout>
    </DocArticle>
  );
}
