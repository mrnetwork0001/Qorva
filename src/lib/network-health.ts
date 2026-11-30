import { promises as fs } from "node:fs";
import path from "node:path";
import {
  createRdkClient,
  buildSettlementReceipt,
  verifySettlementReceipt,
  isRestNotFound,
  type BatchView,
  type RollupView,
} from "@qorechain/rdk";
import { replayRollup, norm, REPLAY_CHAIN_ID, type ReplayEvent } from "./replay-engine";

/**
 * Qorva Network Health — replays every qledger-v1 rollup on QoreChain testnet and
 * reports how many of its settled batches reproduce, plus whether the latest batch
 * yields a valid settlement receipt.
 *
 * Every number on the board was measured by a replay or a chain read. A value we did
 * not measure is `null`, never a guess.
 */

/* ------------------------------------------------------------------------ */
/* Types                                                                    */
/* ------------------------------------------------------------------------ */

export type ReceiptStatus = "valid" | "invalid" | "unanchored" | "error";

export type HealthVerdict =
  | "reproduced" // every settled batch re-executed to the chain's state root
  | "diverged" // at least one batch re-executed to a different root
  | "partial" // no divergence, but some batches could not be replayed
  | "no-batches"
  | "not-replayable" // custom VM — we have no reference executor for it
  | "error"; // the check itself failed (RPC, decoding…)

export interface ReceiptCheck {
  status: ReceiptStatus;
  batchIndex: number;
  checkedAt: string;
  reason?: string;
}

export interface RollupHealthReport {
  rollupId: string;
  creator: string;
  status: string;
  executionVm: string;
  sequencing: string;
  replayable: boolean;
  verdict: HealthVerdict;
  batchCount: number | null;
  /** Replay counters: null when no replay ran (custom VM, no batches, error). */
  replayed: number | null;
  matched: number | null;
  diverged: number | null;
  skipped: number | null;
  /** Batches whose replayed inbox range hashed to the dataHash committed on L1. */
  inboxVerified: number | null;
  /** Batches that carried a dataHash to check against (denominator for inboxVerified). */
  inboxChecked: number | null;
  /** First few batch indexes whose replayed root differed from the settled root. */
  divergedBatches: number[];
  skipReason?: string;
  latestBatch: { index: number; submittedAt: number; stateRoot: string } | null;
  receipt: ReceiptCheck | null;
  /** When the batch list was last read from the chain. */
  checkedAt: string;
  /** When the replay numbers were last produced (may be older if the batch count was unchanged). */
  replayedAt: string | null;
  /** True when replay numbers were carried over because nothing new was settled. */
  reused: boolean;
  /** How long the last full replay took (ms); carried over when the replay is reused. */
  replayMs: number | null;
  /** Human note when numbers are carried over, e.g. a heavy rollup whose new batches await the next replay. */
  note?: string;
  ms: number;
  error?: string;
}

export interface HealthTotals {
  rollups: number;
  qledgerRollups: number;
  /** Sum of batchCount over qledger-v1 rollups. */
  batches: number;
  replayed: number;
  matched: number;
  diverged: number;
  skipped: number;
  inboxVerified: number;
  rollupsReproduced: number;
  rollupsDiverged: number;
  rollupsErrored: number;
  receiptsValid: number;
  receiptsChecked: number;
}

export interface HealthBoard {
  chainId: string;
  generatedAt: string;
  sweepMs: number;
  rollups: RollupHealthReport[];
  totals: HealthTotals;
}

export interface HealthBoardResponse {
  board: HealthBoard | null;
  ageMs: number | null;
  stale: boolean;
  refreshing: boolean;
  progress: { done: number; total: number } | null;
  /** Where this board came from: a sweep in this process, or the copy persisted on disk. */
  source: "memory" | "disk" | null;
  lastError: string | null;
}

/* ------------------------------------------------------------------------ */
/* State (kept on globalThis so dev hot reloads and separate route bundles   */
/* share one cache)                                                         */
/* ------------------------------------------------------------------------ */

