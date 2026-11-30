import { createReadStream, existsSync, promises as fs } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";
import { breathe } from "./breathe";
import {
  createRdkClient,
  qledgerAccumulate,
  inboxRangeHash,
  postedDataHash,
  encodeQledgerDeposit,
  hexToBytes,
  executeQledger,
  QledgerLedger,
  EMPTY_INBOX_ACC,
  bytesToHex,
  decodeQledgerTx,
  decodeQledgerDeposit,
  verifyQledgerTx,
  uqorToQor,
  type QledgerEntry,
  type BatchView,
} from "@qorechain/rdk";

/**
 * Qorva Replay — fork any qledger-v1 rollup on QoreChain into a local ledger.
 *
 * It pulls the rollup's real L1 inbox (posted data + deposits) from the testnet,
 * re-executes it batch by batch with the same qledger-v1 rules the chain uses for
 * fraud proofs, and compares every state root with the one the sequencer settled.
 * A DIFF is a batch the chain would let anyone challenge.
 */

export const REPLAY_CHAIN_ID = "qorechain-diana";

export type ReplayEvent =
  | {
      type: "start";
      rollupId: string;
      executionVm: string;
      sequencing: string;
      batchCount: number;
      creator: string;
    }
  | {
      type: "batch";
      batchIndex: number;
      inboxStart: number;
      inboxEnd: number;
      entries: number;
      deposits: number;
      transfers: number;
      withdrawals: number;
      rejected: number;
      chainTxCount: number;
      chainStateRoot: string;
      replayedStateRoot: string;
      match: boolean;
      /** Whether the replayed inbox range hashes to the dataHash the batch committed on L1. */
      inboxVerified: boolean | null;
      submittedAt: number;
      accounts: number;
      ms: number;
    }
  | {
      type: "skip";
      batchIndex: number;
      reason: string;
    }
  | {
      type: "done";
      rollupId: string;
      batchesReplayed: number;
      matched: number;
      diverged: number;
      skipped: number;
      accounts: Array<{ accountIdHex: string; balanceQor: string; nonce: number }>;
      finalStateRoot: string;
      ms: number;
    }
  | { type: "error"; message: string };

/** Counts what a batch's inbox range contains. `rejected` = entries the chain's rules turn into no-ops (bad encoding or bad signature). */
export function classify(entries: QledgerEntry[], rollupId: string) {
  let deposits = 0;
  let transfers = 0;
  let withdrawals = 0;
  let rejected = 0;
  for (const e of entries) {
    if (e.poster.startsWith("deposit:")) {
      if (decodeQledgerDeposit(e.payload)) deposits++;
      else rejected++;
      continue;
    }
    const tx = decodeQledgerTx(e.payload);
    if (!tx || !verifyQledgerTx(tx, REPLAY_CHAIN_ID, rollupId)) {
      rejected++;
      continue;
    }
    if (tx.recipient !== undefined || tx.recipientBytes) withdrawals++;
    else transfers++;
  }
  return { deposits, transfers, withdrawals, rejected };
}

export const norm = (h: string) => h.replace(/^0x/, "").toLowerCase();

export type RestLike = ReturnType<typeof createRdkClient>["rest"];
type TxResponse = {
  txhash?: string;
  height?: string | number;
  tx?: { body?: { messages?: Array<Record<string, unknown>> } };
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};

function attrs(ev: { attributes?: Array<{ key: string; value?: string }> }) {
  const out: Record<string, string> = {};
  for (const a of ev.attributes ?? []) out[String(a.key)] = String(a.value ?? "");
  return out;
}
const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

/**
 * Reads a rollup's whole L1 inbox in two indexed queries (posts + deposits), keyed by
 * inbox sequence. Unlike the SDK's per-range fetch, it does not need the chain to still
 * hold old accumulators: each batch range is checked against the batch's own dataHash.
 */
const SCAN_PAGE = 100;

/**
 * Walk every transaction matching `query` in ascending height, one page at a time, handing each
 * page to `onPage` and then letting it go. The SDK's searchTxs keeps every page in memory until the
 * end; for a busy rollup (sealed-scouts-1: ~19k posts, each tx carrying ML-DSA-87 signatures and
 * keys) that held around a gigabyte at once. Paging by height keeps one page alive at a time.
 */
/** searchTxs, retried on rate limits (429) and server errors with backoff; other errors are thrown. */
async function searchRetry(rest: RestLike, q: string, opts: { maxPages: number; pageLimit: number }): Promise<TxResponse[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await rest.searchTxs(q, opts)) as unknown as TxResponse[];
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt >= 4 || !/\b(429|5\d\d)\b|Too Many Requests|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 1_000 * (attempt + 1) ** 2));
    }
  }
}

