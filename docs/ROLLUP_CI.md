# Rollup CI

Add one GitHub Action, or one `npx qorva replay <rollupId>`, and your CI fails whenever a
settled batch of your QoreChain rollup does not reproduce from the L1 inbox.

## Why

An optimistic rollup is only as safe as its watchers. The chain accepts the sequencer's
state root on trust and opens a challenge window. If nobody re-executes the batch inside
that window, a wrong root becomes final, along with every withdrawal it authorises. "Anyone
can challenge" only helps if someone actually checks.

Rollup CI makes that someone every CI run. On each push and on a schedule well inside your
challenge window, it:

1. reads your rollup's whole inbox (posted data and deposits) from QoreChain L1;
2. checks that each batch's inbox range hashes to the `dataHash` the batch committed on L1,
   so the replay runs on exactly the bytes the sequencer committed to;
3. re-executes every batch with the qledger-v1 rules the chain itself uses to judge fraud
   proofs (`executeQledger` from `@qorechain/rdk`);
4. compares every replayed state root with the settled one, and fails the job, with a
   GitHub annotation naming the batch and both roots, if one differs.

A red build on a divergent batch is a challenge you can still file. The replay core is
`src/lib/replay-engine.ts`, the same code behind Qorva's Replay console. It is bundled
into the `qorva` CLI rather than copied. On testnet, every settled batch of every
qledger-v1 rollup reproduces (see [Evidence](#evidence)).

## Quickstart

### Option A: GitHub Action (three steps)

1. Copy [`docs/ci/qorva-replay.yml`](ci/qorva-replay.yml) to `.github/workflows/qorva-replay.yml`
   in your repository.
2. Set `ROLLUP_ID` to your rollup id, and point `uses:` at the repository hosting Qorva
   (`OWNER/qorva/packages/qorva-cli/action@<ref>`).
3. Push. The job replays every batch, annotates failures, and writes a job summary.
   The schedule (`*/20 * * * *`) keeps checking new batches while their challenge window is
   still open.

```yaml
- uses: OWNER/qorva/packages/qorva-cli/action@main
  with:
    rollup-id: my-rollup-1        # several: "a-1 b-2" or "a-1,b-2"
    fail-on-skip: "true"
```

| Input | Default | |
|---|---|---|
| `rollup-id` | required | One or more rollup ids |
| `max-batches` | all | Replay at most N batches per rollup |
| `fail-on-skip` | `true` | Fail when batches can't be replayed because their inbox is no longer indexed |
| `from-batch` | | Only list batches from N on (the replay still starts at genesis) |
| `rest-url` | public testnet | REST (LCD) endpoint for `qorechain-diana` |
| `node-version` | `22` | |
| `qorva-version` | | Run this npm version of `qorva` instead of building from the action's source |

Outputs: `exit-code`, and `report` (path to the JSON report, ready for `actions/upload-artifact`).

### Option B: any CI, one command

```bash
npx qorva replay my-rollup-1            # exit 0 = every state root reproduces
npx qorva replay my-rollup-1 --json     # machine-readable result
```

| Exit | Meaning |
|---|---|
| 0 | Every replayed state root matches the settled one |
| 1 | A state root diverges: the batch is challengeable |
| 2 | An inbox range does not match the batch's committed `dataHash`, or batches were skipped (`--allow-skip` to tolerate skips) |
| 3 | Usage, network, unknown rollup, or not a qledger-v1 rollup |

Inside GitHub Actions (`GITHUB_ACTIONS=true`) the CLI emits annotations and a job summary on
its own. Use `--github` to force that elsewhere.

### Settlement receipts in CI

```bash
npx qorva receipt my-rollup-1 42 --out receipt.json   # build + verify against chain; exit 1 if not valid
npx qorva verify-receipt receipt.json                 # verify a receipt someone handed you
```

## Sample job summary

This is real output, from running the CLI with `GITHUB_ACTIONS=true` and
`GITHUB_STEP_SUMMARY` pointed at a file.

A passing run:

> ### Qorva Rollup CI: `vigil-pay-1` — PASS
>
> | | |
> |---|---|
> | Chain | `qorechain-diana` |
> | Rollup | `vigil-pay-1` (qledger-v1, based sequencing) |
> | Batches replayed | 59 of 59 |
> | State roots reproduced | **59/59** |
> | Diverged | 0 |
> | Inbox range / dataHash mismatches | 0 |
> | Skipped | 0 |
> | Final replayed state root | `0x38d7299d67939822f8cfbf8028784da394b3400a4c7ae8f6ceba467456501ced` |
> | Time | 0.9 s |
>
> ▸ All 59 listed batches (collapsible per-batch table)

A failing run. Here a test-only fetch hook flipped one hex digit of batch #3's settled root
in the REST response, standing in for a sequencer that settled a wrong root:

> ### Qorva Rollup CI: `veil-pay-1` — FAIL: state root divergence
>
> | | |
> |---|---|
> | Chain | `qorechain-diana` |
> | Rollup | `veil-pay-1` (qledger-v1, based sequencing) |
> | Batches replayed | 8 of 8 |
> | State roots reproduced | **7/8** |
> | Diverged | 1 |
> | Inbox range / dataHash mismatches | 0 |
> | Skipped | 0 |
> | Final replayed state root | `0xf249de7967a0cd21eb55171f5be50d798ad323ae2457dd30ecd98012b0a33e08` |
> | Time | 0.5 s |
>
> **Failing batches**
>
> | Batch | Inbox | Entries | Dep/Xfer/Wd/Rej | Range | Result | Replayed root |
> |---|---|---|---|---|---|---|
> | #3 | (5,11] | 6 | 0/1/0/5 | ok | **DIVERGE** | `0x658b7a896f…7b7cd8bb` |
>
> - #3: chain `0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8b0`, replay `0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8bb`

The same run's annotation, shown on the commit and in the PR:

```
::error title=Qorva replay%3A veil-pay-1 batch #3 diverges::Chain settled state root 0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8b0, but re-executing inbox (5,11] gives 0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8bb. This batch is challengeable.
```

## Evidence

On 2026-11-30 the built CLI replayed every qledger-v1 rollup listed by
`https://api-testnet.qore.host/qorechain/rdk/v1/rollups`: 17 rollups, 16 of them with
batches. **890 of 890 replayed batches reproduce their settled state root**, with every
inbox range matching its committed `dataHash`. Some per-rollup results: `setoff-1` 114/114,
`lazarus-1` 97/97, `wicketgate-pay` 78/78, `vigil-pay-1` 59/59, `skyproof-1` 40/40,
`vigil-1` 37/37, and `sealed-scouts-1` 400/400 (the first 400 of its 2,945 batches; that run
used the engine's default 400-batch cap). A later full run of `sealed-scouts-1` with the CLI
defaults reproduced 1,521 of 1,521 batches. It then reported the remaining 1,427 as skipped
(exit 2), because the rollup has 18,822 posting transactions and the replay core reads the
first 5,000 (see below).

```
$ qorva replay augury-oracle exit-kit-diana lazarus-1 … vigil-pay-1 wicketgate-pay
…
ALL PASS  augury-oracle=pass  exit-kit-diana=pass  lazarus-1=pass  ledgerpump=pass  qday-w4-zvtdw=pass  quill-ledger-1=pass  rdk-v328-e2e-mwd5v89d=pass  sdiqt-1=pass  sealed-scouts-1=pass  setoff-1=pass  skyproof-1=pass  tree-rings=pass  veil-pay-1=pass  veilbooks-rail=pass  vigil-1=pass  vigil-pay-1=pass  wicketgate-pay=pass
```

The failure paths were exercised with a test-only fetch hook that corrupts one REST
response at a time: a flipped settled root gives exit 1, a flipped `dataHash` gives exit 2,
and a dropped deposit transaction gives exit 2 as a skip, or 0 with `--allow-skip`. A
custom-VM rollup (`cloister-dev-5`), an unknown id, and bad arguments each exit 3.

Qorva dogfoods the action. [`.github/workflows/qorva-self-check.yml`](../.github/workflows/qorva-self-check.yml)
replays `setoff-1` and `vigil-pay-1` through the local action, builds and verifies a
settlement receipt for `setoff-1` batch #113, and runs the vitest suite on every push, on
every PR, and every six hours.

## How it works, and what it doesn't cover

- The inbox is read once, in two indexed transaction searches: `rdk_data_posted` and
  `rdk_rollup_deposit`. Posts wrapped in authz `MsgExec` are unwrapped; the SDK's own reader
  misses these.
- Each range is checked against the batch's own committed `dataHash`, not against the
  chain's inbox accumulator, which is pruned after a retention window. Old batches stay
  verifiable.
- Replay starts at genesis on every run, because state is cumulative. On testnet, `setoff-1`
  (114 batches, about 2,260 inbox entries) takes about 36 s, mostly network time.
- The inbox read is capped at 5,000 posting transactions per rollup (the SDK `searchTxs`
  page cap the replay core inherits). Batches beyond that are reported as skipped, with an
  explanation.
- Only qledger-v1 rollups. Custom-VM rollups exit 3.
- It needs a node with transaction indexing that still serves the rollup's posting
  transactions. Otherwise the affected batches are reported as skipped (exit 2).
- Rollup CI detects a bad batch; it does not file the challenge. The annotation gives you the
  batch index and both roots, which is what you need to file one.

The CLI reference is in [`packages/qorva-cli/README.md`](../packages/qorva-cli/README.md).
