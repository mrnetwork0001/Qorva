# How AI was used to build Qorva

Qorva was built with **Claude Code**, Anthropic's agentic coding tool, running Anthropic's Claude models inside the team's VS Code. This file says what the AI did, what people decided, which guardrails we used (and where they bent), and where AI-driven verification caught real problems and where it did not.

- Team: **Ifeanyichukwu Emmanuel Onwo** (MrNetwork, GitHub `mrnetwork0001`), lead; **Philip Promise** (GreatSage, GitHub `GreatSage-dev`), development and testing.
- Build period: 2026-11-30 (first commit) – 2026-12-02
- Models: Anthropic **Claude Opus** and **Claude Fable**, switched between with Claude Code's `/model` (Claude Opus 5.5 and Claude Fable 5.2 in the final sessions).
- Share of code written by the AI vs by hand: the code, tests and documentation were written with Claude Code; the ideas came from the team brainstorming together. The team chose what to build, tested it on real devices and wallets, and made every call on keys, funds and publishing (see below). The split was not measured line by line.

## What the AI did

| Activity | How |
|---|---|
| **Architecture** | Helped design the structure that shipped: a reusable replay engine (`src/lib/replay-engine.ts`), and thin API routes that stream results (`/api/replay` emits NDJSON, one event per batch). A testnet sequencer that rebuilds its parent ledger from the chain with Replay and refuses to batch if its own roots don't replay (`replayOwnLedger`). |
| **SDK exploration** | The QoreChain SDKs were learned by reading their published type declarations and builds (`node_modules/@qorechain/rdk/dist/index.d.ts`, `index.js`), not from memory. The doc comments there (anchoring rules in `submitBatch`, `pqcKeypairFromEnv` derivations, `MsgRegisterPQCKeyV2` with proof of possession, posted-data retention) shaped the code and the threat model. |
| **Writing code and tests** | Code and tests across `src/lib`, `src/app/api`, `src/components`, `scripts/`, `contracts/` and `tests/` (124 tests at submission). |
| **Verifying against the live testnet** | Every feature was run against `qorechain-diana` rather than mocks. Examples: `npm run qorva:replay -- veil-pay-1` (8/8 roots match) and `-- wicketgate-pay` (76/76). Receipt verification includes a deliberately tampered copy that must fail, and `npm run qorva:crosscheck` compares Qorva's verdicts with QoreChain's own `qorollup` CLI. |
| **Parallel subagents** | Independent features were built at the same time by separate Claude Code subagents, each with a narrow brief and its own files: Rollup CI, the network health board, the batch debugger, the PQC hygiene score, the drills, and documentation (`THREAT_MODEL.md`, `LIMITS.md`, `docs/upstream/`). |
| **UI and end-to-end checks** | Headless-browser screenshots and scripted crawls of the live site on desktop and phone sizes (page errors, failed requests, content cut off on phones, dropdown behaviour), so the AI saw what it had built rather than assumed it rendered. |
| **Deployment** | Deployed qorva.dev to the team's VPS when asked (systemd units, Caddy site, a secret-free copy of the testnet state), checking the other sites on that server before and after each change. |
| **Upstream bug reports** | Drafted the two RDK issues in `docs/upstream/`, with minimal repro scripts that were run against the live testnet. The output pasted in the drafts is from those runs. |
| **Demo film** | Wrote and built the demo film in `video/` (Remotion, narration and music by ElevenLabs). Every figure in it is read back from the chain into `video/data/`; `video/README.md` lists the sources. |

## What people decided

- **Positioning**: Qorva as rollup developer tooling (Replay, receipts, watchtower, CI) rather than another app-chain, and the hackathon category.
- **Product choices**: which features to build, what to cut, and what the UI may claim.
- **Testing on real devices**: QoreX on Android and in the browser extension, Telegram alerts, phone layouts. Problems found there (for example QoreX refusing `x/rdk` messages, a dropdown closing instantly on Android) were fixed with the AI.
- **Funding and keys**: creating and funding the testnet operator account, and anything that spends QOR, including the fault-injection drill, run only on an explicit "run the drill".
- **What gets published**: commits, the repository, the deployment, the submission, and whether the `docs/upstream/` drafts are filed with QoreChain.

