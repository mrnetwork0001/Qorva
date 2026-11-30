import { breathe } from "./breathe";
import {
  QledgerLedger,
  batchChallengeWindow,
  bytesToHex,
  createRdkClient,
  createRdkRegistry,
  defaultFetch,
  executeQledger,
  executeWithdrawalMsg,
  hexToBytes,
  isCanonicalQorAddress,
  qledgerWithdrawalLeaf,
  qledgerWithdrawalProof,
  qorehash,
  uqorToQor,
  withdrawalErrors,
  withdrawalsRootMatches,
  QLEDGER_WITHDRAWAL_DENOM,
  type BatchView,
  type ChainTip,
  type ChallengeWindowStatus,
  type FetchLike,
  type QledgerEntry,
  type QledgerWithdrawal,
} from "@qorechain/rdk";
import { REPLAY_CHAIN_ID, fetchWholeInbox, norm, type RestLike } from "./replay-engine";
import type { UnsignedTx } from "./wallet-actions";

/**
 * Qorva's exit assistant: every L2 → L1 withdrawal owed to an address, across every
 * qledger-v1 rollup on the testnet, and a one-click claim for the ones the chain will pay.
 *
 * Nothing here is taken from an operator. Each rollup is replayed from its real L1 inbox
 * (Replay's `fetchWholeInbox`) with the chain's own qledger-v1 rules; the withdrawals a
 * batch commits fall out of that execution with their global indices. A claim's Merkle
 * proof is built from those withdrawals and checked against the `withdrawalsRoot` the
 * chain stored for the batch before Qorva hands it out.
 *
 * Claimed status comes from the chain's `rdk_withdrawal_executed` event (attributes
 * rollup_id, batch_index, withdrawal_index, recipient, amount), searched by recipient in
 * the tx index. If that search fails, the status is "unknown", never a guess; the chain
 * itself refuses a second execution of the same withdrawal.
 *
 * Replays are cached per rollup and advanced incrementally: later refreshes read only
 * new batches (from the oldest one not yet final) and only inbox posts at or above the
 * highest height already read.
 */

export const EXITS_CHAIN_ID = REPLAY_CHAIN_ID;
const EXECUTED_EVENT = "rdk_withdrawal_executed";
const CLAIM_GAS_LIMIT = 600_000; // a real claim (wicketgate-pay #78/107) used 230,301 of 600,000
const REFRESH_EVERY_MS = 15_000;
// The public testnet REST answers 429 when pushed; keep few readers and back off instead of failing.
const MAX_PARALLEL_INDEXERS = 2;

/** `fetch` that waits and retries on 429 / 5xx / network errors, so a long inbox read survives rate limits. */
const patientFetch: FetchLike = async (url, init) => {
  let delay = 1_000;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await defaultFetch(url, init);
      if ((res.status === 429 || res.status >= 500) && attempt < 7) {
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 30_000);
        continue;
      }
      return res;
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 30_000);
    }
  }
};

const rdk = createRdkClient({ network: "testnet", fetch: patientFetch });
const registry = createRdkRegistry();

// ------------------------------------------------------------------ proofs

/**
 * Check a withdrawal's sibling path against a withdrawals root exactly as the chain's tree is
 * built (`qledgerWithdrawalsRoot`): leaf = the v2 qledger leaf, placed at `index mod 2^depth`,
 * nodes = SHAKE-256(left || right). `reduced` follows the batch's `withdrawalsRootReduced`.
 */
export function verifyWithdrawalProof(
  rollupId: string,
  w: QledgerWithdrawal,
  proof: Uint8Array[],
  root: Uint8Array | string,
  reduced = false,
  chainId = EXITS_CHAIN_ID
): boolean {
  const rootBytes = typeof root === "string" ? (norm(root) ? hexToBytes(norm(root)) : new Uint8Array()) : root;
  if (!rootBytes.length || proof.length > 64) return false;
  let node = qledgerWithdrawalLeaf(chainId, rollupId, w.index, w.recipient, w.amount);
  let pos = proof.length === 0 ? 0n : w.index % (1n << BigInt(proof.length));
  for (const sib of proof) {
    node = pos & 1n ? qorehash(sib, node) : qorehash(node, sib);
    pos >>= 1n;
  }
  return withdrawalsRootMatches(rootBytes, node, reduced);
}

