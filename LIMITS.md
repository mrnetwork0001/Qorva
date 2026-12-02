# Limits: what is real, what is local, what has not run yet

Status: 2026-11-30. Network: QoreChain testnet `qorechain-diana` (EVM chain id 9800). Each item says how we know. See [THREAT_MODEL.md](THREAT_MODEL.md) for the security consequences.

## Real: reads live testnet data, nothing simulated

| Feature | Where | Evidence |
|---|---|---|
| **Replay** of any qledger-v1 rollup from its L1 inbox | `/console?view=replay`, `/api/replay`, `npm run qorva:replay -- <rollup>` | Run on 2026-11-30: `veil-pay-1` → `8/8 roots match, 0 diverge`, every range `range ok`; `wicketgate-pay` → `76/76 roots match, 0 diverge`. |
| **Inbox range check**: each batch's range re-hashed with `inboxRangeHash` and compared to the batch's on-chain `dataHash` | `src/lib/replay-engine.ts` | Same runs (`range ok` on every batch). |
| **Settlement receipts**: built from chain state, verified by re-reading chain state, plus a tampered copy that must fail | `/receipt/<rollup>/<batch>`, `/api/receipt` | Uses the SDK's `buildSettlementReceipt` / `verifySettlementReceipt` with a live client. |
| **Watchtower lane 1**: native `x/rdk` + `x/multilayer` receipt check | `/console?view=watchtower`, `/api/sentinel` (`verify-batch`) | `verifyRollupBatchOnChain` |
| **Watchtower lane 2**: `QorvaAnchorVerifier.sol` executing precompiles `0x0A01`/`0x0A02`/`0x0C01` | same | Runs as a **deployless `eth_call`** on `evm-testnet.qore.host`; the app's per-visit verdicts are not written on chain (see below). A deployed copy at `0xe6d50ee848f2b11d56962365b9d2e95788b8f21f` holds one real attestation (setoff-1 batch 113, 2026-12-02). |
| **Chain liveness pill** | `/api/pulse` | CometBFT `/status` from `rpc-testnet.qore.host`. Reports `reachable: false` on failure. |

## Local only: runs on your machine, does not post to the chain

- **The local sandbox sequencer at `/console?view=sequencer` (`/api/appchain/rpc`, `src/lib/qorva-appchain-node.ts`) does not post to `x/rdk`.** It is an in-memory qledger-v1 ledger. Its "L1 heights" are a local counter starting at 10,815,600. Its demo accounts use fixed seeds, and all state is lost when the server restarts. It is labelled "Local sequencer" in the UI.
  - Its one live interaction: `qorva_produceAnchoredBatch` sends the batch's ML-DSA-87 anchor signature to precompile `0x0A01` via `eth_call`. The result is shown as `verified`, `rejected`, `unreachable` (with the error) or `not-checked`. A local check is never shown as on-chain.
  - That precompile call proves the signature is valid for the **supplied** public key. It does not show that the key is registered to anyone: the sandbox key is generated per process and never registered.
- **QoreSeal (ML-KEM-1024) demos** generate every recipient key inside the same request, and the API returns the decrypted plaintext so you can see the round trip. This demonstrates the primitive. It does not yet protect data between separate parties.
- **Fraud proofs** are built and checked locally (`buildQledgerFraudProof` + `checkQledgerFraud` in `simulateRdkRollupAndQledgerBatch`). **Qorva has never sent `MsgChallengeBatch`.**
- **Solidity "attestations" and "watchtower alerts"** (`verifyAndAttestAnchor`, `submitWatchtowerAlert`) run inside a simulated `eth_call` in the app, so the app's own calls write nothing and emit no event. Separately, `npm run qorva:deploy-verifier` deployed the contract at `0xe6d50ee848f2b11d56962365b9d2e95788b8f21f` and recorded one real attestation (setoff-1 batch 113, `BatchAnchorVerified` emitted, block 11,146,687); `submitWatchtowerAlert` has not been sent on chain.

## Not yet run on chain

