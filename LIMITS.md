# Limits: what is real, what is local, what has not run yet

Status: 2026-11-30. Network: QoreChain testnet `qorechain-diana` (EVM chain id 9800). Each item says how we know. See [THREAT_MODEL.md](THREAT_MODEL.md) for the security consequences.

## Real: reads live testnet data, nothing simulated

| Feature | Where | Evidence |
|---|---|---|
| **Replay** of any qledger-v1 rollup from its L1 inbox | `/console?view=replay`, `/api/replay`, `npm run qorva:replay -- <rollup>` | Run on 2026-11-30: `veil-pay-1` → `8/8 roots match, 0 diverge`, every range `range ok`; `wicketgate-pay` → `76/76 roots match, 0 diverge`. |
| **Inbox range check**: each batch's range re-hashed with `inboxRangeHash` and compared to the batch's on-chain `dataHash` | `src/lib/replay-engine.ts` | Same runs (`range ok` on every batch). |
| **Settlement receipts**: built from chain state, verified by re-reading chain state, plus a tampered copy that must fail | `/receipt/<rollup>/<batch>`, `/api/receipt` | Uses the SDK's `buildSettlementReceipt` / `verifySettlementReceipt` with a live client. |
| **Watchtower lane 1**: native `x/rdk` + `x/multilayer` receipt check | `/console?view=watchtower`, `/api/sentinel` (`verify-batch`) | `verifyRollupBatchOnChain` |
| **Watchtower lane 2**: `QorvaAnchorVerifier.sol` executing precompiles `0x0A01`/`0x0A02`/`0x0C01` | same | Runs as a **deployless `eth_call`** on `evm-testnet.qore.host`. Nothing is written on chain (see below). |
| **Chain liveness pill** | `/api/pulse` | CometBFT `/status` from `rpc-testnet.qore.host`. Reports `reachable: false` on failure. |

## Local only: runs on your machine, does not post to the chain

- **The local sandbox sequencer at `/console?view=sequencer` (`/api/appchain/rpc`, `src/lib/qorva-appchain-node.ts`) does not post to `x/rdk`.** It is an in-memory qledger-v1 ledger. Its "L1 heights" are a local counter starting at 10,815,600. Its demo accounts use fixed seeds, and all state is lost when the server restarts. It is labelled "Local sequencer" in the UI.
  - Its one live interaction: `qorva_produceAnchoredBatch` sends the batch's ML-DSA-87 anchor signature to precompile `0x0A01` via `eth_call`. The result is shown as `verified`, `rejected`, `unreachable` (with the error) or `not-checked`. A local check is never shown as on-chain.
  - That precompile call proves the signature is valid for the **supplied** public key. It does not show that the key is registered to anyone: the sandbox key is generated per process and never registered.
- **QoreSeal (ML-KEM-1024) demos** generate every recipient key inside the same request, and the API returns the decrypted plaintext so you can see the round trip. This demonstrates the primitive. It does not yet protect data between separate parties.
- **Fraud proofs** are built and checked locally (`buildQledgerFraudProof` + `checkQledgerFraud` in `simulateRdkRollupAndQledgerBatch`). **Qorva has never sent `MsgChallengeBatch`.**
- **Solidity "attestations" and "watchtower alerts"** (`verifyAndAttestAnchor`, `submitWatchtowerAlert`) run inside a simulated `eth_call`. The contract is not deployed and no event is emitted on chain. The returned key is a hash computed in the simulation.

## Not yet run on chain

- **`qorva-l2` has no transactions until it is funded.** On 2026-11-30 `GET /api/testnet` returned `configured: false` and `rollup.exists: false`. The code path (create → bond → deposit → ML-DSA-44 posts → anchored batch → withdrawal) is written in `src/lib/testnet-sequencer.ts`, but it has produced **no tx hashes** yet. Funding needs about 11,054 testnet QOR: stake 10,000 (1% burned), submitter bond 1,000, plus about 54 for deposits and fees (`npm run qorva:operator`).
- Because of that, Qorva has no on-chain ML-DSA-signed batch, withdrawal or settlement receipt of its **own** yet. Every on-chain receipt and replay shown today is of **other teams' rollups** on the testnet.

## In progress at the time of writing

Other work streams are building these. This document has not reviewed them.