/** The proof of withdrawal `ws[i]` and whether it verifies against `storedRoot`. */
export function proveWithdrawal(rollupId: string, ws: QledgerWithdrawal[], i: number, storedRoot: string, reduced = false) {
  const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, rollupId, ws, i);
  return { proof, verified: verifyWithdrawalProof(rollupId, ws[i], proof, storedRoot, reduced) };
}

// ------------------------------------------------------------------ per-rollup index

type Phase = "queued" | "reading-inbox" | "executing" | "ready" | "stalled" | "error";

interface BatchRec {
  batchIndex: number;
  status: string;
  submittedAt: number;
  submittedTime: number;
  finalizedAt: number;
  storedWithdrawalsRoot: string;
  withdrawalsRootReduced: boolean;
  stateRoot: string;
  withdrawals: QledgerWithdrawal[];
  /** Replayed state root equals the chain's. */
  stateRootMatch: boolean;
}

interface RollupIndex {
  rollupId: string;
  phase: Phase;
  note?: string;
  ledger: QledgerLedger;
  seq: number;
  lastBatch: number;
  maxHeight: number;
  /** Inbox entries read but not yet consumed by a batch. */
  pending: Map<number, QledgerEntry>;
  /** Batches that commit withdrawals, and every batch not yet finalized (for rollback detection). */
  batches: Map<number, BatchRec>;
  open: Set<number>;
  byRecipient: Map<string, Array<{ batchIndex: number; pos: number }>>;
  chainBatches: number;
  withdrawalsTotal: number;
  divergedBatches: number[];
  refreshedAt: number;
  inflight: Promise<void> | null;
  builtAt: number;
}

type Store = { indexes: Map<string, RollupIndex>; running: number; queue: Array<() => void> };
// Survive Next.js dev reloads: the busiest rollup takes minutes to read from scratch.
const g = globalThis as unknown as { __qorvaExits?: Store };
const store: Store = (g.__qorvaExits ??= { indexes: new Map(), running: 0, queue: [] });

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (store.running >= MAX_PARALLEL_INDEXERS) await new Promise<void>((r) => store.queue.push(r));
  store.running++;
  try {
    return await fn();
  } finally {
    store.running--;
    store.queue.shift()?.();
  }
}

function freshIndex(rollupId: string): RollupIndex {
  return {
    rollupId,
    phase: "queued",
    ledger: new QledgerLedger(),
    seq: 0,
    lastBatch: -1,
    maxHeight: 0,
    pending: new Map(),
    batches: new Map(),
    open: new Set(),
    byRecipient: new Map(),
    chainBatches: 0,
    withdrawalsTotal: 0,
    divergedBatches: [],
    refreshedAt: 0,
    inflight: null,
    builtAt: 0,
  };
}

const isFinalized = (s: string) => String(s).toLowerCase().includes("finalized");
const isRejected = (s: string) => String(s).toLowerCase().includes("rejected");

/** Read inbox posts and deposits of `rollupId` at or above `height` (0 = all), through Replay's reader. */
function inboxSince(rest: RestLike, rollupId: string, _height: number) {
  // Replay's reader keeps one shared, incrementally updated inbox per rollup.
  return fetchWholeInbox(rest, rollupId);
}

function recOf(b: BatchView): Omit<BatchRec, "withdrawals" | "stateRootMatch"> {
  return {
    batchIndex: b.batchIndex,
    status: String(b.status),
    submittedAt: b.submittedAt,
    submittedTime: b.submittedTime ?? 0,
    finalizedAt: b.finalizedAt,
    storedWithdrawalsRoot: norm(b.withdrawalsRoot ?? ""),
    withdrawalsRootReduced: Boolean(b.withdrawalsRootReduced),
    stateRoot: norm(b.stateRoot),
  };
}

