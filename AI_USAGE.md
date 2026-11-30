# How AI was used to build Qorva

Qorva was built with **Claude Code**, Anthropic's agentic coding tool, running Anthropic's Claude Opus model inside the team's VS Code. This file says what the AI did, what people decided, which guardrails we used, and where AI-driven verification caught real problems and where it did not.

> Placeholders the team must fill in before submission are marked **[TODO]**.

- Team: **[TODO: names / handles]**
- Build period: **[TODO: start date]** – 2026-12-02
- Exact model versions used over the project: **[TODO: e.g. from Claude Code session logs]**
- Rough share of code written by the AI vs by hand: **[TODO: the team's own estimate; we have not measured it]**

## What the AI did

| Activity | How |
|---|---|
| **Architecture** | Helped design the structure that shipped: a reusable replay engine (`src/lib/replay-engine.ts`), and thin API routes that stream results (`/api/replay` emits NDJSON, one event per batch). A testnet sequencer that rebuilds its parent ledger from the chain with Replay and refuses to batch if its own roots don't replay (`replayOwnLedger`). |
| **SDK exploration** | The QoreChain SDKs were learned by reading their published type declarations and builds (`node_modules/@qorechain/rdk/dist/index.d.ts`, `index.js`), not from memory. The doc comments there (anchoring rules in `submitBatch`, `pqcKeypairFromEnv` derivations, `MsgRegisterPQCKeyV2` with proof of possession, posted-data retention) shaped the code and the threat model. |
| **Writing code and tests** | Code and tests across `src/lib`, `src/app/api`, `src/components`, `scripts/`, `contracts/` and `tests/`. The split between AI-written and hand-written code is the **[TODO]** estimate above. |
| **Verifying against the live testnet** | Every feature was run against `qorechain-diana` rather than mocks. Examples: `npm run qorva:replay -- veil-pay-1` (8/8 roots match) and `-- wicketgate-pay` (76/76). Receipt verification includes a deliberately tampered copy that must fail. |
| **Parallel subagents** | Independent features were built at the same time by separate Claude Code subagents, each with a narrow brief and its own files: Rollup CI, the network health board, the batch debugger, the PQC hygiene score, the drills, and this documentation (`THREAT_MODEL.md`, `LIMITS.md`, this file, `docs/upstream/`). |
| **UI checks** | Headless-browser screenshots of the pages, so the AI could see what it had built rather than assume it rendered. |
| **Upstream bug reports** | Drafted the two RDK issues in `docs/upstream/`, with minimal repro scripts that were run against the live testnet. The output pasted in the drafts is from those runs. |

## What people decided

- **Positioning**: Qorva as rollup developer tooling (Replay, receipts, watchtower, CI) rather than another app-chain, and the hackathon category.
- **Product choices**: which features to build, what to cut, and what the UI may claim.
- **Funding and keys**: creating and funding the testnet operator account, and anything that spends QOR.
- **What gets published**: commits, the repository, the submission, and whether the `docs/upstream/` drafts are filed with QoreChain.

## Guardrails

1. **The AI never handles the operator mnemonic.** `npm run qorva:operator -- --new` (`scripts/operator-key.mts`) generates the key locally, writes it to `.env.local` with mode 600 and prints only the address. Agents are told not to read or edit `.env.local`. **[TODO: the team confirms this held for the whole project.]**
2. **No commits or pushes without a human.** Agents write to the working tree only. At the time of writing the repository has no commits; the team makes them.
3. **Every on-chain claim needs evidence.** Any statement that something happened on chain must come with a tx hash, block height or a reproducible chain read. Where there is none yet, the docs say so: `qorva-l2` has no transactions until it is funded ([LIMITS.md](LIMITS.md)).
4. **Live chain data, not mocks.** Verdicts come from re-execution or chain reads. A value that wasn't measured should be shown as unknown, not guessed.
5. **Narrow briefs for subagents.** Each agent owns specific files, and concurrent agents are told not to edit each other's files or shared config.

## Where AI verification caught real problems

- **Two SDK reader bugs.** Replaying real testnet rollups exposed two failures in `@qorechain/rdk` 0.9.0's `fetchQledgerEntries`:
  - Posts wrapped in authz `MsgExec` are ignored, so a valid inbox entry "could not be matched" (`wicketgate-pay`, entry 43).
  - Ranges whose posted-data record has been pruned can't be re-read ("the chain no longer holds the accumulator at 3" on `veil-pay-1`).

  Qorva works around both with its own reader (`fetchWholeInbox`), which flattens `MsgExec` and checks each range against the batch's on-chain `dataHash`. Drafts: [docs/upstream/](docs/upstream/).
- **On-chain vs local verification.** A fallback in the sandbox's batch anchoring had been reporting a *local* ML-DSA-87 check as if the testnet precompile `0x0A01` had verified it. It now records what actually happened: `verified`, `rejected`, `unreachable` (with the error) or `not-checked` (`produceAnchoredBatch` in `src/lib/qorva-appchain-node.ts`: "Never report a local check as an on-chain one").

## Where it did not (yet)

AI-written code can overclaim like any other code, and some of it got through. Writing the threat model turned up these items. They are listed in [THREAT_MODEL.md §8](THREAT_MODEL.md) and were open when this was written:

- The watchtower fleet table's `anchorStatus` is hard-coded ("verified" for every rollup except `quill-ledger-1`), not measured.
- Any error in a per-batch watchtower audit is reported as "unanchored".
- A Replay range that fails the `dataHash` check is displayed but not counted as a failure.
- `POST /api/testnet` accepts requests without an `Origin` header while the dev server listens on all interfaces.

AI assistance doesn't remove the need for review. Qorva has had no third-party audit.
