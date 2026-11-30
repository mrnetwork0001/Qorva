# qorva — Rollup CI for QoreChain

An optimistic rollup is only safe if someone re-executes it. `qorva` makes that someone
your CI.

`qorva replay <rollupId>` reads a qledger-v1 rollup's whole L1 inbox from QoreChain
testnet (`qorechain-diana`), re-executes every batch with the same qledger-v1 rules the
chain uses for fraud proofs, and compares each replayed state root with the root the
sequencer settled. If any root does not reproduce, the command exits non-zero and your
build fails, while the batch is still inside its challenge window.

```
npx qorva replay setoff-1
```

The replay core is the Qorva app's own `src/lib/replay-engine.ts`, bundled into
`dist/cli.js` at build time. The CLI, the GitHub Action and the Qorva web console run the
same code. `@qorechain/rdk` is the only runtime dependency.

## Install

```bash
npm install -g qorva        # or: npx qorva <command>
```

Requires Node.js 20 or newer. From this repository, before the package is on npm:

```bash
cd packages/qorva-cli && npm run build
node dist/cli.js replay setoff-1
```

## Commands

### `qorva replay <rollupId...>`

Re-executes every batch from genesis and prints one row per batch:

| Column | Meaning |
|---|---|
| `INBOX` | The inbox sequence range `(start,end]` the batch consumed |
| `DEP XFER WD REJ` | Deposits, transfers, withdrawals, and entries the qledger-v1 rules reject as no-ops (bad encoding or signature) |
| `RANGE` | `ok` if the inbox range read from L1 hashes to the `dataHash` the batch committed on L1, `BAD` if not, `n/a` if the batch carries no dataHash |
| `RESULT` | `MATCH` if the replayed state root equals the settled root, else `DIVERGE` |

Options:

| Flag | |
|---|---|
| `--max N` | Replay at most N batches per rollup (default: all of them) |
| `--from-batch N` | Only list batches from N on. State is cumulative, so the replay still starts at genesis, and a divergence before N still fails the run |
| `--json` | Machine-readable result on stdout. Annotations, if any, go to stderr |
| `--report FILE` | Also write the JSON result to FILE (handy as a CI artifact) |
| `--allow-skip` | Don't fail when batches cannot be replayed because their inbox is no longer in the node's transaction index |
| `--github` / `--no-github` | GitHub annotations and job summary. On automatically when `GITHUB_ACTIONS=true` |
| `--rest URL` | REST (LCD) endpoint. Default `https://api-testnet.qore.host`, or `$QORVA_REST_URL`. It must serve `qorechain-diana` |
| `--timeout SEC` | Per-request timeout (default 90). GET requests are retried twice on network errors, 429 and 5xx |

You can pass several ids (`qorva replay setoff-1 vigil-pay-1`, or `"setoff-1,vigil-pay-1"`).
They are replayed in turn, and the exit code is the most severe result.

### `qorva receipt <rollupId> <batch>`

Builds a settlement receipt from chain state (`buildSettlementReceipt`), verifies it
against the chain (`verifySettlementReceipt`, every field re-read), and checks that a copy
with one flipped state-root digit is rejected. `--out FILE` saves the receipt and `--json`
prints the full result. Exits 1 if the receipt is not valid.

### `qorva verify-receipt <file.json>`

Verifies a receipt someone handed you: either a bare receipt or `{ "receipt": ... }`, as
`qorva receipt --out` or Qorva's `/api/receipt` produce. Nothing in the file is trusted;
every field is re-read from the chain. Exits 1 if it is not valid, 3 if the file is not a
receipt.

## Exit codes

| Code | `replay` | `receipt` / `verify-receipt` |
|---|---|---|
| 0 | Every replayed state root matches | Receipt is valid |
| 1 | A replayed state root diverges from the settled one: the batch is challengeable | Receipt is not valid |
| 2 | An inbox range does not hash to the batch's committed `dataHash`, or batches were skipped because their inbox can no longer be read (see `--allow-skip`) | — |
| 3 | Usage error, network error, unknown rollup, or a rollup that does not run qledger-v1 | Usage or network error, missing batch, no anchor yet |

With several rollups, divergence (1) outranks inbox problems (2), which outrank errors (3).

## Example output

These are real runs against `qorechain-diana`. `setoff-1`, 114 batches (middle rows
trimmed):

