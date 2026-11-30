# Qorva threat model

Status: written 2026-11-30 against the code in this repository and `@qorechain/rdk` 0.9.0, on QoreChain testnet `qorechain-diana` (EVM chain id 9800). Qorva is **testnet software and has not been audited.** This document covers what can go wrong and what stops it. It also lists the risks Qorva does not mitigate. For what is live, local-only or not yet run, see [LIMITS.md](LIMITS.md).

Every mitigation below points at a file and function in this repo or at a QoreChain mechanism. A mitigation that QoreChain enforces is labelled *chain*. A mitigation that Qorva code enforces is labelled with its path.

---

## 1. System under analysis

| Component | Where | What it does | Holds keys? |
|---|---|---|---|
| **Replay** | `src/lib/replay-engine.ts` (`fetchWholeInbox`, `replayRollup`), `/api/replay`, `scripts/replay-rollup.mts` | Reads a qledger-v1 rollup's L1 inbox (posts and deposits) from the REST tx index. Re-executes it with the SDK's `executeQledger`. Checks each batch range against the batch's on-chain `dataHash` (`inboxRangeHash`) and each replayed state root against the settled `stateRoot`. | No |
| **Settlement receipts** | `/api/receipt` (`buildSettlementReceipt`, `verifySettlementReceipt`), `/receipt/[rollup]/[batch]` | Builds a receipt from chain state and verifies it by re-reading rollup, batch, anchor and creator PQC key from the chain. It also verifies a deliberately tampered copy, which must fail. | No |
| **Dual-lane watchtower** | `src/lib/qore-sentinel-engine.ts` (`verifyRollupBatchOnChain`, `fetchLiveSentinelOverview`), `/api/sentinel`, console "Watchtower" view | Lane 1: native receipt verification against `x/rdk` + `x/multilayer`. Lane 2: `QorvaAnchorVerifier.sol` runs through a deployless `eth_call` on the testnet EVM and calls precompiles `0x0A01` (pqcVerify), `0x0A02` (pqcKeyStatus) and `0x0C01` (rlConsensusParams). | No (per-request throwaway ML-KEM keys only) |
| **Testnet sequencer `qorva-l2`** | `src/lib/testnet-sequencer.ts` (`runAction`, `replayOwnLedger`), `/api/testnet`, console "Testnet rollup" view | A real qledger-v1 based rollup: create, bond, deposit, post ML-DSA-44-signed L2 txs, `planQledgerBatch` → `submitBatch({anchor:"require"})`, `executeWithdrawal` with a Merkle proof. **Turned off unless an operator key is in `.env.local`. The rollup does not exist on chain yet (operator unfunded).** | **Yes**: operator mnemonic (env) and two L2 ML-DSA-44 seeds (`.qorva/`) |
| **Local sandbox sequencer** | `src/lib/qorva-appchain-node.ts`, `/api/appchain/rpc`, console "Sequencer" view | An in-memory qledger-v1 ledger for demos. It never posts to `x/rdk`. It sends one batch anchor signature to `0x0A01` through `eth_call`. | Yes, in memory: fixed-seed demo L2 keys and a per-process ML-DSA-87 + ML-KEM key |
| In progress (other work streams) | `packages/qorva-cli` (Rollup CI), `src/lib/network-health.ts` (health board) seen in the tree; batch debugger, PQC hygiene score and fault-injection/challenge/sealed-post drills not reviewed | Not covered by this version of the threat model beyond §7. | — |

## 2. Assets

| # | Asset | Why it matters |
|---|---|---|
| A1 | Operator account key: `QORE_MNEMONIC` / `QORE_OPERATOR_PRIVATE_KEY_HEX` and the ML-DSA-87 key derived from it (`pqcKeypairFromEnv`) | Controls the rollup stake (10,000 QOR on testnet params), the 1,000 QOR submitter bond and the creator anchor key. It can submit batches. |
| A2 | L2 ML-DSA-44 seeds for accounts A/B (`.qorva/testnet-<rollup>.json`) | Control the L2 balances of the demo accounts on `qorva-l2`. |
| A3 | Funds escrowed in the rollup (deposits) and pending withdrawals | Theft or freezing is the main rollup risk. |
| A4 | Integrity of settled state roots and withdrawal roots | Users exit against them. |
| A5 | Integrity of Qorva's verdicts (MATCH/DIVERGE, receipt valid/invalid, anchor verified/rejected/unreachable) | Qorva is a verification tool. A false "verified" is its worst failure mode. |
| A6 | Confidentiality of sealed payloads (QoreSeal envelopes) | Needs to survive "harvest now, decrypt later". |
| A7 | Availability of the inbox data (tx index) and of the Qorva server | Needed to replay, challenge and exit. |