- **Rollup CI**: `packages/qorva-cli`. Only `package.json` and `build.mjs` existed when this was written. Its description says it fails the build if a settled state root does not reproduce.
- **Network health board + README badges**: `src/lib/network-health.ts` exists (it replays every qledger-v1 rollup and reports unmeasured values as `null`).
- Step-through **batch debugger**, **PQC hygiene score**, and **fault-injection / watchtower-challenge / ML-KEM sealed-post drills**: not seen in code yet.

## Known limitations

**Replay**
- qledger-v1 only. Custom-VM rollups are refused with a message.
- At most 400 batches per run (`maxBatches`; the API defaults to 200).
- It needs the provider's **tx index** to still serve every post and deposit since genesis. It stops at the first missing entry or inbox gap and reports `skip`.
- Inbox reads go through the SDK's `searchTxs` defaults: at most 50 pages × 100 txs per query, so 5,000 post txs and 5,000 deposit txs per rollup.
- It trusts one REST provider (`api-testnet.qore.host`) for batch views and the tx index. Inbox content is checked against the on-chain `dataHash`, but both come from that provider, and there is no light-client verification.
- A range whose hash does not match `dataHash` is shown (`range BAD` / `inboxVerified: false`) but is **not** counted in the diverged total yet (THREAT_MODEL F1).
- Forked ledgers ("what-if") live in server memory only.
- It also needs the chain to keep listing old batches (for their `stateRoot`/`dataHash`). Testnet params report `finalizedBatchRetentionBlocks` = 432000, yet on 2026-11-30 `veil-pay-1` batch 0 was still listed 732,731 blocks after submission. We have not confirmed what that parameter prunes.

**Watchtower**
- The fleet table's `anchorStatus` column is **not measured**. It is hard-coded: `quill-ledger-1` = unanchored, everything else with a batch = verified (THREAT_MODEL F4). The per-batch audit (the "Audit" action) is measured.
- Any error during a per-batch audit is reported as "unanchored" (THREAT_MODEL F2).
- It detects and does not challenge.

**Testnet sequencer**
- Operator key in `.env.local`, L2 keys in `.qorva/`, both plaintext on one host. The L2 accounts are custodial demo accounts.
- `POST /api/testnet` has only a same-origin check, and the dev server listens on all interfaces. **Use on localhost only.**
- New batches go through the SDK's `planQledgerBatch` and so inherit the authz `MsgExec` reader bug ([docs/upstream/01](docs/upstream/01-fetchQledgerEntries-ignores-authz-MsgExec.md)).
- It refuses to batch when its own Replay shows a divergence or skip. That is safe but stops liveness if the tx index loses history.
- Withdrawal claims depend on the withdrawal list saved in `.qorva/` at batch time.

**General**
- Testnet only. No audit. No rate limiting or authentication on any API route.
- The `/legacy` page is an earlier UI kept in the tree. Its copy was not reviewed for this document.
- `npm test` (8 Vitest tests against the live testnet) was not re-run while writing this document.

## What mainnet would need

1. A third-party audit of Qorva, `QorvaAnchorVerifier.sol` and the integration with `@qorechain/rdk`.
2. Key management: creator/anchor key in an HSM or threshold scheme, separate from the batch-submitting sequencer key (the SDK supports an out-of-band `anchorSignature`), plus a rotation procedure.
3. Non-custodial L2: users hold their own ML-DSA-44 keys and post their own transactions. No server-held L2 seeds.
4. An authenticated control plane. No HTTP endpoint that spends operator funds; at minimum a loopback bind plus a token.
5. Trust-minimised reads: several independent providers, or light-client/proof-verified queries, and Qorva's own archive node with tx indexing so the inbox can always be replayed.
6. A bonded watchtower that **sends** `MsgChallengeBatch` with a qledger fraud proof inside every challenge window, with alerting and redundancy.
7. Real confidentiality: long-lived recipient ML-KEM keys registered on chain (`registerKemKeyMsg` exists in the SDK) and sealed posts that only the intended parties can open.
8. Persistence for withdrawals and forks, rebuildable from the chain.
9. Rate limits, quotas and monitoring on every public route.
10. Fixes for the two SDK reader issues upstream (drafts in `docs/upstream/`), or keep using Qorva's own reader.