```
$ qorva replay setoff-1
Replaying setoff-1 on qorechain-diana  qledger-v1, based sequencing, 114 batches, creator qor1svla8sel903wmht50367j4m6w8xxuy693ys9k5
  BATCH   INBOX            ENTRIES  DEP  XFER  WD  REJ  RANGE  RESULT   REPLAYED STATE ROOT
  #0      (0,20]                20    3     2   0   15  ok     MATCH    0x3b748a22b9…3edf0b80
  #1      (20,21]                1    0     1   0    0  ok     MATCH    0x77cbc7dd7c…dda84938
  #2      (21,22]                1    0     0   1    0  ok     MATCH    0x2936cc00e1…21a483fc
  …
  #86     (1415,1452]           37    2    19   0   16  ok     MATCH    0xc0e6c89ce4…eed6496f
  …
  #112    (2201,2260]           59    1     5   0   53  ok     MATCH    0x292b32600a…f0193d34
  #113    (2260,2262]            2    0     0   2    0  ok     MATCH    0x0ce83fe0c9…1461836b
PASS  setoff-1: 114/114 state roots reproduce, 0 diverge, 0 inbox mismatches, 0 skipped  (36.0 s)
  final replayed state root 0x0ce83fe0c92cfedae97cdb60847969ed1c556100019c7de56c4626b51461836b
$ echo $?
0
```

`veil-pay-1`, complete:

```
$ qorva replay veil-pay-1
Replaying veil-pay-1 on qorechain-diana  qledger-v1, based sequencing, 8 batches, creator qor1a5j8wjpxpqc6f7htyv92042nrt7gaegpezdhx4
  BATCH   INBOX            ENTRIES  DEP  XFER  WD  REJ  RANGE  RESULT   REPLAYED STATE ROOT
  #0      (0,3]                  3    1     1   0    1  ok     MATCH    0x03a597edc1…8c32742e
  #1      (3,4]                  1    0     0   1    0  ok     MATCH    0x40dd6411e0…c148e02b
  #2      (4,5]                  1    0     0   0    1  ok     MATCH    0x40dd6411e0…c148e02b
  #3      (5,11]                 6    0     1   0    5  ok     MATCH    0x658b7a896f…7b7cd8bb
  #4      (11,12]                1    0     0   0    1  ok     MATCH    0x658b7a896f…7b7cd8bb
  #5      (12,17]                5    1     2   0    2  ok     MATCH    0xed2a1b3371…39280207
  #6      (17,19]                2    0     1   0    1  ok     MATCH    0x0264077aeb…e9af163d
  #7      (19,21]                2    0     1   0    1  ok     MATCH    0xf249de7967…b0a33e08
PASS  veil-pay-1: 8/8 state roots reproduce, 0 diverge, 0 inbox mismatches, 0 skipped  (0.8 s)
  final replayed state root 0xf249de7967a0cd21eb55171f5be50d798ad323ae2457dd30ecd98012b0a33e08
```

`vigil-pay-1`, last rows:

```
  #57     (65,67]                2    0     0   1    1  ok     MATCH    0x38d7299d67…56501ced
  #58     (67,69]                2    0     0   0    2  ok     MATCH    0x38d7299d67…56501ced
PASS  vigil-pay-1: 59/59 state roots reproduce, 0 diverge, 0 inbox mismatches, 0 skipped  (1.6 s)
  final replayed state root 0x38d7299d67939822f8cfbf8028784da394b3400a4c7ae8f6ceba467456501ced
```

What a failure looks like. This run used a test-only fetch hook that flipped one hex digit
of batch #3's settled state root in the REST response. The replay is independent of the
settled roots, so batch #4 still matches:

```
  #3      (5,11]                 6    0     1   0    5  ok     DIVERGE  0x658b7a896f…7b7cd8bb
          chain settled   0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8b0
          replay computes 0x658b7a896f4954436362d2f0934c1f8773e93004f7560fa5e1a74c287b7cd8bb
  #4      (11,12]                1    0     0   0    1  ok     MATCH    0x658b7a896f…7b7cd8bb
  …
FAIL  state root divergence  veil-pay-1: 7/8 state roots reproduce, 1 diverge, 0 inbox mismatches, 0 skipped  (0.4 s)
$ echo $?
1
```

Settlement receipt:

```
$ qorva receipt setoff-1 113 --out receipt.json
Settlement receipt  setoff-1 batch #113  v2, qorechain-diana
  layer            setoff-1 @ height 113
  state root       0ce83fe0c92cfedae97cdb60847969ed1c556100019c7de56c4626b51461836b
  anchored         main chain height 11034883, 2026-11-30T15:11:50.000Z
  signer           qor1svla8sel903wmht50367j4m6w8xxuy693ys9k5 (ML-DSA-87)
  signature        3ff81880309f…24292e32 (4627 bytes)

Verification  mode chain, sign bytes v2
  ok    rollupLayerBinding  rollup belongs to the receipt's layer
  ok    batchStateRoot      batch on chain carries this state root
  ok    anchorOnChain       matching anchor exists on the Main Chain
  ok    creatorAuthority    signing key resolved from chain
  ok    pqcSignature        ML-DSA-87 anchor signature verifies
  ok    chainBinding        receipt names the chain queried
VALID
Tamper test: a copy with one flipped state-root digit is rejected (batchStateRoot, anchorOnChain, creatorAuthority, pqcSignature, chainBinding)
receipt written to receipt.json
(1.5 s)
```

A tampered receipt file:

