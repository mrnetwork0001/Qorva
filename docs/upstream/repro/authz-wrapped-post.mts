/**
 * Repro: fetchQledgerEntries does not see MsgPostRollupData wrapped in authz MsgExec.
 *
 *   npx tsx docs/upstream/repro/authz-wrapped-post.mts [rollup-id]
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
  EMPTY_INBOX_ACC,
  QLEDGER_DEPOSIT_POSTER_PREFIX,
  type QledgerEntry,
} from "@qorechain/rdk";

const CHAIN_ID = "qorechain-diana";
const rollupId = process.argv[2] ?? "wicketgate-pay";
const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;

type Msg = Record<string, unknown>;
type Tx = {
  txhash: string;
  height: string;
  tx?: { body?: { messages?: Msg[] } };
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};
const attrs = (ev: { attributes?: Array<{ key: string; value?: string }> }) =>
  Object.fromEntries((ev.attributes ?? []).map((a) => [String(a.key), String(a.value ?? "")]));
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// 1. Find posts whose MsgPostRollupData sits inside /cosmos.authz.v1beta1.MsgExec.
const posts = (await rest.searchTxs(`rdk_data_posted.rollup_id='${rollupId}'`)) as unknown as Tx[];
const wrapped: Array<{ txhash: string; height: string; seq: number }> = [];
for (const tx of posts) {
  const top = tx.tx?.body?.messages ?? [];
  if (!top.some((m) => m["@type"] === "/cosmos.authz.v1beta1.MsgExec")) continue;
  for (const ev of tx.events ?? []) {
    if (ev.type !== "rdk_data_posted") continue;
    const a = attrs(ev);
    if (a.rollup_id === rollupId) wrapped.push({ txhash: tx.txhash, height: tx.height, seq: Number(a.sequence) });
  }
}
console.log(`rollup ${rollupId}: ${posts.length} rdk_data_posted txs, ${wrapped.length} post(s) wrapped in authz MsgExec`);
for (const w of wrapped) console.log(`  seq ${w.seq}  tx ${w.txhash}  height ${w.height}`);
if (!wrapped.length) {
  console.log("No authz-wrapped post found: the bug cannot be shown on this rollup.");
  process.exit(0);
}
const target = wrapped[0];
const tx = posts.find((t) => t.txhash === target.txhash)!;
console.log(`  top-level message types: ${JSON.stringify((tx.tx?.body?.messages ?? []).map((m) => m["@type"]))}`);
const inner = (tx.tx?.body?.messages ?? []).flatMap((m) => (Array.isArray(m.msgs) ? (m.msgs as Msg[]) : []));
console.log(`  inner MsgExec.msgs types:  ${JSON.stringify(inner.map((m) => m["@type"]))}`);

// 2. The batch that settled that inbox entry.
const batches = [...(await rest.listBatches(rollupId))].sort((a, b) => a.batchIndex - b.batchIndex);
const batch = batches.find((b) => b.inboxStart < target.seq && target.seq <= b.inboxEnd);
if (!batch) throw new Error(`no batch covers inbox entry ${target.seq}`);
console.log(`\nbatch ${batch.batchIndex} settles inbox (${batch.inboxStart}, ${batch.inboxEnd}], dataHash ${batch.dataHash}, status ${batch.status}`);

// 3. SDK reader on exactly that range. accFrom is the chain's accumulator at the range start
//    when it is still retained; the throw below happens before accFrom is used either way.
let accFrom: string | Uint8Array = EMPTY_INBOX_ACC;
try {
  accFrom = (await rest.getPostedData(rollupId, batch.inboxStart)).inboxAcc;
} catch {
  /* not retained; irrelevant for this failure */
}
console.log(`\n[SDK] fetchQledgerEntries(rest, { rollupId: "${rollupId}", from: ${batch.inboxStart}, to: ${batch.inboxEnd} })`);
try {
  const entries = await fetchQledgerEntries(rest, {
    chainId: CHAIN_ID,
    rollupId,
    from: batch.inboxStart,
    to: batch.inboxEnd,
    accFrom,
  });
  console.log(`[SDK] returned ${entries.length} entries: bug NOT reproduced`);
} catch (e) {
  console.log(`[SDK] threw: ${(e as Error).message}`);
}

// 4. Expected behaviour: the same reader, but flattening MsgExec. Rebuild the inbox from
//    genesis and check every batch range against the batch's own on-chain dataHash.
const flatten = (list: Msg[]): Msg[] =>
  list.flatMap((m) =>
    m["@type"] === "/cosmos.authz.v1beta1.MsgExec" && Array.isArray(m.msgs) ? flatten(m.msgs as Msg[]) : [m]
  );
const bySeq = new Map<number, QledgerEntry>();
for (const t of posts) {
  const msgs = flatten(t.tx?.body?.messages ?? []).filter((m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData");
  for (const ev of t.events ?? []) {
    if (ev.type !== "rdk_data_posted") continue;
    const a = attrs(ev);
    if (a.rollup_id !== rollupId) continue;
    const m = msgs.find((x) => bytesToHex(postedDataHash(b64(String(x.data ?? "")))) === a.data_hash && String(x.poster) === a.poster);
    if (!m) throw new Error(`patched reader: post ${a.sequence} still unmatched`);
    bySeq.set(Number(a.sequence), { height: BigInt(t.height), poster: a.poster, payload: b64(String(m.data)) });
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
let bad = 0;
for (const b of batches) {
  if (b.inboxStart !== seq) break;
  const entries: QledgerEntry[] = [];
  for (let s = seq + 1; s <= b.inboxEnd; s++) entries.push(bySeq.get(s)!);
  const accTo = qledgerAccumulate({ chainId: CHAIN_ID, rollupId, from: seq, accFrom: acc, entries }) as Uint8Array;
  const h = bytesToHex(inboxRangeHash({ chainId: CHAIN_ID, rollupId, from: BigInt(seq), to: BigInt(b.inboxEnd), accFrom: acc, accTo }));
  const match = h === (b.dataHash ?? "").replace(/^0x/, "").toLowerCase();
  match ? ok++ : bad++;
  if (b.batchIndex === batch.batchIndex) {
    console.log(`\n[patched] batch ${b.batchIndex} range (${seq}, ${b.inboxEnd}] recomputed inboxRangeHash ${h} -> ${match ? "matches" : "DOES NOT match"} on-chain dataHash`);
  }
  acc = accTo;
  seq = b.inboxEnd;
}
console.log(`[patched] ${ok}/${ok + bad} batch ranges of ${rollupId} hash to their on-chain dataHash (inbox read to sequence ${seq})`);