/** Execute `batches` (in index order, continuing the index) on the cached ledger, recording withdrawals. */
export function applyBatches(idx: Pick<RollupIndex, "rollupId" | "ledger" | "seq" | "lastBatch" | "pending" | "batches" | "open" | "byRecipient" | "withdrawalsTotal" | "divergedBatches">, batches: BatchView[]): { applied: number; stopped?: string } {
  const env = { chainId: EXITS_CHAIN_ID, rollupId: idx.rollupId };
  let applied = 0;
  for (const b of batches) {
    if (b.batchIndex <= idx.lastBatch) continue;
    if (b.inboxStart !== idx.seq) return { applied, stopped: `Batch ${b.batchIndex} starts at inbox ${b.inboxStart}, but the replay is at ${idx.seq}.` };
    const entries: QledgerEntry[] = [];
    for (let s = b.inboxStart + 1; s <= b.inboxEnd; s++) {
      const e = idx.pending.get(s);
      if (!e) return { applied, stopped: `Inbox entry ${s} (batch ${b.batchIndex}) is not in the testnet transaction index yet.` };
      entries.push(e);
    }
    const res = executeQledger(env, idx.ledger, entries);
    for (let s = b.inboxStart + 1; s <= b.inboxEnd; s++) idx.pending.delete(s);
    idx.seq = b.inboxEnd;
    idx.lastBatch = b.batchIndex;
    applied++;
    const stateRootMatch = bytesToHex(res.stateRoot) === norm(b.stateRoot);
    if (!stateRootMatch) idx.divergedBatches.push(b.batchIndex);
    const final = isFinalized(b.status);
    if (!final) idx.open.add(b.batchIndex);
    if (res.withdrawals.length || !final) {
      idx.batches.set(b.batchIndex, { ...recOf(b), withdrawals: res.withdrawals, stateRootMatch });
      res.withdrawals.forEach((w, pos) => {
        const list = idx.byRecipient.get(w.recipient) ?? [];
        list.push({ batchIndex: b.batchIndex, pos });
        idx.byRecipient.set(w.recipient, list);
      });
      idx.withdrawalsTotal += res.withdrawals.length;
    }
  }
  return { applied };
}

async function refreshIndex(idx: RollupIndex, keepNote = false): Promise<void> {
  const rest = rdk.rest;
  if (!keepNote) idx.note = undefined;
  const start = idx.open.size ? Math.min(...idx.open) : idx.lastBatch + 1;
  const list = [...(await rest.listBatches(idx.rollupId, { startIndex: start }))].sort((a, b) => a.batchIndex - b.batchIndex);

  // Rollback check: a batch we executed but that was not final must still be there with the same root.
  const byIndex = new Map(list.map((b) => [b.batchIndex, b]));
  for (const i of idx.open) {
    const now = byIndex.get(i);
    const rec = idx.batches.get(i);
    if (!now || isRejected(now.status) || (rec && norm(now.stateRoot) !== rec.stateRoot)) {
      // An upheld challenge removes the batch and every later one: start this rollup over.
      const fresh = freshIndex(idx.rollupId);
      Object.assign(idx, { ...fresh, inflight: idx.inflight });
      idx.note = `Batch ${i} changed on chain (challenge upheld or rolled back); re-indexed from genesis.`;
      return refreshIndex(idx, true);
    }
  }
  // Status updates for batches still open.
  for (const i of [...idx.open]) {
    const now = byIndex.get(i)!;
    const rec = idx.batches.get(i);
    if (rec) Object.assign(rec, { status: String(now.status), finalizedAt: now.finalizedAt, submittedTime: now.submittedTime ?? rec.submittedTime });
    if (isFinalized(now.status)) {
      idx.open.delete(i);
      if (rec && !rec.withdrawals.length) idx.batches.delete(i);
    }
  }

  const fresh = list.filter((b) => b.batchIndex > idx.lastBatch);
  idx.chainBatches = Math.max(idx.chainBatches, (list.at(-1)?.batchIndex ?? idx.lastBatch) + 1);
  if (fresh.length) {
    const need = fresh.at(-1)!.inboxEnd;
    let have = true;
    for (let s = idx.seq + 1; s <= need; s++) if (!idx.pending.has(s)) { have = false; break; }
    if (!have) {
      idx.phase = idx.lastBatch < 0 ? "reading-inbox" : idx.phase;
      const inbox = await inboxSince(rest, idx.rollupId, idx.maxHeight);
      for (const [s, e] of inbox) {
        if (s > idx.seq) idx.pending.set(s, e);
        idx.maxHeight = Math.max(idx.maxHeight, Number(e.height));
      }
    }
    if (idx.phase === "reading-inbox") idx.phase = "executing";
    // In slices, handing the event loop back between them, so other requests keep answering.
    let r: ReturnType<typeof applyBatches> = { applied: 0 };
    for (let i = 0; i < fresh.length && !r.stopped; i += 20) {
      await breathe();
      r = applyBatches(idx, fresh.slice(i, i + 20));
    }
    if (r.stopped) {
      idx.phase = "stalled";
      idx.note = r.stopped;
      idx.refreshedAt = Date.now();
      return;
    }
  }
  idx.phase = "ready";
  idx.refreshedAt = Date.now();
  if (!idx.builtAt) idx.builtAt = Date.now();
}

