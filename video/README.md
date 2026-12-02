# Qorva demo film (Build Before Q-Day, Protocol Builders)

A 2:43 film made with [Remotion](https://www.remotion.dev) for the judges of QoreChain's Developer Fest *Build Before Q-Day*. It opens on Qorva breaking its own rollup on purpose (the fault-injection drill, caught one block later), shows why an optimistic rollup needs somebody to re-execute it, why QoreChain makes that check possible, then Qorva: how it works, Replay, Verify, Watch, the QoreX actions, the on-chain proof, what makes it different and what is next.

Published: https://www.youtube.com/watch?v=cF-7LCt3Rq0

Deliverables (after the final render): `out/qorva-demo-4k.mp4`, `out/qorva-thumbnail.png` and `.jpg`; title, description, explorer links and chapters in `youtube.txt`. Drafts are kept as `out/draft-v1.mp4`, `out/draft-v2.mp4`, …

## What is real

Every figure on screen is quoted from `data/` (never typed into a scene by hand), and every hash is read back from QoreChain testnet over public REST (`https://api-testnet.qore.host`).

- **Transactions** (`data/onchain.json`, `node scripts/onchain.mjs`, read 2026-12-01 21:3x UTC):
  - Cold open, the fault-injection drill (run on the project owner's explicit go-ahead): qorva-l2 batch 1 with a deliberately false state root, block 11,110,356, 2026-12-01 21:49:25 UTC, `38B31AEF…7DF1DD`; challenged **one block later by an independent watcher** (`qor1ua2dl0…`, not Qorva's watchtower), block 11,110,357, 21:49:26 UTC, `6B8154A4…7EC954`; the chain's `rdk_fraud_upheld` event: 1,000 QOR slashed, 500 to the challenger, 500 burned. The film says "a watcher", never that Qorva challenged.
  - Qorva's alert (`data/alert.json`, from the alert worker's log on the qorva.dev server): CRITICAL "Fraud challenge upheld on qorva-l2 #1", sent to Telegram at 21:49:36 UTC, 10 s after the challenge block; the alert text on screen is the worker's own message (the submitter address shortened).
  - The QoreX scene's challenge panel is a different, earlier real challenge: **bergwacht-1 batch 2**, block 11,108,242, 20:57:53 UTC, `A07740C7…7DAC24` (1,000 QOR slashed, 500 to the challenger), labelled on screen as another watcher's.
  - qorva-l2 batch 0 anchored with ML-DSA-87: block 11,040,338, 2026-11-30 17:24:24 UTC, `5FFEAC85…0CEEAD`; withdrawals paid on L1: 0.3 QOR (block 11,042,817, `C8A55DED…E047A3`) and 0.2 QOR (block 11,042,819, `BB27E4D1…3DD7B8`).
  - Inbox post signed in QoreX 1.2.6 on Android: block 11,078,365, 2026-12-01 08:49:21 UTC, `A4F7629C…4FA548`.
  - ML-KEM-1024 key registered for that QoreX account with the SDK: block 11,108,461, 21:03:13 UTC, `474C6EC0…9523A7`.
  - Message sealed to two ML-KEM-1024 keys and signed in QoreX: block 11,108,526, 21:04:48 UTC, `D9526CA0…A04802`, 3,614 bytes on chain; opened on the phone with the recipient's key.
  - qorva-l2's five inbox entries before batch 0 at their L1 heights (11,040,324 / 326 deposits, 329 the L2 transfer, 331 / 334 withdrawals) come from the repository README's table.
- **Live totals** (`data/live.json`, read from qorva.dev right after the drill): network board generated 21:50:45 UTC: 26 rollups, 21 qledger-v1, 4,259 settled batches, **4,258 reproduced, 0 diverged**, every one with its inbox range checked against `dataHash`; bounties re-read from chain 21:50:57 UTC: **49** upheld fraud challenges (the drill's included), 49,000 QOR slashed, 24,500 QOR paid to 13 challengers. These numbers keep moving; the film quotes this one read.
- **The receipt** (`data/receipt-setoff-1-113.json`, `/api/receipt?rollup=setoff-1&batch=113`): six checks pass; the tampered copy (one hex digit of the root changed) passes only the rollup-layer binding, the other five fail.
- **The CLI** (`data/cli-setoff-1.txt` / `.json`): `node packages/qorva-cli/dist/cli.js replay setoff-1`, run 2026-12-01 21:36 UTC, exit 0: 145/145 roots reproduce, 3,280 inbox entries, 0 diverge, 7.8 s. The first output line is shortened after "145 batches" to fit the frame. `data/cli-qorva-l2.txt` is the same for qorva-l2 (1/1, root `0x060c5751…b4e93b35`, which equals the chain's).
- **Footage:** headless Chrome at 1600×900, device scale 2 (`scripts/capture.mjs`), recorded 2026-12-01 about 21:40–21:55 UTC from https://qorva.dev and https://explore.qore.network (testnet). No writes: page views, scrolls, an Exits look-up, and an Inbox message sealed in the browser with no wallet connected (nothing signed or posted).
- **Telegram:** the bot clip is cut from the project owner's own phone screen recording (2026-12-01 21:54 local), 24.8 s, cropped to the Qorva Alerts chat only (`/start`, the command list, `/watch qorva-l2`, "Watching qorva-l2"). Nothing else from that recording is used: QoreX blocks screen capture, and the rest showed personal chats.
- **Illustration:** none left. QoreChain's scene 2 uses qorva-l2's real inbox heights; scene 3's bracket from five inbox entries to one `dataHash` is a drawing of a real batch (batch 0 of qorva-l2, entries (0,5]).
- **Verdicts** are drawn as Qorva's own README badge (`/badge/<rollup>.svg`: a dark label segment and a green or red result segment), not a stamp.
- **Logos:** QoreChain's wordmark and ring icon from this repository (`public/brand/qorechain-logo-white.png`, `qorex.png`), unaltered. QoreX's app icon is QoreChain's ring; the film names QoreX in text beside it. Qorva's mark is drawn from `src/app/icon.svg` (the 3×3 lattice with one signed path).
- **What the film says about QoreX** comes from QoreChain's reply of 2026-12-01: QoreX 1.2.6 (Google Play) and extension 0.4.6 show and sign `MsgPostRollupData`, `MsgExecuteWithdrawal`, `MsgChallengeBatch` and `MsgDepositToRollup`.
- **Narration, music and sound:** ElevenLabs. The narrator is Eric (`eleven_multilingual_v2`); the score is ElevenLabs Music; the 16 effects are ElevenLabs sound generation, each placed on a visible cause (a flap flipping, a stamp, a row ticking, the mark locking).
- **Spoken spellings** (`say` in `script.json`): Qorva "Korva", QOR "kor", QoreChain "Core Chain", QoreX "Core X", ML-DSA-87 "M L D S A eighty-seven", ML-KEM "M L Kem". `scripts/timing.mjs` maps them back to the written form on screen.

## Build it

The ElevenLabs key is read at runtime from `~/.config/elevenlabs/.env` and never stored here. The film lives in `video/`, outside the app's TypeScript and deploys.

```
npm install                                                    # or copy node_modules from a sibling film
node scripts/onchain.mjs                                       # chain and live data (read-only)
npm run vo && npm run music && npm run sfx && npm run timing   # audio and timing
npm run capture && npm run encode                              # live footage (no writes)
npm run studio                                                 # preview
npm run draft                                                  # half-scale check render
npm run render4k && npm run finish && npm run poster           # 4K master at -14 LUFS, thumbnail
```