```
$ qorva verify-receipt receipt-tampered.json
…
  ok    rollupLayerBinding  rollup belongs to the receipt's layer
  FAIL  batchStateRoot      batch on chain carries this state root
  FAIL  anchorOnChain       matching anchor exists on the Main Chain
  …
NOT VALID: the chain's batch does not carry the receipt's state root (stateRoot and batchStateRoot)
$ echo $?
1
```

Errors exit 3:

```
$ qorva replay cloister-dev-5
ERROR cloister-dev-5: cloister-dev-5 runs a custom VM; Replay re-executes qledger-v1 rollups only.
$ qorva replay no-such-rollup-xyz
ERROR no-such-rollup-xyz: Rollup "no-such-rollup-xyz" was not found on qorechain-diana. (REST GET /qorechain/rdk/v1/batches/no-such-rollup-xyz?limit=100 failed: 404)
$ qorva replay
qorva: replay needs at least one <rollupId>.
Run "qorva --help" for usage.
```

## GitHub Actions

With `--github`, or automatically when `GITHUB_ACTIONS=true`, `qorva` adds:

- `::error::` annotations for every divergent batch (both roots), every inbox/dataHash
  mismatch, and every skipped batch (`::warning::` with `--allow-skip`);
- a `::notice::` when everything reproduces;
- a Markdown job summary in `$GITHUB_STEP_SUMMARY`: verdict, counts, failing batches, and
  a collapsible per-batch table;
- per-rollup log groups.

```
::notice title=Qorva replay%3A vigil-pay-1::59/59 batch state roots reproduce from the L1 inbox on qorechain-diana.
::error title=Qorva replay%3A veil-pay-1 batch #3 diverges::Chain settled state root 0x658b…d8b0, but re-executing inbox (5,11] gives 0x658b…d8bb. This batch is challengeable.
```

The composite action in [`action/action.yml`](action/action.yml) wraps this:

```yaml
- uses: OWNER/qorva/packages/qorva-cli/action@main
  with:
    rollup-id: my-rollup-1
    fail-on-skip: "true"      # default
    # max-batches: "500"
    # rest-url: https://api-testnet.qore.host
    # qorva-version: "0.1.0"  # run the npm package instead of building from source
```

By default the action builds the CLI from its own checkout, so it always runs the replay
core at the ref you pinned. Outputs: `exit-code` and `report` (path to the JSON report).
A ready-to-copy workflow is in [`docs/ci/qorva-replay.yml`](../../docs/ci/qorva-replay.yml).

## How this differs from the SDK reader

`@qorechain/rdk` ships `fetchQledgerEntries(rest, { from, to, accFrom })`, which reads one
inbox range and checks it against the chain's stored accumulator at `to`. Replaying a whole
rollup with it runs into three problems, which the Qorva replay core avoids:

1. **Posts wrapped in authz `MsgExec` are missed.** The SDK only looks at top-level
   `MsgPostRollupData` messages. Rollups whose sequencer posts through an authz grant lose
   those entries, and the range fails with "inbox entry N was not found". Qorva flattens
   `MsgExec` (recursively) before matching payloads to `rdk_data_posted` events.
2. **Pruned accumulators make old ranges unverifiable.** The chain keeps accumulators only
   for a retention window. Once the one at `to` is pruned, the SDK throws "the chain no
   longer holds the accumulator". Qorva instead recomputes the inbox range hash
   (`inboxRangeHash`) from the entries it read and checks it against the `dataHash` the batch
   itself committed on L1. That commitment is permanent, so batches of any age stay
   verifiable. This is the `RANGE` column, and a mismatch is exit code 2.
3. **Cost.** Each `fetchQledgerEntries` call re-runs the full transaction search for the
   rollup. Qorva reads the whole inbox once, in two indexed queries (posts and deposits),
   then replays every batch from memory. All 114 batches of `setoff-1` take about 36 s, most
   of it network.

The execution side is the SDK's own `executeQledger` and `QledgerLedger`: the same
qledger-v1 rules the chain applies when it judges a fraud proof. Qorva only changes how the
inbox is read and how it is checked.

## Limits

- qledger-v1 rollups only. Rollups that run a custom VM exit 3.
- Replay always starts at genesis, because state is cumulative, so run time grows with the
  rollup's history. `--max N` checks only the first N batches.
- The node must have transaction indexing on and still serve the rollup's posting
  transactions. If it doesn't, the affected batches are reported as skipped (exit 2).
- The replay core reads the inbox through the SDK's `searchTxs`, which stops after 50 pages
  of 100 transactions. A rollup with more than 5,000 posting transactions (on testnet,
  `sealed-scouts-1` has about 18,800) gets its later batches reported as skipped (exit 2),
  and the CLI says why. `--max N` verifies a prefix in the meantime.
- Testnet (`qorechain-diana`) only. The chain id is part of every hash, so pointing `--rest`
  at another chain produces divergences, not a pass.

## License

Apache-2.0