## 3. Actors

| Actor | Trust | Capabilities assumed |
|---|---|---|
| Rollup operator / sequencer (Qorva's own, for `qorva-l2`) | Trusted for liveness, **not** for correctness | Signs and submits batches. Could post a wrong state root. |
| Malicious rollup operator (any rollup Qorva replays or audits) | Untrusted | Settles a wrong root, withholds data, submits unanchored batches, or posts payloads Qorva's reader can't parse. |
| L2 users | Untrusted | Post arbitrary bytes to a based rollup's inbox (including invalid encodings, bad signatures and authz-wrapped posts), deposit and withdraw. |
| Watchtower (Qorva or third party) | Untrusted for liveness. Its correctness can be checked by anyone. | Re-executes and flags. Can challenge in principle (Qorva does not send `MsgChallengeBatch` yet; see LIMITS). |
| L1 validators (QoreChain) | Trusted under QoreChain's honest-majority assumption | Order the inbox, enforce hybrid signatures, anchors, challenge window and slashing. |
| RPC / REST / EVM-RPC provider (`api-testnet.qore.host`, `rpc-testnet.qore.host`, `evm-testnet.qore.host`) | **Trusted by Qorva for reads.** Not verified with light-client proofs. | Could lie, omit, censor or prune. |
| CRQC-equipped attacker ("harvest now, decrypt/forge later") | Adversary of the future | Records traffic and chain data today. Later breaks ECDLP (secp256k1, X25519) with Shor. Grover gives at most a quadratic speed-up against hashes and AES. |
| Network attacker on the Qorva host's LAN | Adversary | Can reach `:3098` if the dev server listens on all interfaces (it does by default; see R3). |
| The Qorva web server itself | Trusted by its own operator. **Not** trusted by judges or users of the verdicts. | Holds A1 and A2 when testnet mode is on. Every verdict it shows can be reproduced from the chain with the CLI scripts. |

## 4. Trust boundaries

```mermaid
flowchart LR
  subgraph Browser["Browser (untrusted input)"]
    UI["Console / receipt pages"]
  end

  subgraph Host["Qorva host (single machine)"]
    API["Next.js API routes<br/>/api/replay /api/receipt /api/sentinel<br/>/api/testnet (POST = spends) /api/appchain/rpc"]
    SEQ["testnet-sequencer.ts"]
    SBX["qorva-appchain-node.ts<br/>(in-memory sandbox)"]
    ENV[(".env.local<br/>operator mnemonic")]
    ST[(".qorva/*.json<br/>L2 ML-DSA-44 seeds, tx log")]
  end

  subgraph Providers["Public endpoints (trusted for reads)"]
    REST["REST / tx index<br/>api-testnet.qore.host"]
    RPC["CometBFT RPC<br/>rpc-testnet.qore.host"]
    EVM["EVM JSON-RPC 9800<br/>evm-testnet.qore.host"]
  end

  subgraph L1["QoreChain qorechain-diana (trust root)"]
    RDK["x/rdk: inbox accumulator,<br/>batches, challenge window,<br/>bond slashing, withdrawals"]
    ML["x/multilayer: ML-DSA-87 anchors"]
    PQC["x/pqc: registered keys<br/>(MsgRegisterPQCKeyV2 + PoP)"]
    PC["EVM precompiles<br/>0x0A01 0x0A02 0x0C01 0x0901"]
  end

  UI -- "TB1: HTTP, same-origin check only on /api/testnet" --> API
  API --> SEQ
  API --> SBX
  SEQ -- "TB2: file read" --> ENV
  SEQ -- "TB2: file read/write" --> ST
  SEQ -- "TB3: hybrid-signed txs (ECDSA + ML-DSA-87)" --> REST
  API -- "TB3: reads (unauthenticated, not light-client verified)" --> REST
  API --> RPC
  API -- "eth_call (no state change)" --> EVM
  REST --- RDK
  REST --- ML
  REST --- PQC
  EVM --- PC
```

- **TB1, browser → API.** All input is untrusted. Rollup ids are checked against `^[a-z0-9][a-z0-9._-]{2,63}$` in `/api/replay` and `/api/receipt`. `/api/testnet` POST checks only `Origin` vs `Host`.
- **TB2, process → secrets on disk.** Secrets are in plaintext files with owner-only permissions. Nothing else protects them.
- **TB3, Qorva → providers.** Qorva treats a provider's answer as chain state. Inbox *content* is bound to on-chain commitments (TB3 is narrowed by the `dataHash` check). Batch views, anchors and PQC key lookups are taken from the same provider.

## 5. Post-quantum building blocks in use

| Purpose | Primitive | Where |
|---|---|---|
| L2 transaction authorization | ML-DSA-44 (FIPS 204, category 2). Signing message is bound to `chainId` + `rollupId` + nonce. | `signQledgerTx` / `verifyQledgerTx` (SDK). Called in `testnet-sequencer.ts` `runAction` and re-checked in `replay-engine.ts` `classify`. The chain re-executes with the same rules for fraud proofs. |
| L1 transaction authorization | Hybrid secp256k1 ECDSA + ML-DSA-87 (category 5) | `rdk.connectTx(signer, { pqcKeypair, includePqcPublicKey })` in `testnet-sequencer.ts` `connect`. *Chain*: since v3.2.3 an account without a registered PQC key may send nothing but the registration (SDK docs for `includePqcPublicKey`). |
| PQC key registration | `MsgRegisterPQCKeyV2` with proof of possession | Sent automatically on the operator's first transaction (`includePqcPublicKey` from `pqcKeypairFromEnv`). |
| Batch / state anchoring | ML-DSA-87 signature by the rollup **creator** over v2 anchor sign bytes (`qorechain-multilayer-anchor-v2`) | `submitBatch(plan.input, { anchor: "require" })` in `runAction("batch")`: refuses to submit unanchored. *Chain*: from v3.2.2 an anchor is verified against the creator's registered key, and "a refused anchor refuses the batch". |
| Receipt verification | Re-reads rollup→layer binding, batch state root, anchor in `x/multilayer`, creator's registered ML-DSA-87 key, chain binding | `verifySettlementReceipt(receipt, { client })` in `/api/receipt` (and on a tampered copy) |
| Inbox integrity | SHA-256 hash-chain accumulator (`inboxAccumulate`) and range hash (`inboxRangeHash`) | `replay-engine.ts` `replayRollup` → `inboxVerified` |
| Withdrawals | Binary Merkle proof against the batch's withdrawals root | `qledgerWithdrawalProof` → `executeWithdrawal` in `runAction("claim")`. *Chain*: paid only after the challenge window. |
| Confidentiality | QoreSeal: ML-KEM-1024 (FIPS 203, category 5) + X25519 + AES-256-GCM (`mode: "hybrid"`), or ML-KEM only (`mode: "mlkem"`) | `seal`/`open` in `qore-sentinel-engine.ts` `runQoreSealWatchtowerWorkflow` and `verifyRollupBatchOnChain`, and in `qorva-appchain-node.ts` (sandbox intents) |
| Fraud proofs | `buildQledgerFraudProof` / `checkQledgerFraud` (hash-based witnesses, no signatures) | Exercised locally in `simulateRdkRollupAndQledgerBatch`. *Chain*: challenge window (testnet `defaultChallengeWindow` = 3600 s, read from params on 2026-11-30), 50% of a slashed submitter bond burned (`QLEDGER_SLASH_BURN_PERCENT`), the rest to the challenger. |

## 6. Threats, mitigations and residual risk (STRIDE)

S = Spoofing, T = Tampering, R = Repudiation, I = Information disclosure, D = Denial of service, E = Elevation of privilege.

| ID | STRIDE | Threat | Mitigation (where) | Residual risk |
|---|---|---|---|---|
| T1 | S | Forge an L2 transfer/withdrawal from someone else's account | ML-DSA-44 signature over a message bound to chain id, rollup id and nonce (`signQledgerTx`/`verifyQledgerTx`). Invalid entries become no-ops in `executeQledger` and are counted as `rejected` in `classify`. | ML-DSA-44 is category 2, the smallest parameter set. It is post-quantum, but has less margin than the ML-DSA-87 used on L1. Key theft (T10) bypasses it. |
| T2 | S | A CRQC recovers the operator's secp256k1 key from its public key and signs L1 txs | Hybrid signing. The chain also requires the ML-DSA-87 half from the registered key (`connect` in `testnet-sequencer.ts`, *chain* PQC enforcement). A CRQC does not yield the mnemonic, so it cannot derive the PQC key (canonical derivation is `shake256("qorechain:pqc:v1\|"+account+"\|"+mnemonic)`, per SDK docs). | Depends on the chain refusing classical-only txs on **every** path. The SDK says both public networks refuse them on the native lane. Qorva has not verified the EVM lane (QoreChain's "EVM authorisation window" is inspected by `inspectPqcIdentityAndEvmWindow` but not analysed here). The ECDSA half adds nothing after Q-Day. |
| T3 | S | Register a PQC key you don't hold, or someone else's key | `MsgRegisterPQCKeyV2` carries a proof of possession (*chain*). Qorva only ever registers the key derived from its own mnemonic. | None specific to Qorva. |
| T4 | S/T | A non-creator, or a forged key, anchors a batch, or a receipt is fabricated | *Chain*: the anchor is verified against the creator's registered ML-DSA-87 key. Qorva: `verifySettlementReceipt` re-reads the anchor and the creator key from chain and does not trust the receipt's fields. `/api/receipt` also verifies a tampered copy, which must come back invalid. | Trusts the REST provider's view of the anchor and key (T12). |
| T5 | T | The operator settles a wrong state root | Replay re-executes every batch and compares roots (`replayRollup` → `match`). *Chain*: anyone can challenge with a qledger fraud proof during the 3600 s window, and the bond is slashed. Qorva's own sequencer refuses to batch if its replay shows any divergence or skip (`replayOwnLedger`). | **Qorva detects but does not challenge**: no `MsgChallengeBatch` is sent today (challenge drill in progress). If no honest party challenges within the window, a wrong root finalizes. The watchtower must be online inside every window. |
| T6 | T | Feed Replay fake inbox content (malicious REST/tx index) so it "reproduces" a wrong root | Each range is hashed with `inboxRangeHash` and compared to the batch's committed `dataHash` (`inboxVerified`). Payloads are matched to the event's SHA-256 `data_hash` and poster (`fetchWholeInbox`). | (a) `dataHash` and `stateRoot` come **from the same provider**. A fully malicious provider could serve a self-consistent fake history; there is no light-client proof. (b) **`inboxVerified === false` is reported but does not count as a failure** in `replayRollup`'s `matched/diverged` totals or in `replayOwnLedger`'s refusal check (see §8, F1). |
| T7 | T | Tamper with a withdrawal (amount/recipient) | Merkle proof against the batch's withdrawals root (`qledgerWithdrawalProof`). *Chain*: paid only for a finalized batch. `runAction("claim")` also refuses non-final batches. | The withdrawal list used to build the proof is stored locally in `.qorva/` at batch time. If it is lost or edited, the claim fails and the chain does not pay; funds stay claimable but Qorva has no code to rebuild the list from Replay. |
| T8 | T | Replay an L2 tx on another rollup or chain | Signing message includes chain id and rollup id. Nonces are per account. | None found. |
| T9 | R | The operator denies having settled a root | ML-DSA-87 anchor by the creator in `x/multilayer`. Every Qorva testnet action is logged with its tx hash (`record` in `testnet-sequencer.ts`). | The local log is a convenience and is not tamper-evident. The chain is the record. |
| T10 | I/E | Theft of the operator mnemonic from `.env.local`, or of L2 seeds from `.qorva/` | Files are git-ignored (`.gitignore`: `.env.*`, `.qorva/`). `.qorva/` is created with mode 700 and files with mode 600 (`saveState`). `scripts/operator-key.mts` writes `.env.local` with mode 600 and never prints the mnemonic. Testnet-only key. | **Plaintext secrets on a single host, no HSM/KMS, no key rotation, no multisig.** Host compromise = full loss of stake, bond and the L2 demo funds. One mnemonic yields both the ECDSA and the ML-DSA-87 key, so stealing it defeats both halves of the hybrid. The L2 demo keys are **custodial** (the server signs for "users" A and B). |
| T11 | E | Anyone who can reach the server makes it spend operator funds via `POST /api/testnet` | The route refuses requests whose `Origin` host differs from `Host`. Actions and account labels are allow-listed (`ACTIONS`, `^[AB]$`). Amounts are validated by `toUqor`. | **No authentication.** A request without an `Origin` header (curl, scripts) passes the check; this was confirmed on 2026-11-30 against the running dev server: it got past the check and was refused only for an unknown action. `next dev -p 3098` listens on all interfaces (`*:3098`). If testnet mode is on, anyone on the network can create/bond/deposit/post/batch/claim with the operator's funds. **Run it only on localhost and never expose it.** See §8, F3. |
| T12 | S/T | A REST/RPC/EVM-RPC provider lies about chain state (batches, anchors, PQC keys, precompile results) | Hard-coded official testnet endpoints (`QORE_TESTNET_ENDPOINTS`). Inbox content is cross-checked against `dataHash`. Precompile results are reported as `verified`/`rejected`/`unreachable`/`not-checked`, and a local check is never reported as on-chain (`produceAnchoredBatch` in `qorva-appchain-node.ts`). | Single provider, TLS-authenticated only. No multi-provider quorum or light-client verification. Verdicts are only as honest as the provider. |
| T13 | I | Harvest-now-decrypt-later on sealed payloads | QoreSeal ML-KEM-1024 (+ X25519 in hybrid mode) + AES-256-GCM. The envelope purpose and chain id are bound in `seal`/`open`. | In the current code every recipient key is generated **inside the same request** and the API returns the plaintext (`decryptedByOperator`/`decryptedByAuditor` in `runQoreSealWatchtowerWorkflow`). In `verifyRollupBatchOnChain` the auditor secret key is discarded, so nobody can open that alert. This shows the cryptography works; it does not provide confidentiality between real parties yet (sealed-post drill in progress). |
| T14 | I | Data posted in the clear on L1 (L2 tx payloads, amounts, account ids) | None. qledger-v1 inbox data is public by design. | Everything posted to `qorva-l2` is public forever. |
| T15 | D | A based-rollup user posts via authz `MsgExec`, and SDK-based tooling can no longer read the range | Qorva's own reader flattens `MsgExec` (`fetchWholeInbox`), so Replay is unaffected. | **Qorva's sequencer batches with the SDK's `planQledgerBatch`, which calls the affected `fetchQledgerEntries`.** One authz-wrapped post in `qorva-l2`'s unconsumed range would block every new batch (liveness), assuming the rollup accepts posts from other accounts (based sequencing). Reproduced on `wicketgate-pay` ([upstream draft](docs/upstream/01-fetchQledgerEntries-ignores-authz-MsgExec.md)). |
| T16 | D | Old inbox ranges become unreadable (posted-data records pruned after 648,000 blocks) | Replay walks from genesis and verifies each range against the batch's own `dataHash`, so it does not need retained accumulators ([upstream draft](docs/upstream/02-fetchQledgerEntries-needs-retained-accumulator.md)). | Replay still needs the **block/tx history** to be served by the provider's tx index. If a provider prunes blocks, Replay emits `skip` and cannot finish. `replayOwnLedger` then refuses to sequence. `searchTxs` reads at most 50 pages × 100 txs per query (SDK default). |
| T17 | D | Resource exhaustion of the Qorva server or upstream endpoints | `/api/replay` caps at 400 batches. `/api/sentinel` overview is cached for 15 s and its fetches share one in-flight request. `serial()` runs one testnet action at a time. | No rate limiting, auth or per-client quota. Every `/api/replay` request reads the whole inbox. Fine on localhost, not acceptable for a public deployment. |
| T18 | D | Precompile unavailable (`0x0A01`/`0x0A02`/`0x0C01` not active, EVM RPC down) | Failures are reported as `unreachable` with the error, never as verified (`produceAnchoredBatch`). Lane 1 (native receipt) doesn't depend on the EVM. | `verifyRollupBatchOnChain` reports **any** failure in its main path as "no ML-DSA-87 anchor" (see §8, F2). A transient error can show as a CRITICAL unanchored alert. |
| T19 | T | A wrong verdict in the UI | Verdicts come from re-execution or chain reads. Network-health code (in progress) states unmeasured values are `null`. | The watchtower fleet table's `anchorStatus` is **not measured** (see §8, F4). |
| T20 | E | Injection through the rollup id into tx-index queries | The id regex in `/api/replay` and `/api/receipt` excludes quotes. | `scripts/replay-rollup.mts` and the SDK's `fetchQledgerEntries` interpolate the id into the query unescaped. This is local CLI input only. |