async function scanTxs(rest: RestLike, query: string, sinceHeight: number, onPage: (txs: TxResponse[]) => Promise<void>): Promise<void> {
  const seen = new Set<string>();
  let h = sinceHeight;
  const take = async (list: TxResponse[]) => {
    const fresh = list.filter((t) => !seen.has(String(t.txhash)));
    for (const t of fresh) seen.add(String(t.txhash));
    if (fresh.length) await onPage(fresh);
  };
  for (;;) {
    const q = h > 0 ? `${query} AND tx.height>=${h}` : query;
    const page = await searchRetry(rest, q, { maxPages: 1, pageLimit: SCAN_PAGE });
    await take(page);
    if (page.length < SCAN_PAGE) return;
    const last = Number(page[page.length - 1]?.height ?? 0);
    if (last <= h) {
      // A whole page inside one block: read that block completely, then move past it.
      const block = await searchRetry(rest, `${query} AND tx.height=${h}`, { maxPages: 1000, pageLimit: SCAN_PAGE });
      await take(block);
      h += 1;
    } else {
      h = last; // inclusive: the rest of that block comes on the next page
    }
    await breathe();
  }
}

async function fetchInboxFrom(rest: RestLike, rollupId: string, sinceHeight: number): Promise<Map<number, QledgerEntry>> {
  const bySeq = new Map<number, QledgerEntry>();
  const q = (t: string) => `${t}.rollup_id='${rollupId}'`;
  // Posts can arrive wrapped in authz MsgExec (the SDK's own reader misses these).
  const flatten = (list: Array<Record<string, unknown>>): Array<Record<string, unknown>> =>
    list.flatMap((m) =>
      m["@type"] === "/cosmos.authz.v1beta1.MsgExec" && Array.isArray(m.msgs) ? flatten(m.msgs as Array<Record<string, unknown>>) : [m]
    );

  const onPosts = async (txs: TxResponse[]) => {
    for (const tx of txs) {
      await breathe();
      const height = BigInt(String(tx.height ?? "0"));
      const msgs = flatten(tx.tx?.body?.messages ?? []).filter((m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData");
      for (const ev of tx.events ?? []) {
        if (ev.type !== "rdk_data_posted") continue;
        const a = attrs(ev);
        if (a.rollup_id !== rollupId) continue;
        const m = msgs.find((x) => bytesToHex(postedDataHash(b64(String(x.data ?? "")))) === a.data_hash && String(x.poster) === a.poster);
        if (!m) throw new Error(`Post ${a.sequence} in tx ${tx.txhash} could not be matched to its payload.`);
        // Copy the strings out of the page so the page itself can be collected.
        bySeq.set(Number(a.sequence), { height, poster: (" " + a.poster).slice(1), payload: b64(String(m.data)) });
      }
    }
  };
  const onDeposits = async (txs: TxResponse[]) => {
    for (const tx of txs) {
      const height = BigInt(String(tx.height ?? "0"));
      for (const ev of tx.events ?? []) {
        if (ev.type !== "rdk_rollup_deposit") continue;
        const a = attrs(ev);
        if (a.rollup_id !== rollupId) continue;
        bySeq.set(Number(a.sequence), {
          height,
          poster: `deposit:${a.depositor}`,
          payload: encodeQledgerDeposit(hexToBytes(a.account), BigInt((a.amount ?? "0").replace(/uqor$/, ""))),
        });
      }
    }
  };
  await Promise.all([
    scanTxs(rest, q("rdk_data_posted"), sinceHeight, onPosts),
    scanTxs(rest, q("rdk_rollup_deposit"), sinceHeight, onDeposits),
  ]);
  return bySeq;
}

/**
 * One inbox per rollup, shared by every tool (Replay, the network board, Exits, the debugger,
 * What-if, the watchtower). An L1 inbox is append-only chain data, so after the first full read only
 * transactions at or above the last height seen are fetched and merged in. Large inboxes are also
 * saved under .qorva/inbox so a restart does not repeat a read that takes minutes against a
 * rate-limited API.
 */
interface InboxCache {
  entries: Map<number, QledgerEntry>;
  maxHeight: number;
  at: number;
  savedSize: number;
  inflight: Promise<Map<number, QledgerEntry>> | null;
}
const IG = globalThis as unknown as { __qorvaInbox?: Map<string, InboxCache> };
const inboxCache: Map<string, InboxCache> = (IG.__qorvaInbox ??= new Map());
const INBOX_FRESH_MS = 4_000;
const INBOX_PERSIST_MIN = 300;
const inboxFile = (rollupId: string) => path.join(process.cwd(), ".qorva", "inbox", `${rollupId}.ndjson`);

// Cache format: one JSON header line, then one entry per line: [sequence, height, poster, payloadBase64].
// Read and written line by line, so a 100 MB inbox never sits in memory as one string.
async function loadInboxFromDisk(rollupId: string): Promise<InboxCache | null> {
  let stream: ReturnType<typeof createReadStream> | null = null;
  try {
    if (!existsSync(inboxFile(rollupId))) return null;
    stream = createReadStream(inboxFile(rollupId), { encoding: "utf8" });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    const entries = new Map<number, QledgerEntry>();
    let maxHeight = 0;
    let header = true;
    let n = 0;
    for await (const line of lines) {
      if (!line) continue;
      if (header) {
        const h = JSON.parse(line) as { v?: number; rollupId?: string };
        if (h.v !== 2 || h.rollupId !== rollupId) return null;
        header = false;
        continue;
      }
      const [seq, height, poster, payload] = JSON.parse(line) as [number, string, string, string];
      entries.set(seq, { height: BigInt(height), poster, payload: b64(payload) });
      maxHeight = Math.max(maxHeight, Number(height));
      if (++n % 500 === 0) await breathe();
    }
    return header ? null : { entries, maxHeight, at: 0, savedSize: entries.size, inflight: null };
  } catch {
    return null;
  } finally {
    stream?.destroy();
  }
}

async function saveInboxToDisk(rollupId: string, c: InboxCache) {
  if (c.entries.size < INBOX_PERSIST_MIN || c.entries.size === c.savedSize) return;
  // Only inside a Qorva deployment (which keeps its data in .qorva); the CLI and GitHub Action
  // bundle this file and must not write cache files into someone else's repository.
  if (!existsSync(path.join(process.cwd(), ".qorva"))) return;
  try {
    await fs.mkdir(path.dirname(inboxFile(rollupId)), { recursive: true });
    const tmp = `${inboxFile(rollupId)}.${process.pid}.tmp`;
    const fh = await fs.open(tmp, "w");
    try {
      await fh.write(JSON.stringify({ v: 2, rollupId }) + "\n");
      let chunk: string[] = [];
      for (const [seq, e] of c.entries) {
        chunk.push(JSON.stringify([seq, String(e.height), e.poster, Buffer.from(e.payload).toString("base64")]));
        if (chunk.length >= 500) {
          await fh.write(chunk.join("\n") + "\n");
          chunk = [];
          await breathe();
        }
      }
      if (chunk.length) await fh.write(chunk.join("\n") + "\n");
    } finally {
      await fh.close();
    }
    await fs.rename(tmp, inboxFile(rollupId));
    c.savedSize = c.entries.size;
  } catch {
    /* the cache is an optimisation; a read-only disk must not break replay */
  }
}

export async function fetchWholeInbox(rest: RestLike, rollupId: string): Promise<Map<number, QledgerEntry>> {
  let c = inboxCache.get(rollupId);
  if (!c) {
    c = (await loadInboxFromDisk(rollupId)) ?? { entries: new Map(), maxHeight: 0, at: 0, savedSize: 0, inflight: null };
    const raced = inboxCache.get(rollupId);
    if (raced) c = raced;
    else inboxCache.set(rollupId, c);
  }
  const cache = c;
  if (cache.inflight) return cache.inflight;
  if (cache.at && Date.now() - cache.at < INBOX_FRESH_MS) return new Map(cache.entries);
  cache.inflight = (async () => {
    // Re-read from the last height seen (inclusive): a block can hold several posts.
    let fresh: Map<number, QledgerEntry>;
    try {
      fresh = await fetchInboxFrom(rest, rollupId, cache.maxHeight);
    } catch (e) {
      // Only a top-up failed: the cached inbox is still exactly what the chain holds up to its
      // last height. Use it; batches past it are reported as "not in the index yet", not hidden.
      if (cache.entries.size) return new Map(cache.entries);
      throw e;
    }
    for (const [seq, e] of fresh) {
      cache.entries.set(seq, e);
      cache.maxHeight = Math.max(cache.maxHeight, Number(e.height));
    }
    cache.at = Date.now();
    void saveInboxToDisk(rollupId, cache);
    return new Map(cache.entries);
  })().finally(() => {
    cache.inflight = null;
  });
  return cache.inflight;
}

/** Forked ledgers kept in memory so the console can run what-if transactions on them. */
const forks = new Map<string, { ledger: QledgerLedger; at: number; batchIndex: number }>();
export function getFork(rollupId: string) {
  return forks.get(rollupId) ?? null;
}

export async function replayRollup(
  rollupId: string,
  emit: (e: ReplayEvent) => void,
  opts: { maxBatches?: number } = {}
): Promise<void> {
  const started = Date.now();
  const rdk = createRdkClient({ network: "testnet" });
  const chainId = REPLAY_CHAIN_ID;

  const [rollup, rawBatches] = await Promise.all([rdk.rest.getRollup(rollupId), rdk.rest.listBatches(rollupId)]);
  if (rollup.executionVm !== "qledger-v1") {
    throw new Error(
      `${rollupId} runs ${rollup.executionVm || "a custom VM"}; Replay re-executes qledger-v1 rollups only.`
    );
  }
  const batches: BatchView[] = [...rawBatches].sort((a, b) => a.batchIndex - b.batchIndex);
  const limit = opts.maxBatches ?? 400;

  emit({
    type: "start",
    rollupId,
    executionVm: rollup.executionVm,
    sequencing: rollup.sequencing,
    batchCount: batches.length,
    creator: rollup.creator,
  });

  const inbox = await fetchWholeInbox(rdk.rest, rollupId);
  const ledger = new QledgerLedger();
  let acc: Uint8Array = EMPTY_INBOX_ACC;
  let seq = 0;
  let matched = 0;
  let diverged = 0;
  let skipped = 0;
  let replayed = 0;
  let lastIndex = -1;

  for (const b of batches.slice(0, limit)) {
    await breathe();
    const t = Date.now();
    if (b.inboxStart !== seq) {
      emit({
        type: "skip",
        batchIndex: b.batchIndex,
        reason: `Inbox gap: replay is at sequence ${seq}, batch starts at ${b.inboxStart}. Remaining batches cannot be replayed from genesis.`,
      });
      skipped += batches.length - replayed;
      break;
    }
    const entries: QledgerEntry[] = [];
    let missing = -1;
    for (let s2 = seq + 1; s2 <= b.inboxEnd; s2++) {
      const e = inbox.get(s2);
      if (!e) {
        missing = s2;
        break;
      }
      entries.push(e);
    }
    if (missing >= 0) {
      emit({
        type: "skip",
        batchIndex: b.batchIndex,
        reason: `Inbox entry ${missing} is not in the testnet transaction index, so this and later batches cannot be replayed.`,
      });
      skipped += batches.length - replayed;
      break;
    }
    const accFrom = acc;
    acc = qledgerAccumulate({ chainId, rollupId, from: seq, accFrom, entries }) as Uint8Array;
    const committed = norm(b.dataHash ?? "");
    const inboxVerified = committed
      ? bytesToHex(
          inboxRangeHash({ chainId, rollupId, from: BigInt(seq), to: BigInt(b.inboxEnd), accFrom, accTo: acc })
        ) === committed
      : null;
    seq = b.inboxEnd;

    const before = ledger.accounts().length;
    const res = executeQledger({ chainId, rollupId }, ledger, entries);
    const replayedRoot = bytesToHex(res.stateRoot);
    // A root only counts as reproduced if the inbox range it came from also hashes to the batch's
    // committed dataHash; otherwise we may have replayed different data than the sequencer committed to.
    const match = replayedRoot === norm(b.stateRoot) && inboxVerified !== false;
    const c = classify(entries, rollupId);
    match ? matched++ : diverged++;
    replayed++;
    lastIndex = b.batchIndex;

    emit({
      type: "batch",
      batchIndex: b.batchIndex,
      inboxStart: b.inboxStart,
      inboxEnd: b.inboxEnd,
      entries: entries.length,
      deposits: c.deposits,
      transfers: c.transfers,
      withdrawals: c.withdrawals,
      rejected: c.rejected,
      chainTxCount: b.txCount,
      chainStateRoot: `0x${norm(b.stateRoot)}`,
      replayedStateRoot: `0x${replayedRoot}`,
      match,
      inboxVerified,
      submittedAt: b.submittedAt,
      accounts: Math.max(before, ledger.accounts().length),
      ms: Date.now() - t,
    });
  }

  forks.set(rollupId, { ledger, at: Date.now(), batchIndex: lastIndex });

  emit({
    type: "done",
    rollupId,
    batchesReplayed: replayed,
    matched,
    diverged,
    skipped,
    accounts: ledger
      .accounts()
      .slice(0, 50)
      .map((a) => ({
        accountIdHex: `0x${bytesToHex(a.id)}`,
        balanceQor: uqorToQor(a.balance),
        nonce: Number(a.nonce),
      })),
    finalStateRoot: `0x${bytesToHex(ledger.root())}`,
    ms: Date.now() - started,
  });
}