const BOARD_TTL_MS = 5 * 60_000;
const ROLLUP_TTL_MS = 60_000;
const RECEIPT_OK_TTL_MS = 10 * 60_000;
const RECEIPT_RETRY_TTL_MS = 60_000;
const CONCURRENCY = 3;
// Covers the busiest testnet rollup (sealed-scouts-1, ~2,960 batches) with headroom.
const MAX_BATCHES = 5000;
/** A rollup whose replay took longer than this is re-replayed at most every HEAVY_INTERVAL_MS. */
const HEAVY_REPLAY_MS = 30_000;
const HEAVY_INTERVAL_MS = 30 * 60_000;
const HEALTH_FILE = path.join(process.cwd(), ".qorva", "health.json");

interface State {
  board: HealthBoard | null;
  source: "memory" | "disk" | null;
  loaded: boolean;
  inflight: Promise<HealthBoard> | null;
  progress: { done: number; total: number } | null;
  lastError: string | null;
  single: Map<string, { at: number; report: RollupHealthReport }>;
  singleInflight: Map<string, Promise<RollupHealthReport | null>>;
  receipts: Map<string, { at: number; check: ReceiptCheck }>;
  receiptInflight: Map<string, Promise<ReceiptCheck>>;
}

const G = globalThis as unknown as { __qorvaHealth?: State };
const S: State = (G.__qorvaHealth ??= {
  board: null,
  source: null,
  loaded: false,
  inflight: null,
  progress: null,
  lastError: null,
  single: new Map(),
  singleInflight: new Map(),
  receipts: new Map(),
  receiptInflight: new Map(),
});

const rdk = () => createRdkClient({ network: "testnet" });

/* ------------------------------------------------------------------------ */
/* Persistence                                                              */
/* ------------------------------------------------------------------------ */

/**
 * The board another process (the web app) last saved, read from disk without sweeping anything.
 * Lets the alerts worker reuse the web app's replays instead of re-running every rollup itself.
 */
export async function readSavedHealthBoard(): Promise<HealthBoard | null> {
  try {
    const raw = JSON.parse(await fs.readFile(HEALTH_FILE, "utf8")) as HealthBoard;
    return raw && Array.isArray(raw.rollups) && raw.generatedAt ? raw : null;
  } catch {
    return null;
  }
}

async function loadFromDisk() {
  if (S.loaded) return;
  S.loaded = true;
  try {
    const raw = JSON.parse(await fs.readFile(HEALTH_FILE, "utf8")) as HealthBoard;
    if (raw && Array.isArray(raw.rollups) && raw.generatedAt && !S.board) {
      S.board = raw;
      S.source = "disk";
    }
  } catch {
    /* no board persisted yet */
  }
}

