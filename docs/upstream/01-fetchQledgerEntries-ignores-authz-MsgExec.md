# [Draft, not filed] `fetchQledgerEntries` ignores `MsgPostRollupData` wrapped in authz `MsgExec`

> **Draft for the QoreChain RDK maintainers. Not filed.** A human on the Qorva team decides whether and where to file it.
>
> - Package: `@qorechain/rdk` **0.9.0** (`dist/index.js`, ESM build; the CJS build `dist/index.cjs` has the same code)
> - Repository: https://github.com/qorechain/qorechain-rdk (directory `packages/ts`, from the package's `repository` field)
> - Issues: https://github.com/qorechain/qorechain-rdk/issues (from the package's `bugs` field)
> - Network: testnet `qorechain-diana`, REST `https://api-testnet.qore.host` (the SDK's testnet preset)
> - Observed on rollup `wicketgate-pay` (qledger-v1, based), 2026-11-30

## Summary

`fetchQledgerEntries` matches an `rdk_data_posted` event to its payload by looking for `/qorechain.rdk.v1.MsgPostRollupData` among the transaction's **top-level** messages only. A post sent through authz (`/cosmos.authz.v1beta1.MsgExec` whose `msgs` holds the `MsgPostRollupData`) is accepted by the chain and emits a normal `rdk_data_posted` event. The reader can't find its payload, so any range that contains it throws:

```
qledger: post 43 is in transaction 7BFCDE967B6D21AFC18B90BE7F27CCF2C299ACBA650819D74F63723EF400FEA7 but its payload could not be matched
```

`fetchQledgerEntries` is also what `planQledgerBatch` uses to read the unconsumed range. So one authz-wrapped post blocks batch planning for every SDK-based sequencer of that rollup until someone settles the range with other tooling.

## Reproduction

Script: [`repro/authz-wrapped-post.mts`](repro/authz-wrapped-post.mts). It is read-only, imports only `@qorechain/rdk`, and runs against the public testnet.

```bash
# from a project that has @qorechain/rdk 0.9.0 installed (tsx resolves modules from the file's location)
npx tsx docs/upstream/repro/authz-wrapped-post.mts            # defaults to wicketgate-pay
```

What it does:
1. `rest.searchTxs("rdk_data_posted.rollup_id='wicketgate-pay'")`, then lists the posts whose top-level message is `MsgExec`.
2. Finds the batch whose inbox range covers that post (`rest.listBatches`).
3. Calls `fetchQledgerEntries(rest, { chainId, rollupId, from: batch.inboxStart, to: batch.inboxEnd, accFrom })`.
4. Runs the same reader with `MsgExec` flattened, chains the accumulator from genesis and checks every batch's range against the batch's on-chain `dataHash` with `inboxRangeHash`.

### Actual output (run 2026-11-30)

```
rollup wicketgate-pay: 74 rdk_data_posted txs, 1 post(s) wrapped in authz MsgExec
  seq 43  tx 7BFCDE967B6D21AFC18B90BE7F27CCF2C299ACBA650819D74F63723EF400FEA7  height 10346923
  top-level message types: ["/cosmos.authz.v1beta1.MsgExec"]
  inner MsgExec.msgs types:  ["/qorechain.rdk.v1.MsgPostRollupData"]

batch 12 settles inbox (42, 43], dataHash c67bc251b5942558e656520a413fb9c1b36a1b042933a5f498a139a7690f1b94, status finalized

[SDK] fetchQledgerEntries(rest, { rollupId: "wicketgate-pay", from: 42, to: 43 })
[SDK] threw: qledger: post 43 is in transaction 7BFCDE967B6D21AFC18B90BE7F27CCF2C299ACBA650819D74F63723EF400FEA7 but its payload could not be matched

[patched] batch 12 range (42, 43] recomputed inboxRangeHash c67bc251b5942558e656520a413fb9c1b36a1b042933a5f498a139a7690f1b94 -> matches on-chain dataHash
[patched] 76/76 batch ranges of wicketgate-pay hash to their on-chain dataHash (inbox read to sequence 164)
```

## Observed vs expected

- **Observed:** `fetchQledgerEntries` throws "payload could not be matched" for every range that includes inbox entry 43 of `wicketgate-pay`. The chain accepted that entry, and batch 12 (finalized) settled it.
- **Expected:** the entry is returned, as any other post is. With `MsgExec` flattened, entry 43's payload matches the event's `data_hash` and `poster`. The range hashes to batch 12's on-chain `dataHash`, and all 76 batch ranges of the rollup verify.

## Root cause

`node_modules/@qorechain/rdk/dist/index.js` (0.9.0), lines 2750–2765:

```js
  for (const tx of await rest.searchTxs(q("rdk_data_posted"))) {
    const height = BigInt(String(tx.height ?? "0"));
    const msgs = (tx.tx?.body?.messages ?? []).filter(
      (m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData"
    );
    for (const ev of tx.events ?? []) {
      if (ev.type !== "rdk_data_posted") continue;
      const a = attrs(ev);
      if (a.rollup_id !== input.rollupId) continue;
      const seq = BigInt(a.sequence ?? "0");
      if (seq <= from || seq > to) continue;
      const m = msgs.find((x) => {
        const d = b64(String(x.data ?? ""));
        return bytesToHex2(postedDataHash(d)) === a.data_hash && String(x.poster) === a.poster;
      });
      if (!m) throw new Error(`qledger: post ${seq} is in transaction ${tx.txhash} but its payload could not be matched`);
```

`msgs` only looks at `tx.body.messages`. With authz, the top-level message is `MsgExec` and the `MsgPostRollupData` is in `MsgExec.msgs`, which the REST tx endpoint returns already decoded as JSON with an `@type`. In 0.9.0 this is the only function that reads posted payloads from the tx index (`searchTxs` is called only here). `planQledgerBatch` calls it at line 2861:

```js
  const entries = await fetchQledgerEntries(rest, { chainId, rollupId, from: consumed, to: end, accFrom: inbox.consumedAcc });
```

## Proposed fix

Flatten `MsgExec` recursively before filtering. Nested `MsgExec` is legal. Sketch against the 0.9.0 dist; the TS source equivalent should be the same few lines:

```diff
+const AUTHZ_EXEC = "/cosmos.authz.v1beta1.MsgExec";
+function flattenMsgs(list) {
+  return list.flatMap((m) =>
+    m["@type"] === AUTHZ_EXEC && Array.isArray(m.msgs) ? flattenMsgs(m.msgs) : [m]
+  );
+}
 async function fetchQledgerEntries(rest, input) {
   ...
   for (const tx of await rest.searchTxs(q("rdk_data_posted"))) {
     const height = BigInt(String(tx.height ?? "0"));
-    const msgs = (tx.tx?.body?.messages ?? []).filter(
+    const msgs = flattenMsgs(tx.tx?.body?.messages ?? []).filter(
       (m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData"
     );
```

Matching stays as strict as before: the payload must hash to the event's `data_hash` and the inner message's `poster` must equal the event's `poster`. The accumulator check at the end of the function still verifies the result. Qorva's own reader uses this approach (`src/lib/replay-engine.ts`, `fetchWholeInbox`), and it gives 76/76 matching ranges on `wicketgate-pay`.

Consider a unit test with a fixture tx whose only message is a `MsgExec` wrapping a `MsgPostRollupData`, and another with a nested `MsgExec`.

## Impact

- **Liveness of SDK-based sequencers.** If a rollup's inbox accepts posts from arbitrary accounts (based sequencing), one authz-wrapped post in the unconsumed range makes `planQledgerBatch` throw. No SDK-based operator can then settle that rollup until the range is settled some other way.
- **Watchtowers / verifiers** built on `fetchQledgerEntries` can't re-read that range, so they can't re-execute the batch or build a fraud proof for it. A dishonest root over such a range would be harder to challenge with the stock SDK.
- Severity: availability/liveness. No safety issue in the reader: it throws rather than returning wrong data.

## Related (minor)

`q = (t) => \`${t}.rollup_id='${input.rollupId}'\`` interpolates the rollup id into the tx-search query unescaped. Valid rollup ids cannot contain quotes, but checking `isValidRollupId(input.rollupId)` first would make the query safe for callers who pass untrusted input.