/** Bring a rollup's index up to date (shared by concurrent callers; throttled). */
export function ensureIndexed(rollupId: string, opts: { force?: boolean } = {}): Promise<void> {
  let idx = store.indexes.get(rollupId);
  if (!idx) store.indexes.set(rollupId, (idx = freshIndex(rollupId)));
  if (idx.inflight) return idx.inflight;
  if (!opts.force && (idx.phase === "ready" || idx.phase === "stalled") && Date.now() - idx.refreshedAt < REFRESH_EVERY_MS) return Promise.resolve();
  const i = idx;
  if (i.phase === "error") {
    i.phase = "queued";
    i.note = undefined;
  }
  i.inflight = slot(() => refreshIndex(i))
    .catch((e) => {
      i.phase = i.lastBatch >= 0 ? "stalled" : "error";
      i.note = e instanceof Error ? e.message : String(e);
      i.refreshedAt = Date.now();
    })
    .finally(() => {
      i.inflight = null;
    });
  return i.inflight;
}

/** Every withdrawal the cached replay of `rollupId` has found so far, with its batch's chain status. */
export function indexedWithdrawals(rollupId: string) {
  const idx = store.indexes.get(rollupId);
  if (!idx) return null;
  const out: Array<QledgerWithdrawal & { batchIndex: number; batchStatus: string }> = [];
  for (const rec of [...idx.batches.values()].sort((a, b) => a.batchIndex - b.batchIndex)) {
    for (const w of rec.withdrawals) out.push({ ...w, batchIndex: rec.batchIndex, batchStatus: rec.status });
  }
  return { phase: idx.phase, note: idx.note, indexedBatches: idx.lastBatch + 1, withdrawals: out };
}

// ------------------------------------------------------------------ claimed status

export interface ExecutedWithdrawal {
  rollupId: string;
  batchIndex: number;
  withdrawalIndex: string;
  recipient: string;
  amount: string;
  tx: string;
  height: number;
  time: string | null;
}

type RawTx = {
  txhash?: string;
  height?: string | number;
  code?: number;
  timestamp?: string;
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};

/** Every `rdk_withdrawal_executed` paid to `address`, from the chain's tx index. Throws if the index cannot be read. */
export async function executedWithdrawals(address: string, rest: RestLike = rdk.rest): Promise<ExecutedWithdrawal[]> {
  const txs = (await rest.searchTxs(`${EXECUTED_EVENT}.recipient='${address}'`, { maxPages: 100 })) as unknown as RawTx[];
  const out: ExecutedWithdrawal[] = [];
  for (const t of txs) {
    if (Number(t.code ?? 0) !== 0) continue;
    for (const ev of t.events ?? []) {
      if (ev.type !== EXECUTED_EVENT) continue;
      const a: Record<string, string> = {};
      for (const x of ev.attributes ?? []) a[String(x.key)] = String(x.value ?? "");
      if (a.recipient !== address) continue;
      out.push({
        rollupId: a.rollup_id,
        batchIndex: Number(a.batch_index),
        withdrawalIndex: a.withdrawal_index,
        recipient: a.recipient,
        amount: (a.amount ?? "").replace(/uqor$/, ""),
        tx: String(t.txhash ?? ""),
        height: Number(t.height ?? 0),
        time: t.timestamp ?? null,
      });
    }
  }
  return out;
}

const claimKey = (rollupId: string, batchIndex: number, withdrawalIndex: string | bigint) => `${rollupId}/${batchIndex}/${withdrawalIndex}`;

// ------------------------------------------------------------------ report

export type ExitStatus = "pending" | "claimable" | "claimed" | "unknown" | "blocked";