- **Qorva's own watchtower challenge has not been sent.** The fault-injection drill ran on 2026-12-01 (batch 1, false root, block 11,110,356), but an independent watcher challenged it one block later and the chain upheld that challenge, so Qorva's `challenge` found the batch already rejected. Qorva detected it and alerted Telegram 10 s later. Everything else on qorva-l2 is on chain since 2026-11-30: creation, bond, two deposits, an ML-DSA-44 L2 transfer, two withdrawals, batch 0 anchored with ML-DSA-87 (block 11,040,338), both withdrawals claimed with Merkle proofs, ML-KEM-1024 keys and a sealed manifest. Its settlement receipt verifies (`/receipt/qorva-l2/0`). Every hash is in [EVIDENCE.md](EVIDENCE.md).
- **Qorva itself has never sent `MsgChallengeBatch`.** The challenge path is built and checked against real batches.

## Built since the first draft

- **Rollup CI** (`packages/qorva-cli`): CLI and GitHub Action, tested against live testnet. Not published to npm; the action builds from source.
- **Network health board and badges** (`src/lib/network-health.ts`, `/network`, `/badge/<id>.svg`).
- **Batch debugger** (`src/lib/batch-debugger.ts`), **PQC hygiene score** (`src/lib/pqc-hygiene.ts`), and the **fault-injection, watchtower-challenge and ML-KEM sealed-post drills** (`src/lib/testnet-sequencer.ts`, `src/lib/watchtower.ts`). The fault-injection drill ran on chain on 2026-12-01 (answered by an independent watcher); the ML-KEM-1024 sealed-post drill ran on 2026-11-30.

## Known limitations

**Replay**
- qledger-v1 only. Custom-VM rollups are refused with a message.
- At most 400 batches per run in the console and API (`maxBatches`; the API defaults to 200). The CLI and the health board replay up to 5,000.
- It needs the provider's **tx index** to still serve every post and deposit since genesis. It stops at the first missing entry or inbox gap and reports `skip`.
- Inbox reads go through the SDK's `searchTxs` with up to 1,000 pages × 100 txs per query, so 100,000 post txs and 100,000 deposit txs per rollup (the busiest testnet rollup has about 18,800).
- It trusts one REST provider (`api-testnet.qore.host`) for batch views and the tx index. Inbox content is checked against the on-chain `dataHash`, but both come from that provider, and there is no light-client verification.
- A range whose hash does not match `dataHash` is shown (`range BAD` / `inboxVerified: false`) and counts as a divergence, so the sequencer refuses to build on it (fixed after THREAT_MODEL F1).
- Forked ledgers ("what-if") live in server memory only.
- It also needs the chain to keep listing old batches (for their `stateRoot`/`dataHash`). Testnet params report `finalizedBatchRetentionBlocks` = 432000, yet on 2026-11-30 `veil-pay-1` batch 0 was still listed 732,731 blocks after submission. We have not confirmed what that parameter prunes.

**Watchtower**
- The fleet table's `anchorStatus` is measured: the latest batch counts as anchored only when the chain's latest x/multilayer anchor carries its exact state root; a failed lookup shows "unknown" (fixed after THREAT_MODEL F4).
- Only a missing anchor is reported as "unanchored"; network and RPC errors surface as errors (fixed after THREAT_MODEL F2).
- The public watchtower detects and does not challenge. The challenge path exists for qorva-l2's own drill and has not been sent on chain yet.

**Testnet sequencer**
- Operator key in `.env.local`, L2 keys in `.qorva/`, both plaintext on one host. The L2 accounts are custodial demo accounts.
- `POST /api/testnet` only answers on a localhost host header and with a same-origin `Origin` header, and both `npm run dev` and `npm start` bind to 127.0.0.1. Headers can be forged by a local non-browser client, so this protects against other websites and the network, not against software already running on the operator's machine.
- New batches go through the SDK's `planQledgerBatch` and so inherit the authz `MsgExec` reader bug ([docs/upstream/01](docs/upstream/01-fetchQledgerEntries-ignores-authz-MsgExec.md)).
- It refuses to batch when its own Replay shows a divergence or skip. That is safe but stops liveness if the tx index loses history.
- Withdrawal claims depend on the withdrawal list saved in `.qorva/` at batch time.

**General**
- Testnet only. No audit. No rate limiting or authentication on any API route.
- The `/legacy` page is an earlier UI kept in the tree. Its copy was not reviewed for this document.
- `npm test`: 28 of 28 Vitest tests passed on 2026-11-30 (4 files; several read the live testnet).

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
