# Qorva — rollup devtools for QoreChain

[![Built on QoreChain](https://build.qorechain.io/badge/qorva.svg)](https://build.qorechain.io/p/qorva)

**Replay any QoreChain rollup from its L1 inbox, check every state root and ML-DSA-87 anchor against the chain, and fail CI the moment a root diverges.**

Qorva is an entry in the QoreChain Developer Fest *Build Before Q-Day*, Protocol Builders category. It targets `qorechain-diana` (EVM chain id 9800). An optimistic rollup is only as safe as the people who re-execute it. Qorva makes re-execution something any developer, judge or CI job can do in one command.

## What it does

| Tool | Where | What it proves |
|---|---|---|
| **Replay** | `/console?view=replay`, `npx qorva replay <id>` | Forks a qledger-v1 rollup from its L1 inbox, checks each batch's inbox range against the `dataHash` it committed, then re-executes the batch and compares state roots. |
| **Network health board** | `/network` | Every rollup on the testnet replayed continuously. At the last sweep, 2,011 batches were reproduced, **0 diverged**, and 15 of 17 qledger rollups were fully reproduced. |
| **Rollup CI** | [`packages/qorva-cli`](packages/qorva-cli), [`docs/ROLLUP_CI.md`](docs/ROLLUP_CI.md) | A GitHub Action plus CLI that replays your rollup on every push and exits non-zero on any divergence or `dataHash` mismatch. |
| **Settlement receipts** | `/receipt/<rollup>/<batch>`, `/receipt` | Builds and verifies a post-quantum settlement receipt against live chain state (6 checks), and shows that a copy with one hex digit changed is rejected. You can also paste a receipt to verify it. |
| **Verified badges** | `/badge/<rollup>.svg`, `/badge/<rollup>.svg?type=receipt`, `/badge/<rollup>.json` | README badges that are re-checked against the chain, plus a shields.io endpoint. |
| **PQC hygiene score** | `/console?view=hygiene` | 9 evidence-backed checks per rollup, each with its REST URL or `eth_call` calldata so anyone can re-run it: ML-DSA-87 key, possession proven (0x0A02), hybrid-signed settlement, anchor coverage, receipts, v2 sign bytes, ML-KEM-1024 key, PQ-sound proof system, replay. |
| **Batch debugger** | `/console?view=debugger` | Steps through a batch one inbox entry at a time, showing the state diff and why an entry was a no-op. |
| **Watchtower** | `/console?view=watchtower`, `/#fleet` | A two-lane audit: the native x/multilayer receipt and ML-DSA-87 inside the EVM via 0x0A01 must agree. |
| **qorva-l2 testnet rollup** | `/console?view=testnet`, `npm run qorva:demo` | Qorva's own qledger-v1 rollup: deposits, ML-DSA-44 L2 transactions, batches anchored with ML-DSA-87, a withdrawal claimed with a Merkle proof, a fault-injection drill with a watchtower challenge, and ML-KEM-1024 sealed data. **Pending funding:** see [EVIDENCE.md](EVIDENCE.md). |

Every number on the site is read from the chain when the page loads. When a value hasn't been measured, the UI shows "—" instead of an estimate.

## Upstream findings

While building Replay we found two problems in the official `@qorechain/rdk` 0.9.0 inbox reader. Both reproduce on the live testnet, and Qorva works around both:

1. Posts wrapped in authz `MsgExec` are not matched (`wicketgate-pay`, entry 43). This also blocks `planQledgerBatch`. See [docs/upstream/01](docs/upstream/01-fetchQledgerEntries-ignores-authz-MsgExec.md).
2. Old ranges can't be re-read once the chain prunes their accumulator (`veil-pay-1`). Checking each range against the batch's committed `dataHash` solves it. See [docs/upstream/02](docs/upstream/02-fetchQledgerEntries-needs-retained-accumulator.md).

## Quickstart

```bash
npm install
npm run dev                              # http://localhost:3098 (bound to 127.0.0.1)
npm test                                 # vitest suite, runs against the live testnet

npm run qorva:replay -- setoff-1         # replay a rollup from the repo
npm run qorva:cli:build && node packages/qorva-cli/dist/cli.js replay setoff-1 vigil-pay-1
```

### Running qorva-l2 on the testnet

```bash
npm run qorva:operator -- --new    # writes a testnet-only key to .env.local (never printed); prints the qor1 address
npm run qorva:watcher -- --new     # a second key for the watchtower challenge
npm run qorva:demo -- --dry-run    # the plan, live params, and what is still unfunded
npm run qorva:demo                 # the full run, resumable; about 70 min including the 1-hour challenge window
npm run qorva:evidence             # regenerates EVIDENCE.md from the transaction log
```

The operator needs about 11,050 QOR: a 10,000 rollup stake (1% burned), a 1,000 submitter bond, deposits and fees. The watchtower needs about 5 QOR.

## Documents

- [EVIDENCE.md](EVIDENCE.md): tx hashes for every requirement. Generated, never written by hand.
- [THREAT_MODEL.md](THREAT_MODEL.md): assets, actors, trust boundaries, STRIDE table and residual risks.
- [LIMITS.md](LIMITS.md): what is real, what is local, and what hasn't run yet.
- [AI_USAGE.md](AI_USAGE.md): how AI was used in building Qorva.

## Built with

`@qorechain/rdk`, `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qoreseal`, `@qorechain/pqc` · Next.js 15 · NIST FIPS 203 (ML-KEM) and FIPS 204 (ML-DSA).

Licensed under Apache-2.0.