export interface ExitItem {
  rollupId: string;
  batchIndex: number;
  /** Global withdrawal index on the rollup (what MsgExecuteWithdrawal takes). */
  withdrawalIndex: string;
  recipient: string;
  amountUqor: string;
  amountQor: string;
  status: ExitStatus;
  /** One plain sentence on why the status is what it is. */
  note: string;
  batchStatus: string;
  submittedHeight: number;
  window: (ChallengeWindowStatus & { windowSecs: number }) | null;
  proof: { hashes: number; verified: boolean } | null;
  claimed: { tx: string; height: number; time: string | null } | null;
}

export interface RollupScan {
  rollupId: string;
  rollupStatus: string;
  phase: Phase;
  note?: string;
  chainBatches: number;
  indexedBatches: number;
  withdrawalsTotal: number;
  forAddress: number;
  depositPoolUqor: string;
  divergedBatches: number[];
  refreshedAt: string | null;
}

export interface ExitsReport {
  address: string;
  chainId: string;
  tip: ChainTip | null;
  complete: boolean;
  items: ExitItem[];
  rollups: RollupScan[];
  claimLookup: { ok: boolean; error?: string; found: number };
  totals: Record<ExitStatus, { count: number; uqor: string }>;
  measuredAt: string;
  ms: number;
}

export function assertQorAddress(address: unknown): string {
  if (typeof address !== "string" || !isCanonicalQorAddress(address.trim())) throw new Error("Not a canonical qor1 address.");
  return address.trim();
}

function describe(
  rec: BatchRec,
  window: ExitItem["window"],
  claimed: ExecutedWithdrawal | undefined,
  claimLookupOk: boolean,
  proof: ExitItem["proof"]
): { status: ExitStatus; note: string } {
  if (claimed) return { status: "claimed", note: `Paid on QoreChain at height ${claimed.height.toLocaleString("en-US")}.` };
  if (isRejected(rec.status)) return { status: "blocked", note: "The batch was rejected; its withdrawals are void." };
  if (!isFinalized(rec.status)) {
    if (String(rec.status).toLowerCase().includes("challenged")) return { status: "pending", note: "The batch is under challenge; it pays only if the challenge fails." };
    if (window && !window.open && window.finalizable) return { status: "pending", note: "Challenge window closed; waiting for the chain to finalize the batch." };
    return { status: "pending", note: "Inside the challenge window. Claimable once the batch finalizes." };
  }
  if (!proof?.verified) {
    return { status: "blocked", note: "Qorva's replayed withdrawals do not hash to the batch's stored withdrawals root, so it cannot build a proof the chain accepts." };
  }
  if (!claimLookupOk) return { status: "unknown", note: "Could not read the chain's executed-withdrawal index. Claiming is safe: the chain refuses a second payment." };
  return { status: "claimable", note: "Batch final, proof verified against its withdrawals root, not yet paid." };
}

/**
 * Every withdrawal owed to `address` on every qledger-v1 rollup. Rollups whose replay is not ready
 * within `waitMs` are listed with their indexing phase and `complete` is false; ask again.
 */
