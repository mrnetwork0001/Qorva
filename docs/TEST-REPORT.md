# Qorva testnet test report

Tester: GreatSage-dev
Date (UTC): 2026-12-02
Device and browser: not recorded
QoreX version (app or extension): not recorded

Results from the test guide (`Qorva-test-guide.pdf`), run on the live site, https://qorva.dev.

| Test | What | Result | Notes |
| --- | --- | --- | --- |
| T1 | Open the site, password, home page | pass | |
| T2 | Network board | pass | |
| T3 | Replay veil-pay-1 (8 of 8), dropdown stays open | pass | |
| T4 | Debugger qorva-l2 batch 0, entries 1 to 5 fit the screen | pass | |
| T5 | Receipt setoff-1/113: valid; tampered copy not valid | pass | |
| T6 | Watchtower: dual-lane audit, anchor verified | pass | |
| T7 | What-if on qorva-l2: deposit, transfer, withdraw, run | pass | |
| T8 | Bounties: list and explorer link on testnet | pass | |
| T9 | Exits look-up of the qorva-l2 operator: 0.3 and 0.2 QOR claimed | pass | |
| T10 | Testnet rollup page and explorer links | pass | |
| T11 | Telegram bot: /help, /watch qorva-l2, /list, /status, /watch all, /unwatch | pass | |
| T12 | Connect QoreX, My account | pass | |
| T13 | Sealed message signed in QoreX | pass | transaction hash not recorded |
| T14 | Phone layout: no sideways scroll, dropdowns stay open | fail, fixed | On a phone, the connected-wallet row at the top of the console's More screen used the address as its title, and its description ran off the edge. Changed to "My account" with the address and "connected" underneath (commit `30ed7b3`), live on qorva.dev. |
| T15 | Disconnect and reconnect | pass | |

T13 transaction hash: not recorded

Problems found:

1. T14, phone: the connected-wallet row on More ran off the screen. Fixed in `30ed7b3`.

Alongside this manual run, an automated end-to-end audit of qorva.dev (38 pages and console views on desktop and phone, 24 APIs and badges, 138 internal links) found and fixed five more issues: commits `3f05cde`, `28ededb`, `9ed24f2`, `8c368f4` and `ac654fd` on `main`.
