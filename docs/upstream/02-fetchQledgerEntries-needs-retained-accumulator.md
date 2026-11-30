# [Draft, not filed] `fetchQledgerEntries` can't re-read settled ranges once the posted-data record is pruned, though the batch's `dataHash` would verify them

> **Draft for the QoreChain RDK maintainers. Not filed.** A human on the Qorva team decides whether and where to file it.
>
> - Package: `@qorechain/rdk` **0.9.0** (`dist/index.js`; same code in `dist/index.cjs`)
> - Repository: https://github.com/qorechain/qorechain-rdk (directory `packages/ts`, from the package's `repository` field)
> - Issues: https://github.com/qorechain/qorechain-rdk/issues (from the package's `bugs` field)
> - Network: testnet `qorechain-diana`, REST `https://api-testnet.qore.host`; chain param `postedDataRetentionBlocks` = 648000
> - Observed on rollup `veil-pay-1` (qledger-v1, based, 8 finalized batches), 2026-11-30

## Summary

`fetchQledgerEntries` checks the entries it reads by comparing their accumulator with the chain's **posted-data record at `to`** (`GET /qorechain/rdk/v1/posted_data/{rollup}/{to}` → `inbox_acc`). If that record is gone, it falls back to the inbox head only when `to` is the head. Posted-data records are pruned after the retention window (648,000 blocks on testnet). After that, every settled range of an older rollup becomes unreadable through the SDK:

```
qledger: the chain no longer holds the accumulator at 3, so the entries cannot be checked
```

The entries are still in the tx index. Every settled batch also carries an on-chain commitment to exactly those entries: its `dataHash` = `inboxRangeHash(chainId, rollupId, from, to, accFrom, accTo)`. That commitment binds both accumulators, so the range can be verified without any retained posted-data record.

## Reproduction

Script: [`repro/pruned-accumulator.mts`](repro/pruned-accumulator.mts). It is read-only, imports only `@qorechain/rdk`, and runs against the public testnet.

```bash
# from a project that has @qorechain/rdk 0.9.0 installed (tsx resolves modules from the file's location)
npx tsx docs/upstream/repro/pruned-accumulator.mts           # defaults to veil-pay-1
```

What it does:
1. For each batch, checks whether `rest.getPostedData(rollup, batch.inboxEnd)` still exists.
2. Calls `fetchQledgerEntries(rest, { chainId, rollupId, from: 0, to: 3, accFrom: EMPTY_INBOX_ACC })` for batch 0. `accFrom` is unambiguous at sequence 0.
3. Reads the same entries from the tx index, chains the accumulator from genesis, and checks every batch's range against that batch's on-chain `dataHash` with `inboxRangeHash`.

### Actual output (run 2026-11-30)

```
rollup veil-pay-1: 8 batches, inbox head 21, chain height 11036573, postedDataRetentionBlocks 648000
  batch 0  inbox (0, 3]  submitted at 10303842  posted_data[3]: NOT held (404)
  batch 1  inbox (3, 4]  submitted at 10313344  posted_data[4]: NOT held (404)
  batch 2  inbox (4, 5]  submitted at 10320478  posted_data[5]: NOT held (404)
  batch 3  inbox (5, 11]  submitted at 10333503  posted_data[11]: NOT held (404)
  batch 4  inbox (11, 12]  submitted at 10342705  posted_data[12]: NOT held (404)
  batch 5  inbox (12, 17]  submitted at 10394284  posted_data[17]: held (inbox_acc 1b7dea83d2b33f01…, posted at height 10394279)
  batch 6  inbox (17, 19]  submitted at 10458221  posted_data[19]: held (inbox_acc 49db9707081b2c6f…, posted at height 10458203)
  batch 7  inbox (19, 21]  submitted at 10496699  posted_data[21]: held (inbox_acc 8db5a668f082144e…, posted at height 10496676)

[SDK] fetchQledgerEntries(rest, { rollupId: "veil-pay-1", from: 0, to: 3, accFrom: EMPTY_INBOX_ACC })
[SDK] threw: qledger: the chain no longer holds the accumulator at 3, so the entries cannot be checked
[patched] batch 0 (0, 3] 3 entries  inboxRangeHash 0ef5a679e93e7028…  == on-chain dataHash
[patched] batch 1 (3, 4] 1 entries  inboxRangeHash 369fe67f03128f45…  == on-chain dataHash
[patched] batch 2 (4, 5] 1 entries  inboxRangeHash 0e877528ab44fd79…  == on-chain dataHash
[patched] batch 3 (5, 11] 6 entries  inboxRangeHash b281ff712222d564…  == on-chain dataHash
[patched] batch 4 (11, 12] 1 entries  inboxRangeHash ff46a9a313a850ed…  == on-chain dataHash
[patched] batch 5 (12, 17] 5 entries  inboxRangeHash f96d0839d993bd6a…  == on-chain dataHash
[patched] batch 6 (17, 19] 2 entries  inboxRangeHash 77c4091f70adda24…  == on-chain dataHash
[patched] batch 7 (19, 21] 2 entries  inboxRangeHash ecfab89703f8ae94…  == on-chain dataHash
[patched] 8/8 batch ranges verified against their on-chain dataHash
[patched] final accumulator 8db5a668f082144e59db60ce7d053741fac44e152635717e61a21a472638ae21 == chain inbox headAcc
```

The records that are gone are the ones older than the retention window. The most recent pruned one (sequence 12) and the oldest held one (sequence 17, posted at height 10394279) bracket 648,000 blocks before the chain height of 11036573. Batches 5–7 can still be read through the SDK today. They will stop being readable once their records age out.