export async function findExits(addressIn: string, opts: { waitMs?: number; only?: string[] } = {}): Promise<ExitsReport> {
  const started = Date.now();
  const address = assertQorAddress(addressIn);
  const waitMs = opts.waitMs ?? 20_000;

  const [rollupsAll, params] = await Promise.all([rdk.rest.listRollups(), rdk.params().catch(() => null)]);
  const rollups = rollupsAll
    .filter((r) => r.executionVm === "qledger-v1" && (!opts.only || opts.only.includes(r.rollupId)))
    .sort((a, b) => a.rollupId.localeCompare(b.rollupId));

  const claimsP = executedWithdrawals(address).then(
    (list) => ({ ok: true as const, list }),
    (e) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), list: [] as ExecutedWithdrawal[] })
  );
  const tipP = rdk.getChainTip().catch(() => null);
  const deadline = new Promise<void>((r) => setTimeout(r, waitMs));
  await Promise.race([Promise.all(rollups.map((r) => ensureIndexed(r.rollupId))), deadline]);
  const [claims, tip] = await Promise.all([claimsP, tipP]);

  const claimed = new Map(claims.list.map((c) => [claimKey(c.rollupId, c.batchIndex, c.withdrawalIndex), c]));
  const items: ExitItem[] = [];
  const scans: RollupScan[] = [];
  let complete = true;

  for (const r of rollups) {
    const idx = store.indexes.get(r.rollupId)!;
    const windowSecs = r.challengeWindowSec ?? params?.defaultChallengeWindow ?? 0;
    const mine = idx.byRecipient.get(address) ?? [];
    if (idx.phase !== "ready" && idx.phase !== "stalled") complete = false;
    if (idx.phase === "stalled" && idx.lastBatch < 0) complete = false;
    scans.push({
      rollupId: r.rollupId,
      rollupStatus: r.status,
      phase: idx.phase,
      note: idx.note,
      chainBatches: idx.chainBatches,
      indexedBatches: idx.lastBatch + 1,
      withdrawalsTotal: idx.withdrawalsTotal,
      forAddress: mine.length,
      depositPoolUqor: r.depositPool,
      divergedBatches: idx.divergedBatches.slice(0, 20),
      refreshedAt: idx.refreshedAt ? new Date(idx.refreshedAt).toISOString() : null,
    });
    for (const { batchIndex, pos } of mine) {
      const rec = idx.batches.get(batchIndex)!;
      const w = rec.withdrawals[pos];
      const window = tip && windowSecs ? { ...batchChallengeWindow({ submittedAt: rec.submittedAt, submittedTime: rec.submittedTime }, windowSecs, tip), windowSecs } : null;
      let proof: ExitItem["proof"] = null;
      if (rec.storedWithdrawalsRoot) {
        const p = proveWithdrawal(r.rollupId, rec.withdrawals, pos, rec.storedWithdrawalsRoot, rec.withdrawalsRootReduced);
        proof = { hashes: p.proof.length, verified: p.verified };
      }
      const c = claimed.get(claimKey(r.rollupId, batchIndex, w.index));
      const d = describe(rec, window, c, claims.ok, proof);
      items.push({
        rollupId: r.rollupId,
        batchIndex,
        withdrawalIndex: w.index.toString(),
        recipient: w.recipient,
        amountUqor: w.amount.toString(),
        amountQor: uqorToQor(w.amount),
        status: d.status,
        note: d.note,
        batchStatus: rec.status,
        submittedHeight: rec.submittedAt,
        window,
        proof,
        claimed: c ? { tx: c.tx, height: c.height, time: c.time } : null,
      });
    }
  }

  // An executed withdrawal we have not replayed (rollup still indexing, or not qledger-v1 any more) is still the address's.
  const seen = new Set(items.map((i) => claimKey(i.rollupId, i.batchIndex, i.withdrawalIndex)));
  for (const c of claims.list) {
    const k = claimKey(c.rollupId, c.batchIndex, c.withdrawalIndex);
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({
      rollupId: c.rollupId,
      batchIndex: c.batchIndex,
      withdrawalIndex: c.withdrawalIndex,
      recipient: c.recipient,
      amountUqor: c.amount,
      amountQor: /^\d+$/.test(c.amount) ? uqorToQor(BigInt(c.amount)) : c.amount,
      status: "claimed",
      note: `Paid on QoreChain at height ${c.height.toLocaleString("en-US")} (read from the chain's event index).`,
      batchStatus: "finalized",
      submittedHeight: 0,
      window: null,
      proof: null,
      claimed: { tx: c.tx, height: c.height, time: c.time },
    });
  }

  const order: Record<ExitStatus, number> = { claimable: 0, unknown: 1, pending: 2, blocked: 3, claimed: 4 };
  items.sort((a, b) => order[a.status] - order[b.status] || a.rollupId.localeCompare(b.rollupId) || b.batchIndex - a.batchIndex || Number(BigInt(b.withdrawalIndex) - BigInt(a.withdrawalIndex)));

  const totals = Object.fromEntries((["pending", "claimable", "claimed", "unknown", "blocked"] as ExitStatus[]).map((s) => {
    const list = items.filter((i) => i.status === s);
    return [s, { count: list.length, uqor: list.reduce((n, i) => n + (/^\d+$/.test(i.amountUqor) ? BigInt(i.amountUqor) : 0n), 0n).toString() }];
  })) as ExitsReport["totals"];

  return {
    address,
    chainId: EXITS_CHAIN_ID,
    tip,
    complete,
    items,
    rollups: scans,
    claimLookup: { ok: claims.ok, error: claims.ok ? undefined : claims.error, found: claims.list.length },
    totals,
    measuredAt: new Date().toISOString(),
    ms: Date.now() - started,
  };
}

