import { breathe } from "./breathe";
import {
  EMPTY_INBOX_ACC,
  QledgerLedger,
  buildQledgerFraudProof,
  bytesToHex,
  checkQledgerFraud,
  executeQledger,
  hexToBytes,
  inboxRangeHash,
  isRestNotFound,
  postedDataHash,
  qledgerAccumulate,
  type BatchView,
  type QledgerClaim,
  type QledgerEntry,
  type QledgerResult,
} from "@qorechain/rdk";
import { REPLAY_CHAIN_ID, fetchWholeInbox, norm, type RestLike } from "./replay-engine";

/**
 * Qorva's watchtower core: rebuild everything a qledger-v1 fraud proof needs
 * straight from the chain, without trusting anything the operator saved.
 *
 *  - the parent ledger: every earlier batch re-executed from its own inbox range,
 *    each checked against the root the chain stored for it, and finally against
 *    the target batch's `prevStateRoot`;
 *  - the inbox accumulator at the batch's start: folded from sequence 0 over the
 *    rollup's whole inbox (read with Replay's `fetchWholeInbox`, which unlike the
 *    SDK's `fetchQledgerEntries` survives pruned accumulators and authz-wrapped posts);
 *  - the entries the batch consumed, checked against the batch's `dataHash`.
 *
 * `buildQledgerFraudProof` then produces the proof and the honest result, and
 * `checkQledgerFraud` decides it exactly as the chain will.
 */

const hx = (h: string | undefined | null) => {
  const n = norm(h ?? "");
  return n ? hexToBytes(n) : new Uint8Array(0);
};

export class BatchGoneError extends Error {}

export interface BatchChallengeContext {
  rollupId: string;
  batch: BatchView;
  /** The parent ledger, rebuilt from chain. */
  parent: QledgerLedger;
  /** Inbox accumulator after sequence `batch.inboxStart`. */
  accFrom: Uint8Array;
  entries: QledgerEntry[];
  /** What the chain says the batch published. */
  claim: QledgerClaim;
  /** The encoded fraud proof for `challengeBatch`. */
  proof: Uint8Array;
  /** The result an honest batch would have published. */
  honest: QledgerResult;
  /** Earlier batches re-executed to rebuild the parent. */
  parentBatches: number;
}

/** The claim a batch makes, as the chain stores it. */
export function claimOf(b: BatchView): QledgerClaim {
  return {
    inboxStart: BigInt(b.inboxStart),
    inboxEnd: BigInt(b.inboxEnd),
    dataHash: hx(b.dataHash),
    prevStateRoot: hx(b.prevStateRoot),
    stateRoot: hx(b.stateRoot),
    withdrawalsRoot: hx(b.withdrawalsRoot),
  };
}

/** A copy of `root` with one bit of its last byte flipped (the workshop's cheat). */
export function flipLastByte(root: Uint8Array): Uint8Array {
  const wrong = root.slice();
  wrong[wrong.length - 1] ^= 1;
  return wrong;
}

function rangeOf(inbox: Map<number, QledgerEntry>, from: number, to: number): QledgerEntry[] {
  const out: QledgerEntry[] = [];
  for (let s = from + 1; s <= to; s++) {
    const e = inbox.get(s);
    if (!e) throw new Error(`Inbox entry ${s} is not in the testnet transaction index; cannot rebuild the batch independently.`);
    out.push(e);
  }
  return out;
}

/**
 * Rebuild batch `batchIndex` of `rollupId` from chain and build its fraud proof.
 * Throws `BatchGoneError` when the chain no longer holds that batch (a rejected
 * batch is removed and its inbox range rolled back).
 */
export async function rebuildBatchContext(
  rest: RestLike,
  rollupId: string,
  batchIndex: number,
  opts: { inbox?: Map<number, QledgerEntry> } = {}
): Promise<BatchChallengeContext> {
  const env = { chainId: REPLAY_CHAIN_ID, rollupId };
  let batch: BatchView;
  try {
    batch = await rest.getBatch(rollupId, batchIndex);
  } catch (e) {
    if (isRestNotFound(e)) throw new BatchGoneError(`Batch ${batchIndex} of ${rollupId} is not on chain (rejected batches are removed).`);
    throw e;
  }
  const all = [...(await rest.listBatches(rollupId))].sort((a, b) => a.batchIndex - b.batchIndex);
  const prior = all.filter((b) => b.batchIndex < batchIndex);
  const inbox = opts.inbox ?? (await fetchWholeInbox(rest, rollupId));

  // Parent ledger: re-execute every earlier batch, checking each stored root.
  const parent = new QledgerLedger();
  let seq = 0;
  for (const b of prior) {
    await breathe();
    if (b.inboxStart !== seq) {
      throw new Error(`Batch ${b.batchIndex} starts at inbox ${b.inboxStart}, but the previous batch ended at ${seq}.`);
    }
    const res = executeQledger(env, parent, rangeOf(inbox, b.inboxStart, b.inboxEnd));
    if (bytesToHex(res.stateRoot) !== norm(b.stateRoot)) {
      throw new Error(
        `Parent batch ${b.batchIndex} does not re-execute to its stored root: the parent of batch ${batchIndex} cannot be rebuilt honestly.`
      );
    }
    seq = b.inboxEnd;
  }
  if (batch.inboxStart !== seq) {
    throw new Error(`Batch ${batchIndex} starts at inbox ${batch.inboxStart}, but its parent ended at ${seq}.`);
  }
  if (bytesToHex(parent.root()) !== norm(batch.prevStateRoot)) {
    throw new Error(
      `Rebuilt parent root ${bytesToHex(parent.root())} is not batch ${batchIndex}'s prevStateRoot ${norm(batch.prevStateRoot)}.`
    );
  }

  // Inbox accumulator at the batch's start, folded from genesis.
  const accFrom =
    batch.inboxStart === 0
      ? EMPTY_INBOX_ACC
      : qledgerAccumulate({ ...env, from: 0, accFrom: EMPTY_INBOX_ACC, entries: rangeOf(inbox, 0, batch.inboxStart) });
  const entries = rangeOf(inbox, batch.inboxStart, batch.inboxEnd);
  const accTo = qledgerAccumulate({ ...env, from: batch.inboxStart, accFrom, entries });
  const range = inboxRangeHash({ ...env, from: BigInt(batch.inboxStart), to: BigInt(batch.inboxEnd), accFrom, accTo });
  if (bytesToHex(range) !== norm(batch.dataHash)) {
    throw new Error(`The inbox entries read back do not hash to batch ${batchIndex}'s dataHash.`);
  }

  const { proof, honest } = buildQledgerFraudProof(env, parent, accFrom, entries);
  return {
    rollupId,
    batch,
    parent,
    accFrom: accFrom as Uint8Array,
    entries,
    claim: claimOf(batch),
    proof,
    honest,
    parentBatches: prior.length,
  };
}

