# Qorva

**Replay any QoreChain rollup from its L1 inbox, check every state root and ML-DSA-87 anchor against the chain, and fail CI the moment a root diverges.**

An optimistic rollup is only safe if somebody re-executes it inside the challenge window. Qorva is developer tooling that makes that somebody anyone: a judge in a browser, a developer at a terminal, or a continuous integration (CI) job. It reads a qledger-v1 rollup's posts and deposits straight from QoreChain's main chain (L1, where the layer-2 or L2 rollups settle), checks each batch's inbox range against the `dataHash` the batch committed on chain, re-runs it with the same rules the chain uses to judge fraud proofs, and compares the result with the state root the sequencer settled. Everything is measured in one number: **settled batches reproduced vs diverged, across every qledger-v1 rollup on the testnet.**

On the network health board generated **2026-12-02 at 10:19 UTC**, that number was **4,484 reproduced, 0 diverged**, across 21 qledger-v1 rollups on `qorechain-diana`. A separate full CLI replay of the busiest rollup, `sealed-scouts-1`, reproduced all 2,950 of its batches on 2026-11-30 (details and caveats in [The number](#the-number)).

Built for the QoreChain Developer Fest *Build Before Q-Day*, Protocol Builders category · **Testnet only, not audited** · App: **[qorva.dev](https://qorva.dev)** · Demo video: **[youtube.com/watch?v=cF-7LCt3Rq0](https://www.youtube.com/watch?v=cF-7LCt3Rq0)** (2:43) · Code: [github.com/mrnetwork0001/Qorva](https://github.com/mrnetwork0001/Qorva)

**Judges, start here:** open [qorva.dev/network](https://qorva.dev/network) (every rollup on the testnet, re-executed) and then [qorva.dev/receipt/setoff-1/113](https://qorva.dev/receipt/setoff-1/113) (a post-quantum settlement receipt verified live, plus a tampered copy that fails). Neither needs a wallet or a login. It also runs locally in two commands (see [Run it locally](#run-it-locally)). The documentation lives at `/docs` in the app.

---

## Four tools, no wallet or login needed

| Tool | What it is | Try it without a wallet |
| --- | --- | --- |
| **Replay** | Forks a qledger-v1 rollup into a local ledger. It reads the rollup's whole L1 inbox in two indexed queries (posts and deposits), checks each batch's range with `inboxRangeHash` against the batch's on-chain `dataHash`, re-executes it with the SDK's `executeQledger`, and streams one result per batch as newline-delimited JSON (NDJSON). A root only counts as reproduced if its range check also passed. `veil-pay-1` replays 8/8 in under a second. | `/console?view=replay&rollup=veil-pay-1` starts at once. Terminal: `npm run qorva:replay -- veil-pay-1`. |
| **Verify** | Builds a v2 **settlement receipt** for any anchored batch from chain state and verifies it by re-reading the chain: six checks (rollup-to-layer binding, batch state root, anchor on the Main Chain, creator key from chain, ML-DSA-87 signature, chain binding). ML-DSA is NIST's post-quantum signature standard (FIPS 204). The same receipt with one hex digit of the state root changed is verified next to it. *Flip one digit and five of the six checks fail.* You can also paste a receipt someone sent you. The page then re-checks the ML-DSA-87 signature **in your browser** with QoreChain's own `@qorechain/pqc`, using the creator key read straight from QoreChain, so no Qorva server is involved. `npm run qorva:crosscheck` runs Qorva's verifier, QoreChain's official CLI (`qorollup receipt --verify`, from `@qorechain/rdk-cli`) and `@qorechain/pqc` on the same batches and fails if they disagree; CI runs it. | `/receipt/setoff-1/113`, or paste one at `/receipt`. |
| **Watch** | The **network health board** replays every qledger-v1 rollup on the testnet and checks the latest batch's receipt, then serves **README badges** that are re-checked against the chain (an SVG and a shields.io endpoint). | `/network`, `/badge/setoff-1.svg`, `/badge/setoff-1.svg?type=receipt`, `/badge/setoff-1.json` |
| **Gate** | **Rollup CI.** The `qorva` CLI bundles the same replay core and exits non-zero on any divergence (1), range mismatch or skipped batch (2), or error (3). A composite GitHub Action wraps it and writes annotations and a job summary. Qorva runs it on itself in `.github/workflows/qorva-self-check.yml`. | `npm run qorva:cli:build` then `node packages/qorva-cli/dist/cli.js replay setoff-1`. Guide: [docs/ROLLUP_CI.md](docs/ROLLUP_CI.md). |

### More to explore (no wallet needed)

| Feature | What it is | Where |
| --- | --- | --- |
| **Batch debugger** | Steps through one settled batch entry by entry. The parent state is rebuilt by re-executing every earlier batch; each entry shows its state diff, and every no-op gets one of 16 reasons (bad ML-DSA-44 signature, nonce mismatch, wrong chain or rollup binding, and so on). The reason is shown only when it agrees with what execution actually did, otherwise "not determined". Batch 3 of `veil-pay-1` has 6 entries: one transfer and five undecodable payloads. | `/console?view=debugger&rollup=veil-pay-1&batch=3` |
| **PQC hygiene score** | A 0 to 100 grade of each rollup's post-quantum cryptography (PQC) posture from 9 checks, each with the REST URL or `eth_call` calldata that produced it so anyone can re-run it. Weights: ML-DSA-87 creator key 15, proof of possession via `0x0A02` 10, hybrid-signed settlement 10, anchor coverage 20, receipts verify 15, v2 sign bytes 5, ML-KEM-1024 key 5, post-quantum-sound settlement 12, replay 8. A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60. Facts that can't be read are "unknown", never scored as a fail. | `/console?view=hygiene`, `/api/pqc-hygiene` |
| **Dual-lane watchtower** | Audits one anchored batch two ways that must agree. Lane 1: the native `x/rdk` + `x/multilayer` receipt. Lane 2: `contracts/QorvaAnchorVerifier.sol` run inside the testnet EVM through a deployless `eth_call`, calling precompiles `0x0A01` (pqcVerify), `0x0A02` (pqcKeyStatus) and `0x0C01` (PRISM consensus params). The fleet table measures each rollup's latest anchor against its latest batch. | `/console?view=watchtower`, `/#fleet` |
| **qorva-l2 testnet rollup** | Qorva's own qledger-v1 rollup: deposits, ML-DSA-44 L2 transactions, batches anchored with ML-DSA-87, withdrawals claimed with a Merkle proof, a fault-injection drill answered by a watchtower challenge from a second account, and ML-KEM-1024 sealed posts (ML-KEM is NIST's post-quantum key-encapsulation standard, FIPS 203). **Live on testnet since 2026-11-30**: created, bonded, two deposits, an L2 transfer, two withdrawals, batch 0 anchored with ML-DSA-87 and both withdrawals claimed after the window; its settlement receipt verifies, and a manifest sealed with ML-KEM-1024 opened for both recipients. Then the fault-injection drill ran on 2026-12-01: batch 1 with a deliberately false root (block 11,110,356, [`38B31AEF…7DF1DD`](https://explore.qore.network/tx/38B31AEF9F2348C40E21ADC1C4039DEAE47D7B0E3F57A58EC75C8AF7257DF1DD?network=testnet)) was challenged **one block later by an independent watcher** (block 11,110,357, [`6B8154A4…7EC954`](https://explore.qore.network/tx/6B8154A4D27E7FEAB0D73DBC6BE525B81110BBD45D76F57C6BC51AE86C7EC954?network=testnet)), the chain upheld it and slashed the 1,000 QOR bond, and Qorva's alert worker sent a CRITICAL Telegram alert 10 s later. Qorva's own watchtower was too slow to be the challenger. See [qorva-l2's first batch](#qorva-l2s-first-batch-on-chain). | `/console?view=testnet`, `/receipt/qorva-l2/0` |
| **What-if on a fork** | Forks any qledger-v1 rollup at a batch, adds hypothetical entries (deposits to any account, transfers and withdrawals from deterministic simulation accounts, real next-range payloads reordered or dropped) and shows the exact state root, withdrawals root, balance diffs and no-op reasons before anything is posted. Qorva never signs for a real account. Scenarios are shareable links. | `/console?view=whatif`, `POST /api/whatif` |
| **Reliability scorecard** | Batch cadence, submission-to-anchor latency, finality (including batches removed by upheld fraud proofs), challenge-window coverage and liveness for every rollup, each with its REST or tx-index source, combined into a transparent 0 to 100 score. | `/console?view=reliability`, `/api/reliability` |
| **Exit assistant** | Finds every withdrawal owed to an address across all qledger-v1 rollups (pending with time left, claimable, or claimed via `rdk_withdrawal_executed` events), builds the Merkle proof and an unsigned `MsgExecuteWithdrawal`, and refuses non-final, already-paid or foreign withdrawals. On 2026-11-30 it found 29 finalized withdrawals nobody had claimed. Claiming signs in QoreX 1.2.6 or extension 0.4.6. | `/console?view=exits`, `/api/exits?address=` |
| **Post-quantum inbox** | Messages sealed with ML-KEM-1024 **in the sender's browser** (the SDK's `QPRV` envelope, byte-identical to `sealEnvelope`), posted to `qorva-l2` with QoreX, and opened by the recipient in the browser with the key file from My account. The server never sees the text. About 0.08 QOR per short message. | `/console?view=inbox` |
| **Alerts** | A worker watches every rollup and sends one alert per chain fact: replay divergence, a batch without a matching ML-DSA-87 anchor, an invalid receipt, an open challenge window, a rollup gone quiet, an upheld fraud proof. Delivered to Telegram (`/watch`, `/mute`) or to your HTTPS webhook, signed `X-Qorva-Signature: t=…,v1=HMAC-SHA256`; private and redirecting targets are refused. Its first run on 2026-11-30 read 22 rollups and flagged two unanchored batches. Deploy kit for a VPS (Docker or systemd, Caddy) in [deploy/](deploy/README.md). | `/alerts`, `npm run qorva:alerts -- --once --dry-run` |
| **Bounty hunter and leaderboard** | `/bounties` reads every upheld fraud challenge on QoreChain from chain events: on 2026-11-30, 40 challenges across 13 rollups, 40,000 QOR slashed, 20,000 QOR paid to 12 challengers. The hunter worker replays every open batch and challenges only when the SDK's fraud check proves it (`isFraud`), with an hourly cap, a balance floor, a lock file and an attempt journal so a restart never double-sends. It uses its own key and runs dry unless `HUNTER_LIVE=1`. Its dry run checked 186 batches and found no fraud. | `/bounties`, `/api/bounties`, `npm run qorva:hunter:dry` |
| **QoreX wallet** | Optional. One picker for every Connect button; QoreX is the only wallet that adds the ML-DSA-87 layer QoreChain's native lane requires. My account shows your address's ML-DSA-87 key, possession proof (`0x0A02`) and ML-KEM-1024 key, read from the chain. QoreX cannot be switched by a site, so Qorva reads its network (`eth_chainId`), asks it to move to the testnet, and refuses to hand it a transaction while it is on mainnet. Tested on 2026-12-01 in the QoreX Android app's browser: connecting, My account and the mainnet guard work. Since QoreX 1.2.6 and extension 0.4.6 it also signs Qorva's `x/rdk` actions (Inbox, Exits, Challenge); ML-KEM keys are registered once with the SDK: see [QoreX and x/rdk messages](#qorex-and-xrdk-messages). | Sidebar "Connect wallet", `/console?view=account` |
| **Local sandbox sequencer** | An in-memory qledger-v1 ledger for trying the JSON-RPC methods (`qorva_createAccount`, `qorva_sendTransaction`, `qorva_produceAnchoredBatch`, ...). It never posts to `x/rdk`; its one live call sends a batch's ML-DSA-87 anchor signature to `0x0A01` and reports `verified`, `rejected`, `unreachable` or `not-checked`. | `/console?view=sequencer`, `/api/appchain/rpc` |
| **Upstream findings** | Two reproducible bugs in `@qorechain/rdk` 0.9.0's inbox reader, with read-only repro scripts and draft issues (not filed yet). Qorva's own reader works around both. | [docs/upstream/](docs/upstream/) |
| **Docs** | The in-app documentation. | `/docs` |

The site header links Why, How it works, Watchtower, Network, Receipts, Console and Docs, and the landing page lists every tool in its Toolkit section. The console has a collapsible sidebar grouped as Verify (Replay, Debugger, What-if, Receipts), Watch (Watchtower, PQC hygiene, Reliability, Network board, Alerts, Bounties), Build (Sequencer sandbox, Testnet rollup), You (My account, Exits, Inbox) and Learn (Docs), a bottom bar with a Today screen on phones, and the Replay, Debugger, Watchtower and PQC hygiene views take `?rollup=` so a result can be shared as a link. A live pill reads the testnet's latest block from CometBFT `/status` through `/api/pulse` and says "unreachable" rather than guess. There is **no login**, and everything above works without a wallet. Connecting the **QoreX** wallet is optional: it shares only your public qor1 address, shows your own post-quantum status on My account, lets you register an ML-KEM-1024 key created in your browser, and lets anyone challenge a batch whose root does not reproduce. Qorva builds those transactions unsigned (`/api/wallet/build`) and QoreX signs them with the hybrid secp256k1 + ML-DSA-87 signature; Qorva never sees a key. The only routes that sign with a Qorva key answer on localhost alone (see [Safety](#safety-and-security-model)).

## The number

| Measure | Value | Source |
| --- | --- | --- |
| Rollups registered on `qorechain-diana` | 26 (21 qledger-v1, 5 custom VM, which Qorva lists but cannot replay) | `GET /api/health-board`, board generated 2026-12-02T10:19:50Z |
| Settled batches on the 21 qledger-v1 rollups | 4,499 | same |
| **Reproduced from the L1 inbox** | **4,484** (every one also passed the `dataHash` range check) | same |
| **Diverged** | **0** | same |
| Skipped (inbox entry missing from the tx index) | 1 (`lazarus-1`: replay stops at the first entry the REST provider's tx index does not serve, rather than guess) | same |
| Not replayed by the board | 15: 11 `lazarus-1` batches after that skip, and 4 `wicketgate-pay` batches settled since its last replay | same |
| Rollups fully reproduced | 18 of 21 (`lazarus-1` stopped at the skip, `wicketgate-pay` was waiting for its next replay, `augury-oracle` has no batches) | same |
| Latest-batch receipts valid | 22 of 25 checked (the other three rollups' latest batches have no ML-DSA-87 anchor) | same |
| `sealed-scouts-1`, full CLI replay (no cap) | **2,950/2,950 reproduced, 0 diverged, 0 inbox mismatches, 0 skipped** in 550.9 s | `qorva replay sealed-scouts-1`, run 2026-11-30 |

The board re-checks itself when it is older than five minutes and someone asks for it. Rollups whose replay takes over 30 s are replayed again at most every 30 minutes, and the board says so in a note. A full sweep takes several minutes, most of it the `sealed-scouts-1` replay. These numbers roll: read the current ones from `/api/health-board`. Earlier reads for comparison: 2,491 reproduced on 17 rollups on 2026-11-30 at 16:39 UTC; 4,258 on 21 rollups on 2026-12-01 at 21:50 UTC (the figure in the demo film). Divergences: 0 in every read.

## Why it needs QoreChain's post-quantum settlement

Qorva checks claims the chain itself makes. Without these pieces of QoreChain there is nothing to check against.

- **No inbox on L1, no replay.** qledger-v1 rollups with based sequencing post every L2 transaction to L1 (`MsgPostRollupData`) and every deposit as an L1 event. Qorva rebuilds the rollup from those alone, without asking the sequencer (`fetchWholeInbox` in `src/lib/replay-engine.ts`).
- **No `dataHash`, no trust in the data.** Each batch commits on chain to exactly the inbox range it consumed. Qorva recomputes `inboxRangeHash` for that range and refuses to count a root as reproduced if the hash differs, so it can't be fed different data than the sequencer committed to (`replayRollup`).
- **No ML-DSA-87 anchor, no receipt.** A settlement receipt exists only if the rollup creator signed the batch's state root with ML-DSA-87 and `x/multilayer` stored it. Unanchored batches show up as "unanchored", never as valid (`checkLatestReceipt` in `src/lib/network-health.ts`).
- **No hash-based fraud proof, no watchtower.** qledger-v1 fraud proofs use hash witnesses and no signatures, so only Grover's quadratic speed-up applies to them. Qorva builds the proof and decides it with `checkQledgerFraud`, exactly as the chain will, before anything is sent (`src/lib/watchtower.ts`).
- **No precompile, no second lane.** `0x0A01` verifies ML-DSA-87 inside the EVM and `0x0A02` reports whether a key's possession was proven. That gives the watchtower and the hygiene score an independent second check (`src/lib/qore-sentinel-engine.ts`, `src/lib/pqc-hygiene.ts`).

## Architecture

Qorva has four layers:
- **The chain:** QoreChain testnet `qorechain-diana` (EVM chain id 9800). `x/rdk` holds rollups, inboxes, batches, bonds and withdrawals; `x/multilayer` holds ML-DSA-87 anchors; `x/pqc` holds registered post-quantum keys.
- **The libraries:** `src/lib` holds the replay core and everything built on it. The web app, the scripts and the CLI all import the same files.
- **The app:** one Next.js app serves the pages and the API routes, on port 3098.
- **CI:** the `qorva` CLI and its GitHub Action bundle the replay core and run it anywhere Node runs.

There is no database and no scheduler. Caches live in memory, and two of them (the health board and the hygiene scores) are also written to `.qorva/` so a restart starts warm.

### System overview

```mermaid
flowchart LR
  subgraph People["People"]
    direction TB
    JUDGE["Judges and visitors<br/>no wallet, no login"]
    DEV["Rollup developers<br/>terminal or CI"]
    OPS["Qorva operator<br/>localhost only"]
  end

  subgraph App["Next.js 15 app, port 3098"]
    direction TB
    PAGES["Pages<br/>/ · /network · /receipt · /console"]
    API["Read-only API<br/>replay · receipt · health-board<br/>debug · pqc-hygiene · sentinel · pulse"]
    TAPI["/api/testnet<br/>POST signs transactions"]
    SBX["/api/appchain/rpc<br/>in-memory sandbox"]
  end

  subgraph Lib["src/lib, shared code"]
    direction TB
    RE["replay-engine.ts"]
    NH["network-health.ts"]
    TOOLS["batch-debugger.ts<br/>pqc-hygiene.ts"]
    WT["watchtower.ts<br/>qore-sentinel-engine.ts"]
    SEQ["testnet-sequencer.ts"]
  end

  CLI["qorva CLI + GitHub Action<br/>bundles replay-engine.ts"]

  DISK[("Local disk, git-ignored<br/>.env.local: operator and watchtower keys<br/>.qorva/: board cache, L2 seeds, tx log")]

  subgraph Chain["QoreChain testnet, qorechain-diana"]
    direction TB
    REST["REST + tx index<br/>api-testnet.qore.host"]
    RPC["CometBFT RPC<br/>rpc-testnet.qore.host"]
    EVM["EVM, chain 9800<br/>0x0A01 · 0x0A02 · 0x0C01"]
  end

  JUDGE --> PAGES
  DEV --> CLI
  OPS -- "same-origin POST" --> TAPI
  PAGES --> API
  API --> RE & NH & TOOLS & WT
  TAPI --> SEQ
  NH --> RE
  SEQ --> RE
  SEQ -- "keys and tx log" --> DISK
  NH -- "board cache" --> DISK
  Lib -- "reads" --> REST
  CLI -- "reads" --> REST
  API -- "/status" --> RPC
  WT & SBX -- "eth_call only" --> EVM
  SEQ -- "hybrid-signed txs<br/>secp256k1 + ML-DSA-87" --> REST
```

**One replay core, four callers.** `src/lib/replay-engine.ts` is imported by the console's `/api/replay`, the health board, the testnet sequencer and the watchtower, and `packages/qorva-cli/build.mjs` bundles it into `dist/cli.js` with esbuild rather than copying it. A fix to the reader reaches the web app, the CLI and the GitHub Action at once.

**Reads vs writes.** Every arrow into the chain is a read, except one: the testnet sequencer's hybrid-signed transactions, which exist only when an operator key is configured. The EVM is only ever called with `eth_call`, so `QorvaAnchorVerifier.sol` runs without being deployed and writes nothing.

### Who holds which key

```mermaid
flowchart LR
  CON["Qorva console<br/>on localhost"] -- "same-origin POST" --> API["/api/testnet"]
  API --> OP["Operator key<br/>.env.local, mode 600"]
  API --> WK["Watchtower key<br/>a second account"]
  OP -- "create, bond, deposit, post,<br/>submitBatch, claim" --> RDK["x/rdk"]
  OP -- "ML-DSA-87 anchor,<br/>anchor: require" --> MLA["x/multilayer"]
  L2["L2 keys A and B<br/>ML-DSA-44, .qorva/"] -- "sign L2 txs,<br/>posted by the operator" --> RDK
  WK -- "challengeBatch, only after<br/>a local fraud check" --> RDK
  V["Visitors and CI runners"] -. "GET only, no key" .-> RO["Replay, receipts,<br/>board, badges"]
  RO -. "reads" .-> RDK
```

| Key | Lives in | Can | Can never |
| --- | --- | --- | --- |
| Operator (`QORE_MNEMONIC` or `QORE_OPERATOR_PRIVATE_KEY_HEX`) | `.env.local` on the machine running Qorva, mode 600, written by `npm run qorva:operator -- --new`, which prints only the address | Create `qorva-l2`, bond the submitter, deposit, post L2 transactions, submit batches with an ML-DSA-87 anchor, claim withdrawals, run the fault-injection drill | Be used by a request from another host or another site (`/api/testnet` POST answers only on localhost and only with this app's own `Origin`). Submit a batch while its own Replay shows any divergence or skip (`replayOwnLedger`). Send a challenge: that is always the watchtower's key. |
| Watchtower (`QORVA_WATCHER_MNEMONIC`) | `.env.local`, appended by `npm run qorva:watcher -- --new` | Send `challengeBatch` with a qledger fraud proof, register its own ML-KEM-1024 key | Be the operator's account (`connectWatcher` refuses). Send a challenge the local `checkQledgerFraud` says is not fraud. |
| L2 accounts A and B (ML-DSA-44 seeds) | `.qorva/testnet-qorva-l2.json`, mode 600 | Sign L2 transfers and withdrawals for `qorva-l2` | Be replayed on another rollup or chain: the signed message binds chain id, rollup id and nonce. (These are custodial demo accounts.) |
| Sandbox keys | Server memory, fixed demo seeds plus a per-process ML-DSA-87 key | Sign sandbox transactions, send one anchor signature to `0x0A01` via `eth_call` | Post to `x/rdk` or reach real funds. The key is never registered on chain. |
| Visitors, judges, CI runners | No key | Every GET route, page, badge and CLI command | Trigger a signed transaction. |

All operator and watchtower transactions are hybrid-signed (secp256k1 plus ML-DSA-87): the first one registers the account's ML-DSA-87 key with `MsgRegisterPQCKeyV2` and its proof of possession.

### The core pipeline: inbox to verdict

```mermaid
flowchart LR
  IN["L1 inbox<br/>rdk_data_posted and<br/>rdk_rollup_deposit events"] --> READ["fetchWholeInbox<br/>flattens authz MsgExec<br/>keys entries by sequence"]
  READ --> RANGE["Range check<br/>inboxRangeHash<br/>equals batch dataHash?"]
  RANGE --> EXEC["Re-execute<br/>executeQledger<br/>qledger-v1 rules"]
  EXEC --> CMP["Compare<br/>replayed root vs<br/>settled stateRoot"]
  CMP --> CONS["/console replay<br/>NDJSON, one line per batch"]
  CMP --> BOARD["/network board<br/>all rollups"]
  CMP --> BADGE["/badge/id.svg<br/>and .json"]
  CMP --> CI["qorva replay<br/>exit 0, 1, 2 or 3"]
  CMP --> SEQ["qorva-l2 sequencer<br/>refuses to batch"]
```

The reader is Qorva's own rather than the SDK's `fetchQledgerEntries`, which fails on posts wrapped in authz `MsgExec` (seen on `wicketgate-pay`, entry 43) and on old ranges whose posted-data record the chain has pruned (seen on `veil-pay-1`). Checking each range against the batch's own `dataHash` makes batches of any age verifiable. Replay stops with a `skip` at the first inbox entry the tx index can't serve, and never guesses past it.

### Sequence: one replay

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser or CLI
  participant A as /api/replay
  participant E as replay-engine.ts
  participant R as REST and tx index

  U->>A: GET rollup=veil-pay-1, max=400
  A->>E: replayRollup
  E->>R: getRollup and listBatches
  Note over E: anything but qledger-v1 is refused
  E-->>U: start event with the batch count
  E->>R: searchTxs for posts and deposits
  R-->>E: the whole inbox, keyed by sequence
  loop every settled batch, from genesis
    E->>E: fold the accumulator, inboxRangeHash vs dataHash
    E->>E: executeQledger on the range
    alt replayed root equals settled root and range ok
      E-->>U: batch event, MATCH
    else root differs or range BAD
      E-->>U: batch event, DIVERGE
    end
  end
  Note over E: a missing entry or an inbox gap emits skip and stops
  E-->>U: done, with matched, diverged, skipped and the final root
```

The API caps a run at 400 batches (default 200) and keeps finished runs for 120 s so visitors don't each re-read a whole inbox; `?fresh=1` bypasses that. The health board allows 5,000 batches per rollup and the CLI has no cap.

### Sequence: a qorva-l2 batch, deposit to claim

```mermaid
sequenceDiagram
  autonumber
  participant C as Console or qorva:demo
  participant S as testnet-sequencer.ts
  participant Q as Replay
  participant L as x/rdk
  participant M as x/multilayer

  C->>S: setup
  S->>L: createRollup, qledger-v1, based, stake 10,000 QOR
  S->>L: bondRollupSubmitter, 1,000 QOR
  C->>S: deposit
  S->>L: depositToRollup into L2 account A
  C->>S: transfer or withdraw
  S->>S: signQledgerTx with ML-DSA-44, bound to chain, rollup and nonce
  S->>L: postRollupData
  C->>S: batch
  S->>Q: replayOwnLedger
  Q-->>S: the parent ledger, or a refusal on any divergence or skip
  S->>L: planQledgerBatch reads the unconsumed range
  S->>L: submitBatch with anchor require
  L->>M: ML-DSA-87 anchor checked against the creator's registered key
  Note over L: challenge window 3600 s, anyone may prove the root wrong
  C->>S: claim
  S->>L: getBatch, status must be finalized
  S->>L: executeWithdrawal with a Merkle proof
  L-->>C: QOR paid out on L1
```

This is the flow of QoreChain's workshop 4, built in `src/lib/testnet-sequencer.ts`, and `npm run qorva:demo` runs it as a resumable 13-step runbook. **Every step ran on chain**, the first eleven on 2026-11-30 and the drill on 2026-12-01 (see [qorva-l2's first batch](#qorva-l2s-first-batch-on-chain)): creation, deposits, transfer, withdrawals, batch 0, both claims after the window, the receipt, ML-KEM registration and a sealed post opened by both recipients. The drill is run deliberately, since it costs the 1,000 QOR bond. Testnet parameters read from the chain the same day: stake 10,000 QOR (1% burned), submitter bond 1,000 QOR, challenge window 3,600 s.

### Sequence: the watchtower's fraud proof

```mermaid
sequenceDiagram
  autonumber
  participant W as Watchtower, second account
  participant T as watchtower.ts
  participant R as REST and tx index
  participant L as x/rdk

  W->>T: challenge batch N
  T->>R: getBatch N, listBatches, the whole inbox
  T->>T: re-execute batches 0 to N-1, each must match its stored root
  T->>T: rebuilt parent root must equal prevStateRoot of N
  T->>T: range read back must hash to the dataHash of N
  T->>T: buildQledgerFraudProof, then checkQledgerFraud
  alt honest batch
    T-->>W: no fraud, nothing is sent
  else forged root, as in the drill that flips one bit
    W->>L: challengeBatch with the proof
    L->>L: re-execute, remove batch N, roll the inbox back
    L-->>W: rdk_fraud_upheld, bond slashed, half burned, half to the challenger
  end
```

The watchtower trusts nothing the operator saved: the parent ledger, the starting accumulator and the batch's entries are all rebuilt from the chain (`rebuildBatchContext`). The honest and forged branches are tested read-only on a real finalized `vigil-pay-1` batch in `tests/watchtower-drills.test.ts`. **Qorva has still not sent `challengeBatch` itself**: when the drill ran on 2026-12-01, an independent watcher challenged the false root one block (about one second) later, before Qorva's watchtower did, and `challenge` then found the batch already rejected. The drill (`cheat`, then `challenge`) is run deliberately, and `cheat` refuses to run unless a funded watchtower (at least 2 QOR) is configured, so a fault is never injected without a funded watchtower ready to answer it.

### Getting started, as a developer

```mermaid
flowchart TB
  subgraph S1["Check any rollup, no key"]
    direction LR
    A["npm install<br/>npm run dev"] --> B["/network<br/>every rollup replayed"]
    B --> C["/console?view=replay<br/>one rollup, live"]
    C --> D["Add a badge<br/>or the CI action"]
  end
  subgraph S2["Run qorva-l2, operator key"]
    direction LR
    E["qorva:operator -- --new<br/>key into .env.local"] --> F["Fund about<br/>11,054 testnet QOR"]
    F --> G["qorva:watcher -- --new<br/>fund at least 2 QOR"]
    G --> H["qorva:demo -- --dry-run<br/>plan and balances"]
    H --> I["qorva:demo<br/>13 steps, resumable"]
    I --> J["qorva:evidence<br/>regenerates EVIDENCE.md"]
  end
  S1 -- "then, to settle your own rollup" --> S2
```

The first group needs nothing but Node. The second spends testnet QOR: the operator needs the 10,000 QOR stake, the 1,000 QOR bond and about 54 QOR for deposits and fees (`scripts/operator-key.mts` prints the exact figure from live params). `EVIDENCE.md` is generated from the transaction log and re-read from the chain, never written by hand.

### One real batch, end to end

Batch 113 of `setoff-1`, another team's rollup, was settled at height 11,034,883 and is now finalized ([raw batch from the testnet REST API](https://api-testnet.qore.host/qorechain/rdk/v1/batch/setoff-1/113)). Its state root is `0x0ce8…836b`.
- **Replay**: on 2026-11-30 at 16:28 UTC, `qorva replay setoff-1 --max 114` re-executed the 113 batches before it, then its inbox range (2260, 2262], two withdrawals, and printed `MATCH` with root `0x0ce83fe0…1461836b` (114/114 reproduced, 20.1 s).
- **Verify**: on 2026-11-30 at 16:23 UTC, `qorva receipt setoff-1 113` returned `VALID` on all six checks. The signer was the rollup's creator, with a 4,627-byte ML-DSA-87 signature anchored at main chain height 11,034,883. The tampered copy was rejected on five checks.
- **Badge**: `/badge/setoff-1.json?type=receipt` reported `receipt valid · batch 115` for the latest batch the same afternoon.

### qorva-l2's first batch, on chain

Qorva's own rollup, run with `npm run qorva:demo` on 2026-11-30 (operator `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg`). Every step is a hybrid secp256k1 + ML-DSA-87 transaction on `qorechain-diana`:

| Step | Block | Transaction |
| --- | --- | --- |
| Operator's ML-DSA-87 key registered (proof of possession), then 5 QOR to the watchtower | 11,040,295 | [`502779FE…D1C70`](https://explore.qore.network/tx/502779FEAE068778F22292A9745B3413B04907E3DBB588F270359856A70D1C70?network=testnet) |
| Create `qorva-l2` (qledger-v1, based sequencing, 10,000 QOR stake) | 11,040,319 | [`83D6EF11…5CD49`](https://explore.qore.network/tx/83D6EF11DF63DCF2013BD234826745BE1CA54D1BA56EDAAC69D0656181B5CD49?network=testnet) |
| Bond the submitter (1,000 QOR) | 11,040,321 | [`4E815C2B…15B73`](https://explore.qore.network/tx/4E815C2BF0F2D971851DA65782F2BBB0D60B982F407AC4613A51AA7072D15B73?network=testnet) |
| Deposit 3 QOR to L2 account A, 1 QOR to B | 11,040,324 · 326 | [`A011C246…271C1`](https://explore.qore.network/tx/A011C2467B94D71A56771AA503BF962B2D96D27E551CC02EC579997E9AF271C1?network=testnet) · [`C9419833…EAB65`](https://explore.qore.network/tx/C9419833E257CD2AEC2D21D7B2DF0EB493BA26E4EA6CA1F12621EA30F96EAB65?network=testnet) |
| L2 transfer A to B, 0.5 QOR, ML-DSA-44 signed | 11,040,329 | [`29335D43…C8F65`](https://explore.qore.network/tx/29335D4390273F57E28AA5B0BC49F0A4AE3759BA9894659ED05A8073BB5C8F65?network=testnet) |
| L2 withdrawals 0.3 + 0.2 QOR to the operator | 11,040,331 · 334 | [`6B26D177…A05B2`](https://explore.qore.network/tx/6B26D177D77BA44EF662BB20339F173791C5F66C7BB8F24B413CC8856E4A05B2?network=testnet) · [`48FA1708…846CC`](https://explore.qore.network/tx/48FA170844E4FB2B234727179F99DCCD7584E945FD8C288F58221047909846CC?network=testnet) |
| Batch 0: 5 entries, ML-DSA-87 anchor required | 11,040,338 | [`5FFEAC85…0CEEAD`](https://explore.qore.network/tx/5FFEAC8521852639637212EFEF3CA704879C7A5522120C9F19E146FCA80CEEAD?network=testnet) |
| After the 1-hour window: both withdrawals claimed on L1 with Merkle proofs (0.3 + 0.2 QOR) | 11,042,817 · 819 | [`C8A55DED…047A3`](https://explore.qore.network/tx/C8A55DEDA04E5A9B85EB2F52E63ABB2F7277D5F52F7FA0042E468BA5F0E047A3?network=testnet) · [`BB27E4D1…DD7B8`](https://explore.qore.network/tx/BB27E4D1158350C2CFABC03D8BA08FB85C92AC8295E8B4E64190F2828A3DD7B8?network=testnet) |
| ML-KEM-1024 keys registered for the operator and the watchtower | 11,042,822 · 827 | [`3A44A27D…52360`](https://explore.qore.network/tx/3A44A27D4023CA5A501D381DE20304BB2ABF409E761BB8D42BA2545B63752360?network=testnet) · [`053F1759…125F3`](https://explore.qore.network/tx/053F1759B9A99EC40E74E3309F35CB61889D2C5836558119F20D887679B125F3?network=testnet) |
| Batch manifest sealed with ML-KEM-1024 to both, posted to `qorva-l2` (5,571 bytes) | 11,042,830 | [`72CCE95F…4EBE7`](https://explore.qore.network/tx/72CCE95F9C2CEDABE4171D569B2E91F93B8CB3761D2C692A6A52E58A87D4EBE7?network=testnet) |

Checked independently: the settlement receipt for batch 0 is `VALID` on all six checks and the tampered copy is rejected; the sealed manifest opens for both recipients (plaintext SHA-256 matches) and is refused for an unregistered key (`/receipt/qorva-l2/0`), and Replay reproduces 1 of 1 batch with its inbox range matching the committed `dataHash` (`/console?view=replay&rollup=qorva-l2`). [EVIDENCE.md](EVIDENCE.md) is regenerated from the run's transaction log with `npm run qorva:evidence`.

## QorvaAnchorVerifier on chain

The watchtower's Solidity lane runs as a deployless `eth_call` so anyone can reproduce a verdict without a contract. To put its precompile calls on chain as real transactions, `npm run qorva:deploy-verifier` (2026-12-02) used a dedicated EVM account, `0xD86177Ee5DD71DBE3A306A70d63175DF8107E3b0` / `qor1mpsh0mja6uwmuw3sdfcdvvt4m7qs0casvvfaa7`. QoreChain's EVM lane refuses an account with no registered post-quantum key and no authorisation window, so that account first registered its ML-DSA-87 key and opened an EVM window, as native transactions it signed itself with the SDK's `EthNativeSigner`.

| Step | Block | Transaction |
| --- | --- | --- |
| ML-DSA-87 key registered with proof of possession (`MsgRegisterPQCKeyV2`) | 11,146,680 | [`06D2AF90…86435`](https://explore.qore.network/tx/06D2AF908ABE89B1A46349CF1EBA22B02994D65860782CC8D6CE515943B86435?network=testnet) |
| EVM authorisation window opened (`MsgOpenEVMWindow`, 1,200 blocks, 8 transactions) | 11,146,682 | [`87A149D3…D2CD8`](https://explore.qore.network/tx/87A149D3C45AF0A303FC05ED1A1A5383F5A4B53108FC811E3E63B53BCBFD2CD8?network=testnet) |
| `QorvaAnchorVerifier` deployed at `0xe6d50ee848f2b11d56962365b9d2e95788b8f21f` | 11,146,686 | [`0x7a3d5772…9226`](https://explore.qore.network/tx/0x7a3d57720755b84bed576ce7ef105626b598776a60e3335d640f307f6fdc9226?network=testnet) |
| `verifyAndAttestAnchor` on setoff-1 batch 113: creator key via `0x0A02`, ML-DSA-87 signature via `0x0A01`, attestation stored, `BatchAnchorVerified` emitted | 11,146,687 | [`0x1867a4b3…fd62`](https://explore.qore.network/tx/0x1867a4b3043087ab3ebf41cff77122bbf3c23640fe1b379cc2004d323828fd62?network=testnet) |
| Direct transaction to `pqcKeyStatus` (`0x0A02`) | 11,146,688 | [`0x3356721d…131f`](https://explore.qore.network/tx/0x3356721d7787c13c77f8154d79c85c032cf08a39b1bbc597d72113f27541131f?network=testnet) |
| Direct transaction to `pqcVerify` (`0x0A01`) | 11,146,689 | [`0x4e9257fe…683e`](https://explore.qore.network/tx/0x4e9257fed54f913f03d43037b46e9bd032563696cc9ff5574e09e95a3287683e?network=testnet) |

All six succeeded; the contract reports `totalVerifiedAnchors` = 1.

## QoreX and x/rdk messages

Found while testing on a phone, 2026-12-01, and fixed by QoreChain the same day. A dApp has one way to get a QoreChain transaction signed in QoreX: `window.qorex.native.signAndBroadcast`, which shows the messages, sets the fee and adds the hybrid ML-DSA-87 signature. It refuses "message types QoreX cannot display", and the build we first tested could not display `x/rdk` messages:

> QoreX cannot show what /qorechain.rdk.v1.MsgPostRollupData does, so it will not sign it.

We reported it; QoreChain shipped **QoreX 1.2.6 (Google Play) and extension 0.4.6**, which show and sign `MsgPostRollupData` (rollup id, payload size and hash), `MsgExecuteWithdrawal`, `MsgChallengeBatch` and `MsgDepositToRollup` from a dApp. `signDirect` follows the same display rules. Qorva's buttons needed no change: they already sent these messages through `signAndBroadcast`.

| Qorva action | Message | In QoreX 1.2.6 / extension 0.4.6 |
| --- | --- | --- |
| Inbox: post a sealed message | `MsgPostRollupData` | **signed and on chain** from the QoreX Android app, 2026-12-01, block 11,078,365: [`A4F7629C…FA548`](https://explore.qore.network/tx/A4F7629C4E38C1FF7D44362C3DC399AFBDA89FC8FBC5670F72D981E4864FA548?network=testnet) (older builds refuse; the sign sheet then asks you to update) |
| Exits: claim a withdrawal | `MsgExecuteWithdrawal` | signs |
| Challenge a bad batch | `MsgChallengeBatch` | signs |
| My account: register an ML-KEM-1024 key | `/qorechain.pqc.v1.MsgRegisterKEMKey` | refused by design: "managed by the wallet itself, not by a website", and QoreX does not register KEM keys itself yet |

ML-KEM keys follow QoreChain's advice: register once with the SDK, keep rollup actions in QoreX. My account creates the key pair in the browser and has you save it; then, on your computer:

```bash
npm run qorva:register-kem -- qorva-ml-kem-1024-xxxxxx.json --dry-run   # simulate: account, ML-DSA-87 match, fee
npm run qorva:register-kem -- qorva-ml-kem-1024-xxxxxx.json             # send
```

It asks for the account's recovery phrase with hidden input (or reads `QORVA_KEM_MNEMONIC`), never takes it from the command line, never stores or prints it, and refuses if the phrase does not produce the ML-DSA-87 key the chain holds for the account (QoreX may derive that key differently; then only QoreX can sign for it). It refuses to replace a different registered key without `--replace`. Use a testnet account.

Tested on 2026-12-01 with a QoreX Android account: the ML-DSA-87 key QoreX registered matches the SDK's canonical derivation of the same recovery phrase, so the command signed for it, and the key made in My account is on chain ([`474C6EC0…523A7`](https://explore.qore.network/tx/474C6EC03CF0C5612FA0B55280BD19B4E157244391DAD830C8A1F853CD9523A7?network=testnet), block 11,108,461). The same account then sealed a message to the watchtower and to itself, signed it in QoreX ([`D9526CA0…04802`](https://explore.qore.network/tx/D9526CA05E0496D1D4103E99114E5B41428A9AFEB642FCE37EADE4146DA04802?network=testnet), block 11,108,526, 3,614 bytes against 1,910 for a one-recipient post: two ML-KEM-1024 recipients), and opened it on the phone with that key.

QoreChain confirmed this path for the hackathon (generate the key client-side, register its public half from an account whose ML-DSA-87 key is registered, decrypt locally) and said the next QoreX will create and register ML-KEM keys from the wallet itself; sites still cannot send `MsgRegisterKEMKey`, and a separate QoreChain app is planned for opening sealed messages. When that QoreX ships, the SDK step goes away and My account keeps reading the key from the chain.

QoreChain's `qorollup withdraw` CLI was checked as a fallback for Exits before the fix and rejected: it places withdrawals by list position, while a qledger-v1 batch places each one by its global index, so its proofs would not match most batches.

## Safety and security model

Qorva is a verification tool, so its worst failure would be a false "verified". The rules below are enforced in code; [THREAT_MODEL.md](THREAT_MODEL.md) has the full STRIDE analysis (spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege).

- **The server key can only act from this machine.** `POST /api/testnet` refuses any `Host` other than `localhost`, `127.0.0.1` or `::1` (unless `QORVA_ALLOW_REMOTE_CONTROL=1` is set on purpose), and refuses any request whose `Origin` is missing or differs from the host. `npm run dev` binds to `127.0.0.1`. Actions, account labels (`A` or `B`), batch indexes and transaction hashes are allow-listed or pattern-checked.
- **Testnet mode is off unless a key is present.** With no operator key in `.env.local`, every signing action refuses with "Testnet mode is off", and the console shows status only.
- **The sequencer refuses to settle what it can't reproduce.** Before every batch it replays its own rollup from the chain and stops on any divergence or skip (`replayOwnLedger`). New batches always require an ML-DSA-87 anchor (`submitBatch(..., { anchor: "require" })`); only the labelled fault-injection drill submits one with `anchor: "off"`.
- **The watchtower proves before it spends.** It rebuilds the batch from chain alone and sends `challengeBatch` only if `checkQledgerFraud` returns fraud locally. It must be a different account from the operator. The drill refuses to inject a fault until the watchtower is configured and holds at least 2 QOR.
- **A root counts only with its data.** Replay marks a batch as diverged when its inbox range fails the `dataHash` check, even if the root matches. Receipts are re-verified against the chain on every check, alongside a tampered copy that must fail.
- **Unknown is not a verdict.** The health board reports unmeasured values as `null`; receipt checks report rate limits and network errors as `error`, not "unanchored"; the hygiene score counts unreadable facts as unmeasured points, not failures; the watchtower fleet column reads the latest anchor instead of assuming it; the sandbox never reports a local signature check as an on-chain one.
- **Input checks.** The replay, receipt, health-board, debugger, hygiene and badge routes check every rollup id against `^[a-z0-9][a-z0-9._-]{2,63}$`. Replay runs are capped (400 batches per API call, 5,000 per board replay); the sentinel overview is cached for 15 s and shares one in-flight request.
- **Tests: 124 of 124 passed** on 2026-12-02 (12 files, Vitest 3.2.7), including byte-for-byte checks of the in-browser receipt verifier against the RDK. Several tests read the live testnet: the dual-lane audit of an anchored `ledgerpump` batch, detection of an unanchored `quill-ledger-1` batch, and the honest-vs-forged fraud proof on a finalized `vigil-pay-1` batch.
- **Reporting issues.** The app's `/security` page explains responsible disclosure.
- **What is not protected.** The read-only API has no authentication (in production it is rate-limited per IP: 120 reads and 20 heavy requests a minute), the operator key is a plaintext file on one host, and every read trusts one REST provider (inbox content is bound to `dataHash`, but `dataHash` comes from the same provider). Fine for localhost and testnet; not for mainnet. [LIMITS.md](LIMITS.md) lists what mainnet would need.

## What's real and what's simulated

| Real: read from the live testnet | Local, simulated, or not yet run |
| --- | --- |
| Replay of other teams' qledger-v1 rollups from their L1 inbox, with the `dataHash` range check | **Qorva's own `challengeBatch` has not been sent**: the drill ran on 2026-12-01, but an independent watcher upheld the fraud one block after the false root, before Qorva's watchtower; Qorva's part on chain was detecting it and alerting Telegram 10 s later |
| **qorva-l2 on testnet**: creation, bond, deposits, an ML-DSA-44 transfer, withdrawals and batch 0 anchored with ML-DSA-87, with a verifying receipt | **User-signed actions in a real QoreX** (Inbox, Exits, Challenge): QoreX 1.2.6 / extension 0.4.6 signs these `x/rdk` messages (QoreChain's fix of 2026-12-01, after our report); an Inbox post signed in the QoreX Android app is on chain ([`A4F7629C…FA548`](https://explore.qore.network/tx/A4F7629C4E38C1FF7D44362C3DC399AFBDA89FC8FBC5670F72D981E4864FA548?network=testnet), block 11,078,365); Exits and Challenge are verified up to the exact unsigned message and with a stand-in wallet, since they need a claimable withdrawal or a bad batch. ML-KEM keys are registered with the SDK (`npm run qorva:register-kem`), since QoreX keeps that message for itself |
| Exits, the reliability scorecard and what-if, all computed from chain data | **What-if** results are hypothetical by design: nothing is posted, and simulation accounts are not real users |
| The network health board and README badges (replays plus chain reads, dated) | **Qorva has never sent `challengeBatch`.** Fraud proofs are built and checked locally, including on real finalized batches |
| Settlement receipts built and verified against chain state, and the tampered-copy test | The **local sandbox sequencer** (`/console?view=sequencer`) is an in-memory ledger: its "L1 heights" are a local counter starting at 10,815,600, its demo accounts use fixed seeds, and it never posts to `x/rdk` |
| The batch debugger's re-execution of real settled batches | The live watchtower runs `QorvaAnchorVerifier.sol` as a deployless `eth_call`, so its per-visit verdicts and "alerts" are not written on chain. A copy **is deployed** (`0xe6d50ee848f2b11d56962365b9d2e95788b8f21f`) and holds one real attestation: setoff-1 batch 113, see [QorvaAnchorVerifier on chain](#qorvaanchorverifier-on-chain) |
| The PQC hygiene score: REST reads, `eth_call` to `0x0A02`, receipts re-verified | QoreSeal (ML-KEM-1024) demos in `/api/sentinel` generate every recipient key inside the same request and return the plaintext, to show the round trip |
| Watchtower lane 1 (native receipt) and lane 2 (live precompiles via `eth_call`) | `/heroes/1` to `/heroes/4` are landing-page design concepts; `/legacy` is an earlier Qorva UI kept in the tree |
| The chain liveness pill (`/api/pulse`, CometBFT `/status`) | |

## Tech stack

Next.js 15.5 (App Router) with React 19, TypeScript 5.8, Tailwind CSS 3.4, lucide-react; QoreChain SDKs `@qorechain/rdk` 0.9.0, `@qorechain/sdk` 0.14, `@qorechain/evm` 0.14, `@qorechain/qoreseal` 0.1, `@qorechain/qoresign` 0.2, `@qorechain/qorex-types` 0.1 and `@qorechain/pqc` 0.2.3 (in the browser, for receipt signatures); QoreChain's CLI `@qorechain/rdk-cli` 0.9 (`qorollup`, for the cross-check); viem 2.58; solc-js 0.8 for `QorvaAnchorVerifier.sol`; esbuild for the CLI bundle; Vitest 3.2; GitHub Actions; QoreChain testnet `qorechain-diana` through `api-testnet.qore.host`, `rpc-testnet.qore.host` and `evm-testnet.qore.host`. Post-quantum primitives: ML-DSA-44 and ML-DSA-87 (FIPS 204), ML-KEM-1024 (FIPS 203).

## Run it locally

**Prerequisites:** Node.js 20 or newer (the CLI's `engines` field; the CI uses Node 22) and network access to the QoreChain testnet endpoints above. No keys are needed for anything except the qorva-l2 testnet rollup.

```bash
npm install
npm run dev        # http://localhost:3098, bound to 127.0.0.1
npm test           # Vitest; some tests read the live testnet
```

Replay and verify from the terminal:

```bash
npm run qorva:replay -- veil-pay-1                    # TypeScript script, prints MATCH or DIVERGE per batch
npm run qorva:cli:build                               # bundles packages/qorva-cli/dist/cli.js
node packages/qorva-cli/dist/cli.js replay setoff-1 vigil-pay-1
node packages/qorva-cli/dist/cli.js receipt setoff-1 113 --out receipt.json
node packages/qorva-cli/dist/cli.js verify-receipt receipt.json
npm run test:drills                                   # the watchtower and ML-KEM drill tests only
npm run qorva:crosscheck                              # Qorva vs QoreChain's qorollup vs @qorechain/pqc on the same receipts
```

The `qorva` package is **not published to npm yet** (the registry returned 404 on 2026-11-30), so `npx qorva` won't work; the GitHub Action builds the CLI from its own checkout by default. Every flag and exit code is in [packages/qorva-cli/README.md](packages/qorva-cli/README.md).

| Variable | What it does |
| --- | --- |
| `QORE_MNEMONIC` or `QORE_OPERATOR_PRIVATE_KEY_HEX` | The qorva-l2 operator key. Unset (the default): testnet mode is off and every signing action refuses. Create one with `npm run qorva:operator -- --new`; never paste a real key. |
| `QORE_PQC_SEED_HEX` | Optional raw ML-DSA-87 seed. Otherwise it is derived from the mnemonic; with a private key and no mnemonic, it is required. |
| `QORVA_WATCHER_MNEMONIC` | The watchtower's own account. Unset: `challenge` and the fault-injection drill refuse. Create one with `npm run qorva:watcher -- --new`. |
| `QORE_GAS_PRICE` | Gas price for signed transactions. Default `0.15uqor`. |
| `QORVA_ROLLUP_ID` | The rollup the sequencer, runbook and evidence script use. Default `qorva-l2`. |
| `QORE_NETWORK` | Written as `testnet` by the key script and listed in `.env.example`; the code targets the testnet either way. |
| `QORVA_ALLOW_REMOTE_CONTROL` | Set to `1` to let `/api/testnet` answer on a non-localhost host. Unset by default. Don't set it on a shared machine. |
| `NEXT_PUBLIC_QORVA_URL` | Base URL in the badge snippets on `/network`. Unset: the page's own origin. Inlined at build time. |
| `QORVA_REST_URL` | REST endpoint for the CLI (same as `--rest`). Default `https://api-testnet.qore.host`. |
| `QORVA_EVIDENCE_OUT` | Where `npm run qorva:evidence` writes. Default `EVIDENCE.md`. |

`.env.example` holds the operator variables; copy it to `.env.local`, which is git-ignored along with `.qorva/`.

**Running qorva-l2** (spends testnet QOR):

```bash
npm run qorva:operator -- --new    # writes a testnet-only key to .env.local, prints only the address
npm run qorva:watcher -- --new     # a second key for the watchtower challenge
npm run qorva:demo -- --dry-run    # the plan, live params, balances, and what is still unfunded
npm run qorva:demo                 # the 13 steps, resumable; waits out the 1-hour challenge window
npm run qorva:evidence             # regenerates EVIDENCE.md from the transaction log
```

**Contract:**

```bash
npm run contracts:compile   # compiles contracts/QorvaAnchorVerifier.sol, writes src/lib/artifacts/, runs it via eth_call on testnet
```

**Test status (2026-11-30, 20:01 UTC):**

```
 Test Files  10 passed (10)
      Tests  116 passed (116)
```

`tests/pqc-hygiene.test.ts` (13: `0x0A02` decoding from captured testnet data, score aggregation and grades), `tests/qore-sentinel.test.ts` (8: sandbox, dual-lane audit, unanchored detection, QoreSeal, identity), `tests/watchtower-drills.test.ts` (5: fraud proof on a real batch, payload read-back, ML-KEM sealed posts), `tests/batch-debugger.test.ts` (2: per-entry reasons match `executeQledger`), plus `tests/whatif.test.ts`, `tests/reliability.test.ts`, `tests/exits.test.ts`, `tests/inbox.test.ts`, `tests/alerts.test.ts` and `tests/bounty-hunter.test.ts` for the newer tools (several of them against the live testnet).

## Deploying

The public deployment is **[qorva.dev](https://qorva.dev)**: one small VPS, the app behind Caddy, set up with the kit in [deploy/](deploy/README.md) (systemd units, Caddy site file, public state copy).

1. **Host.** Any Node host that runs `npm run build` and `npm start` (port 3098). Several routes run up to 300 s (`maxDuration` on replay, health board, debugger, hygiene and testnet), so the host must allow long responses and streaming. Give it a writable working directory: the board and hygiene caches persist to `.qorva/`; without it they live in memory only.
2. **No keys on a public host.** Leave `QORE_MNEMONIC`, `QORE_OPERATOR_PRIVATE_KEY_HEX` and `QORVA_WATCHER_MNEMONIC` unset, so testnet mode stays off, and never set `QORVA_ALLOW_REMOTE_CONTROL`. `npm start` (`next start -p 3098 -H 127.0.0.1`) listens on loopback only, like `npm run dev`: put a reverse proxy in front.
3. **No scheduler needed.** The board refreshes on request once it is five minutes old. For continuous checking, the self-check workflow replays `setoff-1` and `vigil-pay-1` and verifies a receipt on every push to `main`, every pull request and every six hours (`17 */6 * * *`); the template in [docs/ci/qorva-replay.yml](docs/ci/qorva-replay.yml) runs every 20 minutes, well inside a 1-hour challenge window.
4. **Badges.** Set `NEXT_PUBLIC_QORVA_URL` before building so the copyable badge markdown points at the public URL. Badge responses are cached for 300 s (60 s for errors) and send `Access-Control-Allow-Origin: *`.
5. **Legal pages.** `/terms`, `/privacy`, `/disclaimer` and `/security` read the operator's name and contacts from `src/lib/legal.ts`; fill in its bracketed values, then set `status: "final"` (while it is `"draft"`, each page and the footer say the pages are still being written).
6. **Contracts.** Nothing to deploy for the app: lane 2 runs `QorvaAnchorVerifier.sol` through a deployless `eth_call`. `npm run qorva:deploy-verifier` deploys a copy and records an attestation on chain (see [QorvaAnchorVerifier on chain](#qorvaanchorverifier-on-chain)).
7. **First live run of qorva-l2.** Done on 2026-11-30, and the fault-injection drill on 2026-12-01 (see [qorva-l2's first batch](#qorva-l2s-first-batch-on-chain)); `npm run qorva:evidence` fills [EVIDENCE.md](EVIDENCE.md) with every transaction hash and its explorer link (`https://explore.qore.network/tx/<hash>?network=testnet`).

## Repository map

```
.github/workflows/qorva-self-check.yml   Qorva running its own Rollup CI action: replay, receipt, tests
contracts/QorvaAnchorVerifier.sol        Solidity lane of the watchtower: calls 0x0A01, 0x0A02, 0x0C01 (run via eth_call)
docs/ROLLUP_CI.md                        Rollup CI guide: action inputs, exit codes, evidence
docs/ci/qorva-replay.yml                 ready-to-copy workflow for your own rollup
docs/upstream/                           two draft RDK issues with read-only repro scripts (repro/)
packages/qorva-cli/                      the qorva CLI (src/cli.ts, build.mjs; dist/ is built), its GitHub Action (action/), README
scripts/replay-rollup.mts                npm run qorva:replay
scripts/testnet-demo.mts                 npm run qorva:demo, the 13-step qorva-l2 runbook
scripts/operator-key.mts                 creates the operator key in .env.local, prints only the address
scripts/watcher-key.mts                  creates the watchtower key, same rules
scripts/evidence.mts                     generates EVIDENCE.md from the tx log, re-read from chain
scripts/crosscheck.mts                   npm run qorva:crosscheck: Qorva vs qorollup vs @qorechain/pqc on the same receipts
scripts/register-kem.mts                 npm run qorva:register-kem, registers a My account ML-KEM key with the SDK
scripts/compile-and-verify-contracts.ts  compiles the contract and runs it on testnet via eth_call
scripts/sentinel-cli.ts                  npm run qorva:cli, a terminal view of the watchtower overview
scripts/_env.ts                          loads .env.local for the scripts, never prints a value
src/app/page.tsx                         landing page (/)
src/app/network/                         /network, the health board
src/app/receipt/                         /receipt and /receipt/[rollup]/[batch]
src/app/console/                         /console with ?view=replay|debugger|watchtower|hygiene|sequencer|testnet
src/app/badge/[file]/                    /badge/<rollup>.svg and .json
src/app/api/                             replay, receipt, health-board (+ [rollup]), debug, pqc-hygiene,
                                         sentinel, pulse, testnet, appchain/rpc
src/app/docs/                            /docs, the in-app documentation (src/components/docs/ holds its shell and nav)
src/app/security/ privacy/ terms/ disclaimer/   security disclosure and legal pages (values in src/lib/legal.ts)
src/app/heroes/, src/app/legacy/         hero design concepts and the earlier UI
src/components/                          site chrome, console views, network board, receipt, hygiene, landing, docs, legal
src/lib/replay-engine.ts                 the replay core: fetchWholeInbox, replayRollup, classify
src/lib/network-health.ts                the board: sweeps, receipt checks, caching, .qorva/health.json
src/lib/receipt-browser-verify.ts        the in-browser ML-DSA-87 receipt check (@qorechain/pqc, key read from chain)
src/lib/chain-errors.ts                  plain-language messages for unknown rollups and missing batches
src/lib/batch-debugger.ts                entry-by-entry execution and no-op reasons
src/lib/pqc-hygiene.ts                   the 9-check PQC hygiene score
src/lib/watchtower.ts                    rebuilds a batch from chain, builds and checks fraud proofs
src/lib/qore-sentinel-engine.ts          dual-lane audit, fleet overview, QoreSeal and identity tools
src/lib/testnet-sequencer.ts             qorva-l2: actions, drills, replayOwnLedger, state in .qorva/
src/lib/qorva-appchain-node.ts           the in-memory sandbox sequencer
src/lib/artifacts/                       compiled QorvaAnchorVerifier ABI and bytecode
src/lib/legal.ts                         operator name and contacts used by the legal pages
tests/                                   Vitest suites and a captured 0x0A02 fixture
THREAT_MODEL.md  LIMITS.md               security analysis; what is real, local, or not run yet
EVIDENCE.md  AI_USAGE.md                 generated on-chain evidence; how AI was used
docs/TEST-REPORT.md                      the team's manual test run (T1–T15) on qorva.dev
video/                                   the demo film (Remotion): script, real data read back from chain, README
```

## Other teams' rollups

The board, badges, receipts and hygiene scores show other teams' testnet rollups by their public on-chain ids, using only public chain data. A grade or a "partial" verdict describes what Qorva could measure at that moment (for example, a heavy rollup waiting for its next replay), not a judgement of anyone's project. If a rollup diverged, the board would list the batch numbers and the CLI would print both roots, so its team could check.

## Pre-existing work and credits

- **QoreChain SDKs** (`@qorechain/rdk`, `sdk`, `evm`, `qoreseal`, `qoresign`, `pqc`) provide execution (`executeQledger`), receipts (`buildSettlementReceipt`, `verifySettlementReceipt`), fraud proofs (`buildQledgerFraudProof`, `checkQledgerFraud`), signing and sealing. Qorva replaces only the inbox reader.
- **The qorva-l2 flow** follows QoreChain's official Build Before Q-Day workshop 4 (create, bond, deposit, post, plan, submit with anchor, claim).
- **Data:** the public QoreChain testnet REST, RPC and EVM endpoints. Other teams' rollups are read, never written to.
- **Standards:** NIST FIPS 203 (ML-KEM) and FIPS 204 (ML-DSA).
- **Fonts:** Inter and Geist Mono through `next/font/google`. Other open-source packages are listed in `package.json`.
- **AI assistance:** built with Claude Code; what it did and what people decided is in [AI_USAGE.md](AI_USAGE.md).

## Team

- **Ifeanyichukwu Emmanuel Onwo** (MrNetwork, [`mrnetwork0001`](https://github.com/mrnetwork0001)), lead.
- **Philip Promise** (GreatSage, [`GreatSage-dev`](https://github.com/GreatSage-dev)), development and testing ([docs/TEST-REPORT.md](docs/TEST-REPORT.md)).

Built with Claude Code; how, and where the team decided, is in [AI_USAGE.md](AI_USAGE.md).

## License

Apache-2.0 ([LICENSE](LICENSE)). `contracts/QorvaAnchorVerifier.sol` and `packages/qorva-cli` carry the same license.

---

Qorva is an independent entry in QoreChain's Build Before Q-Day and runs on testnet only. It has not been audited. Numbers on this page carry the date they were read (most recently 2026-12-02) and change as rollups settle new batches; the app's own endpoints are the current source.