## 7. Qorva-specific risks, stated plainly

1. **Operator mnemonic in `.env.local` on one host.** The rollup creator key, the hybrid L1 key and the anchor key all come from one secret on one disk. There is no hardware key, threshold signing or rotation procedure. Acceptable for testnet only.
2. **L2 demo keys are custodial.** `.qorva/testnet-qorva-l2.json` holds the ML-DSA-44 seeds of accounts A and B in plaintext JSON (mode 600). Anyone with that file controls those L2 balances. Real users would keep their own keys and post their own transactions.
3. **The POST control API is a localhost tool.** It has a same-origin check and no authentication, and the default dev server binds to all interfaces. It must not be exposed publicly. Treat a public deployment of `/api/testnet` with testnet mode on as a key compromise.
4. **Replay trusts the provider for inbox content and batch views.** It verifies inbox content against the on-chain `dataHash` and re-derives every state root. Both commitments still come from the same REST endpoint, and there is no light-client verification.
5. **Classical ECDSA half of hybrid signing.** It protects against a flaw in ML-DSA today and adds nothing once secp256k1 falls. Post-Q-Day security rests entirely on ML-DSA-87 and on the chain refusing classical-only txs everywhere.
6. **Precompile availability.** The EVM lane depends on QoreChain keeping `0x0A01`/`0x0A02`/`0x0C01` active and on `evm-testnet.qore.host` being up. All lane-2 calls are `eth_call` through a deployless runner, so **nothing is written on chain**. The contract's `verifyAndAttestAnchor` and `submitWatchtowerAlert` store data only inside the simulated call.
7. **Sandbox keys are predictable.** The in-memory sandbox (`qorva-appchain-node.ts`) derives its demo L2 accounts from fixed seeds (`new Uint8Array(32).fill(0x11)`, …). It never touches `x/rdk`, so this is harmless, and it must never be reused for real funds.
8. **Testnet only.** Parameters (stake 10,000 QOR, bond 1,000 QOR, challenge window 3600 s, retention 648,000 blocks) are testnet values read on 2026-11-30.
9. **No audit.** None of Qorva, `QorvaAnchorVerifier.sol` or the dependency set has been reviewed by a third party.