/** Decide a claim with a proof as the chain does (true = fraud). */
export function isFraud(rollupId: string, claim: QledgerClaim, proof: Uint8Array) {
  return checkQledgerFraud({ chainId: REPLAY_CHAIN_ID, rollupId }, claim, proof);
}

// ------------------------------------------------------------ chain reads

type RawTx = {
  txhash?: string;
  height?: string | number;
  code?: number;
  tx?: { body?: { messages?: Array<Record<string, unknown>> } };
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
  tx_response?: RawTx;
};

export function eventAttrs(
  events: ReadonlyArray<{ type: string; attributes?: ReadonlyArray<{ key: string; value?: string }> }> | undefined,
  type: string
): Record<string, string> | null {
  const ev = (events ?? []).find((e) => e.type === type);
  if (!ev) return null;
  const out: Record<string, string> = {};
  for (const a of ev.attributes ?? []) out[String(a.key)] = String(a.value ?? "");
  return out;
}

export interface FraudUpheld {
  tx: string;
  height: number;
  batchIndex: string;
  submitter: string;
  challenger: string;
  slashed: string;
  challengerReward: string;
  burned: string;
}

/** Every `rdk_fraud_upheld` on `rollupId` (oldest first), from the tx index. */
export async function fraudUpheldEvents(rest: RestLike, rollupId: string): Promise<FraudUpheld[]> {
  const txs = (await rest.searchTxs(`rdk_fraud_upheld.rollup_id='${rollupId}'`)) as unknown as RawTx[];
  const out: FraudUpheld[] = [];
  for (const t of txs) {
    for (const ev of t.events ?? []) {
      if (ev.type !== "rdk_fraud_upheld") continue;
      const a = eventAttrs([ev], "rdk_fraud_upheld")!;
      if (a.rollup_id !== rollupId) continue;
      out.push({
        tx: String(t.txhash ?? ""),
        height: Number(t.height ?? 0),
        batchIndex: a.batch_index,
        submitter: a.submitter,
        challenger: a.challenger,
        slashed: a.slashed,
        challengerReward: a.challenger_reward,
        burned: a.burned,
      });
    }
  }
  return out;
}

/**
 * The bytes a `MsgPostRollupData` transaction posted to `rollupId`, read back
 * from the chain and checked against the `rdk_data_posted` event's data hash.
 */
export async function fetchPostedPayload(rest: RestLike, hash: string, rollupId: string) {
  const raw = (await rest.getTx(hash)) as unknown as RawTx;
  const resp = raw.tx_response ?? raw;
  const flatten = (list: Array<Record<string, unknown>>): Array<Record<string, unknown>> =>
    list.flatMap((m) =>
      m["@type"] === "/cosmos.authz.v1beta1.MsgExec" && Array.isArray(m.msgs)
        ? flatten(m.msgs as Array<Record<string, unknown>>)
        : [m]
    );
  const msgs = flatten((raw.tx ?? resp.tx)?.body?.messages ?? []).filter(
    (m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData" && m.rollup_id === rollupId
  );
  if (!msgs.length) throw new Error(`Transaction ${hash} carries no MsgPostRollupData for ${rollupId}.`);
  const payload = new Uint8Array(Buffer.from(String(msgs[0].data ?? ""), "base64"));
  const posted = eventAttrs(resp.events, "rdk_data_posted");
  const dataHash = bytesToHex(postedDataHash(payload));
  if (posted?.data_hash && norm(posted.data_hash) !== dataHash) {
    throw new Error(`Payload of ${hash} does not match the chain's posted data hash.`);
  }
  return {
    payload,
    dataHash,
    sequence: posted?.sequence ?? null,
    height: Number(resp.height ?? 0),
    code: Number(resp.code ?? 0),
  };
}
