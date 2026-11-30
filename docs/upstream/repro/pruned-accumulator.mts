/**
 * Repro: fetchQledgerEntries cannot re-read a settled range once the chain has pruned the
 * posted-data record (and its inbox accumulator) at the range end, although the batch's
 * own on-chain dataHash would verify the same entries.
 *
 *   npx tsx docs/upstream/repro/pruned-accumulator.mts [rollup-id]
 *
 * Uses only @qorechain/rdk (0.9.0) against the public testnet (qorechain-diana).
 * Read-only: sends no transactions.
 */
import {
  createRdkClient,
  fetchQledgerEntries,
  qledgerAccumulate,
  inboxRangeHash,
  postedDataHash,
  encodeQledgerDeposit,
  hexToBytes,
  bytesToHex,
  isRestNotFound,
  EMPTY_INBOX_ACC,
  QLEDGER_DEPOSIT_POSTER_PREFIX,
  type QledgerEntry,
} from "@qorechain/rdk";

const CHAIN_ID = "qorechain-diana";
const rollupId = process.argv[2] ?? "veil-pay-1";
const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;

const [params, height, inbox] = await Promise.all([rest.getParams(), rest.getLatestHeight(), rest.getInbox(rollupId)]);
const batches = [...(await rest.listBatches(rollupId))].sort((a, b) => a.batchIndex - b.batchIndex);
console.log(
  `rollup ${rollupId}: ${batches.length} batches, inbox head ${inbox.headSequence}, chain height ${height}, ` +
    `postedDataRetentionBlocks ${params.postedDataRetentionBlocks ?? "(not reported)"}`
);

// 1. Which range ends does the chain still hold a posted-data record (inbox_acc) for?
for (const b of batches) {
  let held: string;
  try {
    const pd = await rest.getPostedData(rollupId, b.inboxEnd);
    held = `held (inbox_acc ${pd.inboxAcc.slice(0, 16)}…, posted at height ${pd.height})`;
  } catch (e) {
    held = isRestNotFound(e) ? "NOT held (404)" : `error: ${(e as Error).message}`;
  }
  console.log(`  batch ${b.batchIndex}  inbox (${b.inboxStart}, ${b.inboxEnd}]  submitted at ${b.submittedAt}  posted_data[${b.inboxEnd}]: ${held}`);
}

// 2. SDK reader on the first batch's range (accFrom at sequence 0 is EMPTY_INBOX_ACC by definition).
const first = batches[0];
console.log(`\n[SDK] fetchQledgerEntries(rest, { rollupId: "${rollupId}", from: ${first.inboxStart}, to: ${first.inboxEnd}, accFrom: EMPTY_INBOX_ACC })`);
try {
  const entries = await fetchQledgerEntries(rest, {
    chainId: CHAIN_ID,
    rollupId,
    from: first.inboxStart,
    to: first.inboxEnd,
    accFrom: EMPTY_INBOX_ACC,
  });
  console.log(`[SDK] returned ${entries.length} entries: bug NOT reproduced`);
} catch (e) {
  console.log(`[SDK] threw: ${(e as Error).message}`);
}

// 3. Expected behaviour: the entries are still in the tx index, and every batch commits
//    dataHash = inboxRangeHash(from, to, accFrom, accTo). Chaining the accumulator from
//    genesis verifies each range without any retained posted-data record.
type Tx = { height: string; tx?: { body?: { messages?: Array<Record<string, unknown>> } }; events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }> };
const attrs = (ev: { attributes?: Array<{ key: string; value?: string }> }) =>
  Object.fromEntries((ev.attributes ?? []).map((a) => [String(a.key), String(a.value ?? "")]));
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bySeq = new Map<number, QledgerEntry>();
for (const t of (await rest.searchTxs(`rdk_data_posted.rollup_id='${rollupId}'`)) as unknown as Tx[]) {
  const msgs = (t.tx?.body?.messages ?? []).filter((m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData");
  for (const ev of t.events ?? []) {
    if (ev.type !== "rdk_data_posted") continue;
    const a = attrs(ev);
    if (a.rollup_id !== rollupId) continue;
    const m = msgs.find((x) => bytesToHex(postedDataHash(b64(String(x.data ?? "")))) === a.data_hash && String(x.poster) === a.poster);
    if (m) bySeq.set(Number(a.sequence), { height: BigInt(t.height), poster: a.poster, payload: b64(String(m.data)) });
  }
}
for (const t of (await rest.searchTxs(`rdk_rollup_deposit.rollup_id='${rollupId}'`)) as unknown as Tx[]) {
  for (const ev of t.events ?? []) {
    if (ev.type !== "rdk_rollup_deposit") continue;
    const a = attrs(ev);
    if (a.rollup_id !== rollupId) continue;
    bySeq.set(Number(a.sequence), {
      height: BigInt(t.height),
      poster: QLEDGER_DEPOSIT_POSTER_PREFIX + a.depositor,
      payload: encodeQledgerDeposit(hexToBytes(a.account), BigInt((a.amount ?? "0").replace(/uqor$/, ""))),
    });
  }
}
let acc: Uint8Array = EMPTY_INBOX_ACC;
let seq = 0;
let ok = 0;
for (const b of batches) {
  if (b.inboxStart !== seq) {
    console.log(`[patched] gap at batch ${b.batchIndex}; stopping`);
    break;
  }
  const entries: QledgerEntry[] = [];
  for (let s = seq + 1; s <= b.inboxEnd; s++) {
    const e = bySeq.get(s);
    if (!e) throw new Error(`[patched] inbox entry ${s} not in the tx index`);
    entries.push(e);
  }
  const accTo = qledgerAccumulate({ chainId: CHAIN_ID, rollupId, from: seq, accFrom: acc, entries }) as Uint8Array;
  const h = bytesToHex(inboxRangeHash({ chainId: CHAIN_ID, rollupId, from: BigInt(seq), to: BigInt(b.inboxEnd), accFrom: acc, accTo }));
  const match = h === (b.dataHash ?? "").replace(/^0x/, "").toLowerCase();
  if (match) ok++;
  console.log(`[patched] batch ${b.batchIndex} (${seq}, ${b.inboxEnd}] ${entries.length} entries  inboxRangeHash ${h.slice(0, 16)}…  ${match ? "== on-chain dataHash" : "!= on-chain dataHash " + b.dataHash}`);
  acc = accTo;
  seq = b.inboxEnd;
}
console.log(`[patched] ${ok}/${batches.length} batch ranges verified against their on-chain dataHash`);
console.log(`[patched] final accumulator ${bytesToHex(acc)} ${bytesToHex(acc) === inbox.headAcc.replace(/^0x/, "").toLowerCase() ? "==" : "!="} chain inbox headAcc`);