## Guardrails

1. **The AI never handled the operator's key.** `npm run qorva:operator -- --new` (`scripts/operator-key.mts`) generates it locally, writes it to `.env.local` with mode 600 and prints only the address; scripts load it, and it was never printed or copied. Two exceptions, both on testnet accounts, disclosed here: the AI passed the **watchtower's** mnemonic from `.env.local` into one dry run (`--dry-run` simulation, nothing printed or stored), and a team member sent the recovery phrase of their **own testnet wallet** in the chat so the AI could register its ML-KEM key with the SDK. That wallet is treated as testnet-only from then on.
2. **Commits, pushes and deploys only on a person's instruction.** The AI committed, pushed and deployed only when a team member asked, under that team member's own GitHub account. It did not push to a repository it wasn't asked to, change who can see the repository, or remove the site's password.
3. **Every on-chain claim needs evidence.** Any statement that something happened on chain must come with a tx hash, block height or a reproducible chain read: see [EVIDENCE.md](EVIDENCE.md) for qorva-l2, from creation to the fault-injection drill. Where a step has not happened, the docs say so: Qorva itself has never sent `MsgChallengeBatch` ([LIMITS.md](LIMITS.md)).
4. **Live chain data, not mocks.** Verdicts come from re-execution or chain reads. A value that wasn't measured is shown as unknown, not guessed.
5. **Narrow briefs for subagents.** Each agent owns specific files, and concurrent agents are told not to edit each other's files or shared config.

## Where AI verification caught real problems

- **Two SDK reader bugs.** Replaying real testnet rollups exposed two failures in `@qorechain/rdk` 0.9.0's `fetchQledgerEntries`:
  - Posts wrapped in authz `MsgExec` are ignored, so a valid inbox entry "could not be matched" (`wicketgate-pay`, entry 43).
  - Ranges whose posted-data record has been pruned can't be re-read ("the chain no longer holds the accumulator at 3" on `veil-pay-1`).

  Qorva works around both with its own reader (`fetchWholeInbox`), which flattens `MsgExec` and checks each range against the batch's on-chain `dataHash`. Drafts: [docs/upstream/](docs/upstream/).
- **On-chain vs local verification.** A fallback in the sandbox's batch anchoring had been reporting a *local* ML-DSA-87 check as if the testnet precompile `0x0A01` had verified it. It now records what actually happened: `verified`, `rejected`, `unreachable` (with the error) or `not-checked` (`produceAnchoredBatch` in `src/lib/qorva-appchain-node.ts`: "Never report a local check as an on-chain one").
- **QoreX could not sign rollup messages.** Testing on a phone showed QoreX refusing `MsgPostRollupData` ("cannot show what … does"). The team reported it; QoreChain shipped QoreX 1.2.6 and extension 0.4.6, which sign Qorva's `x/rdk` actions, and an Inbox post signed in QoreX is on chain (see the README's "QoreX and x/rdk messages").
- **End-to-end audits of the live site** found and fixed: random 502s behind the proxy (keep-alive shorter than Caddy's), the testnet page forgetting a drill once it resolved, a watchtower overview failing on one bad RPC call, raw REST errors shown to users, and layout overflow on phones.
- **Figures checked against the chain, not earlier notes.** Re-reading every transaction for the demo film caught a wrong size in the README (a sealed message is 3,614 bytes on chain, not 3,449).

## Where it did not, at first

AI-written code can overclaim like any other code, and some of it got through. Writing the threat model ([THREAT_MODEL.md §8](THREAT_MODEL.md)) turned up these four; all four have since been fixed, and [LIMITS.md](LIMITS.md) records each fix:

- The watchtower fleet table's `anchorStatus` was hard-coded; it is now measured against the chain's latest anchor, and a failed lookup shows "unknown".
- Any error in a per-batch watchtower audit was reported as "unanchored"; now only a missing anchor is, and network errors surface as errors.
- A Replay range that failed the `dataHash` check was displayed but not counted as a failure; it now counts as a divergence.
- `POST /api/testnet` accepted requests without an `Origin` header; it now answers only on localhost with a same-origin `Origin`, and the server binds to 127.0.0.1.

AI assistance doesn't remove the need for review. Qorva has had no third-party audit.