async function saveToDisk(board: HealthBoard) {
  try {
    await fs.mkdir(path.dirname(HEALTH_FILE), { recursive: true });
    const tmp = `${HEALTH_FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(board, null, 2));
    await fs.rename(tmp, HEALTH_FILE);
  } catch (e) {
    console.warn("[network-health] could not persist board:", e instanceof Error ? e.message : e);
  }
}

/* ------------------------------------------------------------------------ */
/* Receipts                                                                 */
/* ------------------------------------------------------------------------ */

function receiptTtl(c: ReceiptCheck) {
  return c.status === "valid" || c.status === "invalid" ? RECEIPT_OK_TTL_MS : RECEIPT_RETRY_TTL_MS;
}

/** Build the latest batch's settlement receipt from chain state and verify it against the chain. Cached per batch. */
export async function checkLatestReceipt(rollupId: string, batchIndex: number): Promise<ReceiptCheck> {
  const key = `${rollupId}#${batchIndex}`;
  const hit = S.receipts.get(key);
  if (hit && Date.now() - hit.at < receiptTtl(hit.check)) return hit.check;
  const pending = S.receiptInflight.get(key);
  if (pending) return pending;

  const run = (async (): Promise<ReceiptCheck> => {
    const client = rdk();
    const checkedAt = new Date().toISOString();
    let receipt;
    try {
      receipt = await buildSettlementReceipt(client, rollupId, batchIndex);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Only the chain's own "nothing anchors this" answers count as unanchored. Rate limits (429),
      // 5xx and transport failures are errors: we could not tell.
      const unanchored =
        /no anchor commits|no state anchor found|has no layer_id|not anchored/i.test(msg) ||
        /\/anchors?\/\S+ failed: 404/.test(msg);
      return { status: unanchored ? "unanchored" : "error", batchIndex, checkedAt, reason: msg };
    }
    try {
      const v = await verifySettlementReceipt(receipt, { client });
      return {
        status: v.valid ? "valid" : "invalid",
        batchIndex,
        checkedAt,
        reason: v.valid
          ? undefined
          : v.reason ??
            Object.entries(v.checks)
              .filter(([, ok]) => !ok)
              .map(([k]) => k)
              .join(", "),
      };
    } catch (e) {
      return { status: "error", batchIndex, checkedAt, reason: e instanceof Error ? e.message : String(e) };
    }
  })()
    .then((check) => {
      S.receipts.set(key, { at: Date.now(), check });
      return check;
    })
    .finally(() => S.receiptInflight.delete(key));

  S.receiptInflight.set(key, run);
  return run;
}

/* ------------------------------------------------------------------------ */
/* One rollup                                                               */
/* ------------------------------------------------------------------------ */

function verdictOf(r: Pick<RollupHealthReport, "replayed" | "matched" | "diverged" | "batchCount">): HealthVerdict {
  if ((r.diverged ?? 0) > 0) return "diverged";
  if (r.batchCount === 0) return "no-batches";
  if (r.replayed !== null && r.replayed === r.batchCount && r.matched === r.replayed) return "reproduced";
  return "partial";
}

/** Same batch list as last time (count + latest root) → replay result cannot have changed. */
function unchanged(prev: RollupHealthReport | undefined, count: number, latest: BatchView | undefined) {
  return (
    !!prev &&
    !prev.error &&
    prev.replayed !== null &&
    prev.batchCount === count &&
    (prev.latestBatch?.stateRoot ?? "") === (latest ? norm(latest.stateRoot) : "")
  );
}

async function checkRollup(view: RollupView, prev?: RollupHealthReport): Promise<RollupHealthReport> {
  const t0 = Date.now();
  const checkedAt = new Date().toISOString();
  const replayable = view.executionVm === "qledger-v1";
  const base: RollupHealthReport = {
    rollupId: view.rollupId,
    creator: view.creator,
    status: view.status,
    executionVm: view.executionVm || "",
    sequencing: view.sequencing || "",
    replayable,
    verdict: replayable ? "error" : "not-replayable",
    batchCount: null,
    replayed: null,
    matched: null,
    diverged: null,
    skipped: null,
    inboxVerified: null,
    inboxChecked: null,
    divergedBatches: [],
    latestBatch: null,
    receipt: null,
    checkedAt,
    replayedAt: null,
    reused: false,
    replayMs: null,
    ms: 0,
  };

  let batches: BatchView[];
  try {
    batches = [...(await rdk().rest.listBatches(view.rollupId))].sort((a, b) => a.batchIndex - b.batchIndex);
  } catch (e) {
    return { ...base, verdict: "error", error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 };
  }
  const latest = batches[batches.length - 1];
  base.batchCount = batches.length;
  base.latestBatch = latest
    ? { index: latest.batchIndex, submittedAt: latest.submittedAt, stateRoot: norm(latest.stateRoot) }
    : null;

  const receiptP = latest ? checkLatestReceipt(view.rollupId, latest.batchIndex) : Promise.resolve(null);

  if (!replayable) {
    base.receipt = await receiptP;
    base.ms = Date.now() - t0;
    return base;
  }
  if (batches.length === 0) {
    return { ...base, verdict: "no-batches", replayed: 0, matched: 0, diverged: 0, skipped: 0, ms: Date.now() - t0 };
  }

  const same = !!prev && unchanged(prev, batches.length, latest);
  // Heavy rollups (thousands of batches, minutes to replay) settle new batches constantly; replaying
  // them from genesis on every sweep would starve the rest. Carry the last replay over and say so.
  const heavyFresh =
    !!prev &&
    !prev.error &&
    prev.replayed !== null &&
    (prev.replayMs ?? prev.ms) > HEAVY_REPLAY_MS &&
    !!prev.replayedAt &&
    Date.now() - new Date(prev.replayedAt).getTime() < HEAVY_INTERVAL_MS;
  if (prev && (same || heavyFresh)) {
    const newSince = Math.max(0, batches.length - (prev.batchCount ?? 0));
    const r: RollupHealthReport = {
      ...base,
      replayed: prev.replayed,
      matched: prev.matched,
      diverged: prev.diverged,
      skipped: prev.skipped,
      inboxVerified: prev.inboxVerified,
      inboxChecked: prev.inboxChecked,
      divergedBatches: prev.divergedBatches,
      skipReason: prev.skipReason,
      replayedAt: prev.replayedAt,
      replayMs: prev.replayMs ?? prev.ms,
      reused: true,
      note:
        same || newSince === 0
          ? undefined
          : `${newSince} batch${newSince === 1 ? "" : "es"} settled since the last replay (which took ${Math.round(
              (prev.replayMs ?? prev.ms) / 1000
            )} s); this rollup is re-replayed every ${HEAVY_INTERVAL_MS / 60_000} min.`,
      receipt: await receiptP,
    };
    r.verdict = verdictOf(r);
    r.ms = Date.now() - t0;
    return r;
  }

  let replayed = 0;
  let matched = 0;
  let diverged = 0;
  let skipped = 0;
  let inboxVerified = 0;
  let inboxChecked = 0;
  let startCount: number | null = null;
  let skipReason: string | undefined;
  let streamError: string | undefined;
  const divergedBatches: number[] = [];
  const onEvent = (e: ReplayEvent) => {
    if (e.type === "start") startCount = e.batchCount;
    else if (e.type === "batch") {
      replayed++;
      if (e.match) matched++;
      else {
        diverged++;
        if (divergedBatches.length < 10) divergedBatches.push(e.batchIndex);
      }
      if (e.inboxVerified !== null) {
        inboxChecked++;
        if (e.inboxVerified) inboxVerified++;
      }
    } else if (e.type === "skip") skipReason ??= `batch ${e.batchIndex}: ${e.reason}`;
    else if (e.type === "done") skipped = e.skipped;
    else if (e.type === "error") streamError = e.message;
  };

  const tReplay = Date.now();
  try {
    await replayRollup(view.rollupId, onEvent, { maxBatches: MAX_BATCHES });
  } catch (e) {
    streamError = e instanceof Error ? e.message : String(e);
  }
  const receipt = await receiptP;

  if (streamError && replayed === 0) {
    return { ...base, verdict: "error", receipt, error: streamError, ms: Date.now() - t0 };
  }
  const r: RollupHealthReport = {
    ...base,
    // The replay read its own batch list; use that count so replayed/batchCount is one consistent snapshot.
    batchCount: startCount ?? base.batchCount,
    replayed,
    matched,
    diverged,
    skipped,
    inboxVerified,
    inboxChecked,
    divergedBatches,
    skipReason,
    receipt,
    replayedAt: new Date().toISOString(),
    replayMs: Date.now() - tReplay,
    error: streamError,
  };
  r.verdict = streamError && diverged === 0 ? "error" : verdictOf(r);
  r.ms = Date.now() - t0;
  return r;
}

/* ------------------------------------------------------------------------ */
/* Board                                                                    */
/* ------------------------------------------------------------------------ */

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function totalsOf(rows: RollupHealthReport[]): HealthTotals {
  const q = rows.filter((r) => r.replayable);
  const sum = (f: (r: RollupHealthReport) => number | null) => q.reduce((a, r) => a + (f(r) ?? 0), 0);
  const receipts = rows.filter((r) => r.receipt);
  return {
    rollups: rows.length,
    qledgerRollups: q.length,
    batches: sum((r) => r.batchCount),
    replayed: sum((r) => r.replayed),
    matched: sum((r) => r.matched),
    diverged: sum((r) => r.diverged),
    skipped: sum((r) => r.skipped),
    inboxVerified: sum((r) => r.inboxVerified),
    rollupsReproduced: q.filter((r) => r.verdict === "reproduced").length,
    rollupsDiverged: q.filter((r) => r.verdict === "diverged").length,
    rollupsErrored: rows.filter((r) => r.verdict === "error").length,
    receiptsValid: receipts.filter((r) => r.receipt!.status === "valid").length,
    receiptsChecked: receipts.length,
  };
}

async function sweep(): Promise<HealthBoard> {
  const t0 = Date.now();
  const views = await rdk().rest.listRollups();
  const prevById = new Map((S.board?.rollups ?? []).map((r) => [r.rollupId, r]));
  // Most recent single-rollup checks are newer evidence than the last board.
  for (const [id, s] of S.single) {
    const p = prevById.get(id);
    if (!p || s.report.checkedAt > p.checkedAt) prevById.set(id, s.report);
  }
  S.progress = { done: 0, total: views.length };
  // Replayable rollups first so slow replays start early; custom VMs are cheap.
  const ordered = [...views].sort((a, b) => Number(b.executionVm === "qledger-v1") - Number(a.executionVm === "qledger-v1"));
  const rows = await pool(ordered, CONCURRENCY, async (v) => {
    const r = await checkRollup(v, prevById.get(v.rollupId));
    if (S.progress) S.progress.done++;
    S.single.set(r.rollupId, { at: Date.now(), report: r });
    return r;
  });
  rows.sort((a, b) => a.rollupId.localeCompare(b.rollupId));
  return {
    chainId: REPLAY_CHAIN_ID,
    generatedAt: new Date().toISOString(),
    sweepMs: Date.now() - t0,
    rollups: rows,
    totals: totalsOf(rows),
  };
}

function refresh(): Promise<HealthBoard> {
  if (!S.inflight) {
    S.inflight = sweep()
      .then(async (board) => {
        S.board = board;
        S.source = "memory";
        S.lastError = null;
        await saveToDisk(board);
        return board;
      })
      .catch((e) => {
        S.lastError = e instanceof Error ? e.message : String(e);
        throw e;
      })
      .finally(() => {
        S.inflight = null;
        S.progress = null;
      });
  }
  return S.inflight;
}

function snapshot(): HealthBoardResponse {
  const age = S.board ? Date.now() - new Date(S.board.generatedAt).getTime() : null;
  return {
    board: S.board,
    ageMs: age,
    stale: age === null || age > BOARD_TTL_MS,
    refreshing: !!S.inflight,
    progress: S.progress ? { ...S.progress } : null,
    source: S.source,
    lastError: S.lastError,
  };
}

/**
 * The network health board. Stale-while-revalidate:
 * - `fresh` forces a new sweep and waits for it;
 * - with no board at all (first ever run) it waits for the first sweep, unless `wait: false`;
 * - otherwise it returns the cached board immediately and refreshes it in the background once
 *   it is older than five minutes.
 */
export async function getHealthBoard(opts: { fresh?: boolean; wait?: boolean } = {}): Promise<HealthBoardResponse> {
  await loadFromDisk();
  if (opts.fresh) {
    await refresh();
    return snapshot();
  }
  if (!S.board) {
    const p = refresh();
    if (opts.wait === false) {
      p.catch(() => {});
      return snapshot();
    }
    await p;
    return snapshot();
  }
  if (Date.now() - new Date(S.board.generatedAt).getTime() > BOARD_TTL_MS) refresh().catch(() => {});
  return snapshot();
}

/**
 * Health of one rollup, for badges. Uses the board's row when it is under a minute old,
 * otherwise re-checks the rollup (re-replaying only if new batches settled). `null` when
 * the chain has no rollup by that id.
 */
export async function getRollupHealth(rollupId: string, opts: { fresh?: boolean } = {}): Promise<RollupHealthReport | null> {
  await loadFromDisk();
  const now = Date.now();
  if (!opts.fresh) {
    const hit = S.single.get(rollupId);
    if (hit && now - hit.at < ROLLUP_TTL_MS) return hit.report;
    const row = S.board?.rollups.find((r) => r.rollupId === rollupId);
    if (row && now - new Date(row.checkedAt).getTime() < ROLLUP_TTL_MS) return row;
  }
  const pending = S.singleInflight.get(rollupId);
  if (pending) return pending;

  const run = (async () => {
    let view: RollupView;
    try {
      view = await rdk().rest.getRollup(rollupId);
    } catch (e) {
      if (isRestNotFound(e)) return null;
      throw e;
    }
    if (!view || !view.rollupId) return null;
    const hit = S.single.get(rollupId)?.report;
    const row = S.board?.rollups.find((r) => r.rollupId === rollupId);
    const prev = hit && (!row || hit.checkedAt > row.checkedAt) ? hit : row;
    const report = await checkRollup(view, prev);
    S.single.set(rollupId, { at: Date.now(), report });
    return report;
  })().finally(() => S.singleInflight.delete(rollupId));

  S.singleInflight.set(rollupId, run);
  return run;
}