## Observed vs expected

- **Observed:** `fetchQledgerEntries` throws for batches 0–4 of `veil-pay-1` (five of the eight finalized batches), and it will throw for the rest once they are older than 648,000 blocks.
- **Expected:** a settled range can be read back and verified for as long as the tx index serves its transactions. The batch's on-chain `dataHash` is a sufficient check. Applied to all 8 batches, it verifies every range, and the chained accumulator ends equal to the chain's current `headAcc`.

## Root cause

`node_modules/@qorechain/rdk/dist/index.js` (0.9.0), lines 2791–2803:

```js
  const accTo = bytesToHex2(qledgerAccumulate({ ...input, entries }));
  let want;
  try {
    want = (await rest.getPostedData(input.rollupId, to)).inboxAcc;
  } catch (err) {
    if (!isRestNotFound(err)) throw err;
    const inbox = await rest.getInbox(input.rollupId);
    if (BigInt(inbox.headSequence) === to) want = inbox.headAcc;
  }
  if (!want) throw new Error(`qledger: the chain no longer holds the accumulator at ${to}, so the entries cannot be checked`);
  if (want.replace(/^0x/, "").toLowerCase() !== accTo) {
    throw new Error(`qledger: the entries read back for ${input.rollupId} do not match the chain's inbox accumulator at ${to}`);
  }
```

The only acceptable checks are the posted-data record at `to` and the inbox head. The batch commitment (`BatchView.dataHash`) is never considered. A related problem: the caller must supply `accFrom`, and for an old range the chain no longer holds that either (`getPostedData(rollup, from)` is also pruned). So a caller can't even build the right input without walking from genesis.

This is fine for `planQledgerBatch`, which reads the fresh unconsumed range. It rules out replays, audits, watchtowers and fraud-proof tooling for any batch older than the retention window. That window (≈7.5 days at one block per second) is the period during which such tools most often need to run from genesis.

## Proposed fix

Verify against the batch's committed `dataHash` when the posted-data record is gone. Since `inboxRangeHash` commits to `from`, `to`, `accFrom` and `accTo`, a match proves that the entries and the caller's `accFrom` are what the chain committed, assuming SHA-256 collision resistance.

1. Accept an optional expected range commitment:

```diff
 async function fetchQledgerEntries(rest, input) {
   ...
   const accTo = bytesToHex2(qledgerAccumulate({ ...input, entries }));
+  if (input.dataHash) {
+    // A settled batch's data_hash binds (from, to, accFrom, accTo): sufficient on its own.
+    const range = bytesToHex2(inboxRangeHash({
+      chainId: input.chainId, rollupId: input.rollupId, from, to, accFrom: input.accFrom, accTo,
+    }));
+    if (range !== String(input.dataHash).replace(/^0x/, "").toLowerCase()) {
+      throw new Error(`qledger: the entries read back for ${input.rollupId} (${from}, ${to}] do not hash to the batch's data_hash`);
+    }
+    return entries;
+  }
   let want;
   try {
     want = (await rest.getPostedData(input.rollupId, to)).inboxAcc;
```

   with the declaration extended to `input: { …; dataHash?: Uint8Array | string }`.

2. Add a history reader so callers don't need `accFrom` for old ranges: read the inbox once, walk `listBatches` from `EMPTY_INBOX_ACC`, verify each range with (1), and carry `accTo` forward as the next `accFrom`. Qorva does this in `src/lib/replay-engine.ts` (`fetchWholeInbox` + the loop in `replayRollup`, which computes `inboxVerified`). It replays `veil-pay-1` 8/8 and `wicketgate-pay` 76/76 with every range matching. Sketch:

```ts
export async function* qledgerHistory(rest: RestClient, chainId: string, rollupId: string) {
  const batches = [...(await rest.listBatches(rollupId))].sort((a, b) => a.batchIndex - b.batchIndex);
  let acc: Uint8Array | string = EMPTY_INBOX_ACC;
  for (const b of batches) {
    const entries = await fetchQledgerEntries(rest, {
      chainId, rollupId, from: b.inboxStart, to: b.inboxEnd, accFrom: acc, dataHash: b.dataHash,
    });
    acc = qledgerAccumulate({ chainId, rollupId, from: b.inboxStart, accFrom: acc, entries });
    yield { batch: b, entries };
  }
}
```

(In practice the history reader should call `searchTxs` once for the whole rollup and slice per range, instead of re-querying the tx index per batch as `fetchQledgerEntries` does today.)

## Impact

- **Watchtowers, explorers, auditors and replay tools** using the SDK can't re-execute a rollup from genesis once its early batches are older than about 648,000 blocks. Any new verifier that joins late can't reconstruct state through the SDK.
- **Fraud-proof preparation** for any batch whose range end has aged out fails, although a challenge would be limited to the challenge window anyway. The main concern is independent verification of history and state reconstruction.
- No safety issue in the reader: it throws rather than returning unverified data. The fix keeps it strict by verifying against an on-chain commitment that lives as long as the batch record.
- Open question for maintainers: testnet params report `finalizedBatchRetentionBlocks` = 432000, yet `listBatches("veil-pay-1")` still returns batch 0 with its `dataHash`, 732,731 blocks after it was submitted (10303842 → 11036573). If finalized batch records can be pruned, a genesis replay would also need a durable source for old `dataHash` values (e.g. the `MsgSubmitBatch` transactions in the tx index).
- Still required: the node's tx index (block history) must keep the posting transactions. That is a separate, operational retention question.