// ------------------------------------------------------------------ claim

/**
 * An unsigned `MsgExecuteWithdrawal` paying withdrawal `withdrawalIndex` (global index) of batch
 * `batchIndex` to `address`, which is also the submitter. Refused unless the batch is finalized on
 * chain right now, the withdrawal is the address's, it has not been paid, and its proof verifies
 * against the batch's stored withdrawals root.
 */
export async function buildClaim(addressIn: string, rollupId: string, batchIndex: number, withdrawalIndex: string | number | bigint): Promise<UnsignedTx> {
  const address = assertQorAddress(addressIn);
  const wIndex = BigInt(withdrawalIndex);
  const rollup = await rdk.rest.getRollup(rollupId);
  if (rollup.executionVm !== "qledger-v1") throw new Error(`${rollupId} is not a qledger-v1 rollup.`);

  await ensureIndexed(rollupId, { force: true });
  const idx = store.indexes.get(rollupId)!;
  if (idx.lastBatch < batchIndex) {
    throw new Error(
      idx.phase === "ready" || idx.phase === "stalled"
        ? `Batch ${batchIndex} of ${rollupId} is not on chain or not replayable yet${idx.note ? ` (${idx.note})` : ""}.`
        : `Qorva is still replaying ${rollupId}; try again shortly.`
    );
  }
  const rec = idx.batches.get(batchIndex);
  const pos = rec ? rec.withdrawals.findIndex((w) => w.index === wIndex) : -1;
  if (!rec || pos < 0) throw new Error(`Batch ${batchIndex} of ${rollupId} commits no withdrawal #${wIndex}.`);
  const w = rec.withdrawals[pos];
  if (w.recipient !== address) throw new Error(`Withdrawal #${wIndex} pays ${w.recipient}, not ${address}.`);

  // Fresh read: the chain pays only a finalized batch.
  const live = await rdk.rest.getBatch(rollupId, batchIndex);
  if (!isFinalized(live.status)) {
    throw new Error(`Batch ${batchIndex} is ${String(live.status).replace("BATCH_STATUS_", "").toLowerCase()}; withdrawals are paid only after it finalizes.`);
  }
  if (norm(live.stateRoot) !== rec.stateRoot) throw new Error(`Batch ${batchIndex} changed on chain since Qorva replayed it; reload and try again.`);

  const paid = (await executedWithdrawals(address)).find((c) => c.rollupId === rollupId && c.withdrawalIndex === wIndex.toString());
  if (paid) throw new Error(`Withdrawal #${wIndex} was already paid in ${paid.tx}.`);

  const storedRoot = norm(live.withdrawalsRoot ?? "");
  const { proof, verified } = proveWithdrawal(rollupId, rec.withdrawals, pos, storedRoot, Boolean(live.withdrawalsRootReduced));
  if (!verified) throw new Error(`The proof for withdrawal #${wIndex} does not verify against batch ${batchIndex}'s withdrawals root; the chain would refuse it.`);

  const input = {
    submitter: address,
    rollupId,
    batchIndex,
    withdrawalIndex: w.index,
    recipient: w.recipient,
    denom: QLEDGER_WITHDRAWAL_DENOM,
    amount: w.amount,
    proof,
  };
  const errs = withdrawalErrors(input);
  if (errs.length) throw new Error(errs.join(" "));
  const msg = executeWithdrawalMsg(input);
  const value = Buffer.from(registry.encode(msg as never)).toString("base64");

  return {
    chainId: EXITS_CHAIN_ID,
    messages: [{ typeUrl: msg.typeUrl, value }],
    memo: `Qorva exit: ${rollupId} #${batchIndex}/${wIndex}`,
    gasLimit: CLAIM_GAS_LIMIT,
    summary: `Claim ${uqorToQor(w.amount)} QOR from ${rollupId}: withdrawal #${wIndex} of finalized batch #${batchIndex}, paid to you on QoreChain.`,
    details: {
      message: msg.typeUrl,
      rollup: rollupId,
      batch: batchIndex,
      withdrawal: wIndex.toString(),
      amount: `${uqorToQor(w.amount)} QOR`,
      recipient: w.recipient,
      proofHashes: proof.length,
      withdrawalsRoot: `0x${storedRoot}`,
      proofCheck: "verified against the batch's stored withdrawals root",
    },
  };
}