## 8. Issues found while writing this document

Status on 2026-11-30: F1 to F4 are fixed in the code (see the Status column); F5 is open.

| # | Issue | Where | Suggested fix | Status |
|---|---|---|---|---|
| F1 | A range whose recomputed `inboxRangeHash` differs from the on-chain `dataHash` is emitted as `inboxVerified: false`, but the batch still counts as `matched` when its root matches. `replayOwnLedger` therefore does not refuse to sequence on a bad range. | `src/lib/replay-engine.ts` `replayRollup`; `src/lib/testnet-sequencer.ts` `replayOwnLedger` | Count `inboxVerified === false` as a failure (separate counter in `done`), and refuse in `replayOwnLedger`. | **Fixed.** A root only counts as reproduced when its range also verifies (`replayRollup`), so `replayOwnLedger` refuses a bad range. |
| F2 | Every exception in the main path of `verifyRollupBatchOnChain` is reported as "unanchored batch" with a CRITICAL note, including network errors and EVM-RPC failures. If the requested `batchIndex` does not exist, it silently audits the latest batch instead. | `src/lib/qore-sentinel-engine.ts` `verifyRollupBatchOnChain` | Distinguish "no anchor on chain" (receipt build says so) from "check failed", the same way `onChainStatus` does. Throw if the requested batch is absent. | **Fixed.** Only a missing anchor is reported as unanchored; other errors are thrown. A missing batch index is an error. |
| F3 | `POST /api/testnet` accepts requests with no `Origin` header, and the dev server listens on `*:3098`. | `src/app/api/testnet/route.ts`; `package.json` `dev`/`start` | Bind to `127.0.0.1` (`next dev -H 127.0.0.1 -p 3098`). Also require a random per-boot token or refuse when `Origin` is absent. | **Fixed.** `dev` and `start` bind to 127.0.0.1; the route requires a localhost host and a same-origin `Origin`. A per-boot token is not added yet. |
| F4 | `fetchLiveSentinelOverview` sets `anchorStatus = "unanchored"` for `quill-ledger-1` and `"verified"` for every other rollup with a batch, **without checking**. The fleet table and the hero "Anchors verified" count show this value. | `src/lib/qore-sentinel-engine.ts` (`anchorStatus` assignment in the rollup map); `src/components/fleet-table.tsx`; `src/components/heroes/hero-1-field.tsx` | Read the latest batch's anchor (e.g. `buildSettlementReceipt` or `getAnchors`), or label the column "not checked" until it is measured. | **Fixed.** `anchorStatus` is measured against the latest x/multilayer anchor; lookup failures show "unknown". |
| F5 | The withdrawal list for claims exists only in `.qorva/` and cannot be rebuilt. | `src/lib/testnet-sequencer.ts` `runAction("batch"/"claim")` | Rebuild withdrawals from the replayed batch (re-execution yields them) when the local record is missing. | Open. |

## 9. Quantum timeline

- **FIPS 203 (ML-KEM)** and **FIPS 204 (ML-DSA)** were published by NIST as final standards in August 2024 (together with FIPS 205, SLH-DSA). Qorva uses ML-DSA-44 (category 2) for L2 txs, ML-DSA-87 (category 5) for L1 hybrid signing and anchors, and ML-KEM-1024 (category 5) for sealing.
- **NIST IR 8547**, *Transition to Post-Quantum Cryptography Standards* (initial public draft, November 2024), proposes deprecating quantum-vulnerable public-key algorithms (RSA, ECDSA, EdDSA, (EC)DH) at the 112-bit security level after **2030**, and disallowing them entirely after **2035**. [Check the final text for current dates before citing.]
- Implications for Qorva:
  - **Harvest now, decrypt later** applies today to anything encrypted only with X25519/ECDH. That is why sealing uses ML-KEM-1024, with X25519 kept only as a hybrid second layer. Plaintext posted to the L1 inbox (T14) has no protection at all.
  - **Forge later** applies to anything whose validity is checked only classically after Q-Day. Signatures already final on chain are protected by consensus history. Live keys are protected because the chain requires the ML-DSA-87 half. Every public key Qorva exposes on chain (secp256k1, ML-DSA-87, ML-DSA-44) is assumed harvested.
  - Hash-based parts (SHA-256 inbox accumulator, Merkle withdrawal proofs, fraud-proof witnesses) need no migration. Grover gives only a quadratic speed-up.

## 10. Out of scope

QoreChain consensus and validator security; the correctness of `@qorechain/*` packages beyond the two reader bugs we reproduced; browser and OS security of the host; the in-progress features listed in §1 beyond the notes above; economic attacks on QOR.
