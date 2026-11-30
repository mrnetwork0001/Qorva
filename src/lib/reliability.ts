/**
 * Rollup reliability scorecard — how a QoreChain rollup actually behaves on qorechain-diana, measured from
 * chain data only (x/rdk REST, x/multilayer REST, the tx index, and the consensus RPC). It complements the
 * PQC hygiene score (src/lib/pqc-hygiene.ts), which grades cryptographic posture, with operational reliability.
 *
 * Nothing here is estimated. A value that cannot be measured is `null` (shown as "—") and the score component
 * that depends on it is `unknown`: it earns 0 and is reported as unmeasured, never guessed and never a fail.
 * Every metric group carries the exact REST URL / RPC URL / tx-index query it was computed from.
 *
 * ---------------------------------------------------------------------------------------------------------
 * INPUTS
 *   chain tip      RPC /status: latest height H and its block time T (Unix s). All "now"s are chain time.
 *                  Read BEFORE the batch list, so a batch the list shows as pending was pending at T.
 *   rollup         REST /qorechain/rdk/v1/rollup/{id}: status, settlement mode, challenge_window_sec W.
 *   batches        REST /qorechain/rdk/v1/batches/{id}?limit=100&start_index=…, every page ("surviving"
 *                  batches: what the chain still holds).
 *   removed        A rejected batch is deleted and its index reused (see src/lib/watchtower.ts), so the batch
 *                  list never shows it. Each rdk_fraud_upheld event (watchtower.ts fraudUpheldEvents) removes
 *                  exactly one batch. Its submission is recovered from the tx index
 *                  (batch_submitted.rollup_id=… AND batch_submitted.batch_index=N: the latest submission at or
 *                  below the upheld height not already matched); its removal time is the block time of the
 *                  upheld height (RPC /header). Cross-check: tx-index batch_submitted total = surviving + removed.
 *   submissions S  surviving ∪ removed, ordered by submission height (then index).
 *
 * METRICS
 *   Cadence        Intervals between consecutive submissions in S: Δ submittedAt (blocks) and Δ submittedTime
 *                  (seconds; only where both batches carry a block time, i.e. the time-based window era).
 *                  Reported: n, median, p90, max. Time since last batch = H − last.submittedAt blocks and
 *                  T − last.submittedTime seconds.
 *   Anchor latency For each surviving batch b, its anchor is the x/multilayer anchor a with
 *                  a.layerHeight = b.batchIndex AND a.stateRoot = b.stateRoot. latency = a.mainChainHeight −
 *                  b.submittedAt blocks, a.anchoredAt − b.submittedTime seconds. A surviving batch with no such
 *                  anchor is "never anchored" (as of T); share = neverAnchored / surviving. Removed batches are
 *                  excluded (their anchors are replaced when the index is reused).
 *                  Fallback when the node cannot serve the anchor list (sealed-scouts-1: gRPC 10 MiB limit, the
 *                  gateway answers 429 / RESOURCE_EXHAUSTED), exactly as pqc-hygiene.ts does: the anchored share
 *                  is min(1, tx-index state_anchored count / surviving batches) — a ratio of two counts, which
 *                  cannot name the unanchored batches and may count anchors of removed batches (labelled). Latency
 *                  is then measured on the latest page (100) of state_anchored txs: event layer_height /
 *                  state_root / main_chain_height and the tx's block time, matched to batches the same way. The
 *                  per-batch never-anchored list is exact only for batches submitted at or after the oldest
 *                  sampled anchor height ("window-exact"), and reported as such.
 *   Finality       Surviving batches are finalized, in window (challenge window still open at T, per the SDK's
 *                  batchChallengeWindow, i.e. the chain's own time/blocks rule), or overdue (window closed
 *                  ≥ 60 s before T and still not finalized). Removed = upheld fraud. finalizedShare =
 *                  finalized / (finalized + removed): the share of batches that reached a terminal state by
 *                  finalizing rather than being removed. Finalization lag = finalizedAt − submittedAt (blocks,
 *                  every finalized batch); in seconds = blockTime(finalizedAt) − submittedTime for the latest 10
 *                  finalized batches only (one RPC /header per batch; labelled as a sample).
 *   Window         Each submission in S is open to challenge over [t_sub, t_close): time mode t_close =
 *   coverage       submittedTime + W, cut short at the removal time for a removed batch. Observed period
 *                  P = [first submission time, T]. coverage = |∪ open intervals ∩ P| / |P|: the fraction of the
 *                  rollup's observed life during which at least one batch could be challenged. Block-count-mode
 *                  batches (submittedTime = 0) are measured the same way in heights with the window in blocks
 *                  from batchChallengeWindow; a rollup mixing both modes is "—". W = 0 (zk validity proofs)
 *                  gives no window: coverage "—" (n/a). Also: batches open now, and upheld challenges.
 *   Liveness       active if T − last submission ≤ 24 h, quiet if ≤ 7 days, dormant beyond; no-batches if S is
 *                  empty. Batches per day: submissions in (T − 24 h, T] (exact), and |S| / observed days over
 *                  the whole observed period (only once ≥ 1 day has been observed; a shorter rate would be an
 *                  extrapolation).
 *
 * Percentiles use the nearest-rank method (p90 = sorted[ceil(0.9·n) − 1]); the median is the middle value
 * (mean of the two middle values for even n).
 *
 * ---------------------------------------------------------------------------------------------------------
 * SCORE (0–100) = floor(Σ earned), weights sum to 100. Each component is pass (full weight), partial
 * (weight × measured ratio, floored to 0.01 so a partial never rounds up to full), fail (0) or unknown (0, counted
 * as unmeasured), as in the hygiene score. 100 therefore means every scored component passed in full.
 *
 *   25  liveness          active → 25, quiet → 10 (partial), dormant / no batches → 0.
 *   15  cadence           × share of inter-batch intervals ≤ 1 h (3,600 s, the testnet rollups' challenge
 *                         window: a gap longer than a full window leaves L1 without fresh L2 state for that long).
 *                         Unknown with fewer than 2 time-stamped submissions.
 *   20  anchor coverage   × (1 − never-anchored share) — every batch root should be PQC-anchored to Main Chain.
 *   10  anchor latency    × share of measured anchored batches anchored ≤ 10 blocks after submission.
 *                         Unknown when no anchored batch could be measured.
 *   20  finality          × finalizedShare (upheld fraud removes a batch and costs here). Unknown with no
 *                         terminal batches yet.
 *   10  timeliness        × (1 − overdue / (finalized + overdue)): batches finalize once their window closes.
 *                         Unknown with nothing finalizable yet.
 *    0  window coverage   informational: being open to challenge is neither good nor bad by itself; it is how
 *                         much of the time watchers must be online. Upheld challenges are scored via finality.
 *
 * Grade: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, F below (pqc-hygiene's gradeFor).
 */
import {
  batchChallengeWindow,
  createRdkClient,
  NETWORKS,
  type AnchorView,
  type BatchView,
  type ChainTip,
  type FetchLike,
  type RollupView,
} from "@qorechain/rdk";
import { promises as fs } from "node:fs";
import path from "node:path";
import { earnedFor, gradeFor, statusForRatio, type CheckStatus, type Grade } from "./pqc-hygiene";
import { eventAttrs, fraudUpheldEvents, type FraudUpheld } from "./watchtower";

/* ------------------------------------------------------------------------ */
/* Constants                                                                */
/* ------------------------------------------------------------------------ */

export const RELIABILITY_ENDPOINTS = {
  rest: NETWORKS.testnet.endpoints.rest,
  rpc: NETWORKS.testnet.endpoints.rpc,
  chainId: NETWORKS.testnet.chainId,
} as const;

export const THRESHOLDS = {
  /** Liveness: last submission within this much chain time → active. */
  activeSecs: 24 * 3600,
  /** Liveness: within this → quiet; beyond → dormant. */
  quietSecs: 7 * 24 * 3600,
  /** Cadence: an interval up to this counts as on cadence. */
  cadenceSecs: 3600,
  /** Anchor latency: anchored within this many blocks of submission counts as prompt. */
  anchorBlocks: 10,
  /** Finality: a window closed at least this long before the tip and still not finalized is overdue. */
  overdueGraceSecs: 60,
  /** How many of the latest finalized batches get a block-time lookup for lag in seconds. */
  finalLagSample: 10,
  /** Timeline rows sent to the UI (latest submissions). */
  timelineRows: 60,
} as const;

export const COMPONENTS = [
  { id: "liveness", label: "Liveness", weight: 25 },
  { id: "cadence", label: "Batch cadence ≤ 1 h", weight: 15 },
  { id: "anchor-coverage", label: "Batches anchored", weight: 20 },
  { id: "anchor-latency", label: "Anchored promptly (≤ 10 blocks)", weight: 10 },
  { id: "finality", label: "Batches finalized, not removed", weight: 20 },
  { id: "timeliness", label: "Finalized when window closes", weight: 10 },
  { id: "window-coverage", label: "Challenge-window coverage", weight: 0 },
] as const;
export type ComponentId = (typeof COMPONENTS)[number]["id"];

const TTL_MS = 10 * 60_000;
const CONCURRENCY = 3;
const CACHE_FILE = path.join(process.cwd(), ".qorva", "reliability.json");
const CACHE_VERSION = 1;

/* ------------------------------------------------------------------------ */
/* Types                                                                    */
/* ------------------------------------------------------------------------ */

export type { CheckStatus, Grade };

export interface Source {
  kind: "rest" | "rpc" | "tx-index";
  label: string;
  /** The exact URL read (a tx-index URL carries its query). */
  url?: string;
  urls?: string[];
  /** Which reported values came from this read. */
  fields?: string[];
  value?: unknown;
}

export interface Stats {
  n: number;
  median: number | null;
  p90: number | null;
  max: number | null;
}

export interface CadenceMetric {
  submissions: number;
  removedIncluded: number;
  blocks: Stats;
  secs: Stats;
  sinceLastBlocks: number | null;
  sinceLastSecs: number | null;
  lastBatchIndex: number | null;
  /** Share of second-intervals ≤ THRESHOLDS.cadenceSecs. */
  onCadenceShare: number | null;
  sources: Source[];
}

export interface AnchorMetric {
  mode: "anchor-list" | "tx-index-fallback" | "unavailable";
  surviving: number;
  /** Batches with a matching anchor. Fallback: state_anchored event count (capped at surviving). */
  anchored: number | null;
  neverAnchored: number | null;
  neverAnchoredShare: number | null;
  /** Indices of never-anchored batches (anchor-list mode: all; fallback: window-exact sample). */
  neverAnchoredIdx: number[];
  rootMismatchIdx: number[];
  latencyBlocks: Stats;
  latencySecs: Stats;
  /** Share of latency-measured batches anchored within THRESHOLDS.anchorBlocks. */
  promptShare: number | null;
  /** Fallback only: what the latest state_anchored page covered. */
  sample?: { events: number; fromHeight: number; toHeight: number; batchesInWindow: number; neverAnchoredInWindow: number };
  error?: string;
  sources: Source[];
}

export interface FinalityMetric {
  /** surviving + removed */
  total: number;
  finalized: number;
  inWindow: number;
  overdue: number;
  overdueIdx: number[];
  removed: number;
  /** Removed batches whose submitting tx had also anchored them (state_anchored in the same tx). */
  removedAnchored: number;
  /** finalized / (finalized + removed) */
  finalizedShare: number | null;
  /** 1 − overdue / (finalized + overdue) */
  timelyShare: number | null;
  lagBlocks: Stats;
  lagSecs: Stats & { sampledIdx: number[] };
  /** tx-index batch_submitted total, for the surviving + removed cross-check. */
  txIndexSubmissions: number | null;
  sources: Source[];
}

export interface WindowMetric {
  windowSecs: number | null;
  mode: "time" | "blocks" | "mixed" | "none" | "unknown";
  coverage: number | null;
  observedFrom: number | null;
  observedTo: number | null;
  /** Seconds (time mode) or blocks (blocks mode) with ≥ 1 batch open. */
  openUnits: number | null;
  openNow: number;
  upheld: number;
  upheldEvents: FraudUpheld[];
  sources: Source[];
}

export type LivenessState = "active" | "quiet" | "dormant" | "no-batches" | "unknown";

export interface LivenessMetric {
  state: LivenessState;
  activeSecs: number;
  quietSecs: number;
  last24h: number | null;
  perDayLifetime: number | null;
  observedDays: number | null;
  sources: Source[];
}

export interface ReliabilityMetrics {
  cadence: CadenceMetric;
  anchoring: AnchorMetric;
  finality: FinalityMetric;
  window: WindowMetric;
  liveness: LivenessMetric;
}

export interface ScoreComponent {
  id: ComponentId;
  label: string;
  weight: number;
  earned: number;
  /** "info": shown beside the score, weight 0. */
  status: CheckStatus | "info";
  ratio?: number;
  /** The raw metric this component reads, in words. */
  basis: string;
  why: string;
}

export interface TimelineRow {
  batchIndex: number;
  status: "finalized" | "in-window" | "overdue" | "removed";
  submittedAt: number;
  submittedTime: number;
  anchorHeight: number | null;
  anchorTime: number | null;
  /** Anchor state for this row: matched, missing, or not determinable (fallback outside the sample). */
  anchor: "anchored" | "missing" | "unknown" | "n/a";
  finalizedAt: number | null;
  removedAt: number | null;
  /** Time mode: when the window closes (Unix s). */
  windowCloseTime: number | null;
}

export interface ReliabilityResult {
  rollupId: string;
  status: string;
  settlementMode: string;
  executionVm: string;
  score: number;
  grade: Grade;
  unmeasured: number;
  components: ScoreComponent[];
  metrics: ReliabilityMetrics;
  timeline: TimelineRow[];
  tip: ChainTip;
  measuredAt: string;
  ms: number;
  stale?: boolean;
}

export interface ReliabilityBoard {
  measuredAt: string;
  ms: number;
  weights: typeof COMPONENTS;
  thresholds: typeof THRESHOLDS;
  rollups: ReliabilityResult[];
  errors: { rollupId: string; error: string }[];
}

/* ------------------------------------------------------------------------ */
/* Pure math (unit-tested)                                                  */
/* ------------------------------------------------------------------------ */

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Nearest-rank percentile: sorted[ceil(p/100 · n) − 1]. */
export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(s.length, rank) - 1];
}

export function stats(xs: number[]): Stats {
  return { n: xs.length, median: median(xs), p90: percentile(xs, 90), max: xs.length ? Math.max(...xs) : null };
}

/** Total length of the union of half-open intervals [a, b), clipped to [from, to]. */
export function unionLength(intervals: Array<[number, number]>, from: number, to: number): number {
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curA = Number.NaN;
  let curB = Number.NaN;
  for (const [a, b] of clipped) {
    if (Number.isNaN(curA) || a > curB) {
      if (!Number.isNaN(curA)) total += curB - curA;
      curA = a;
      curB = b;
    } else if (b > curB) curB = b;
  }
  if (!Number.isNaN(curA)) total += curB - curA;
  return total;
}

/** One batch submission, surviving or removed. */
export interface Submission {
  batchIndex: number;
  stateRoot: string;
  /** Submission block height. */
  submittedAt: number;
  /** Submission block time (Unix s); 0 for a block-count-window batch. */
  submittedTime: number;
  status: "finalized" | "pending" | "removed";
  finalizedAt?: number;
  /** Removed: height of the upheld fraud proof, and its block time when known. */
  removedAt?: number;
  removedTime?: number | null;
}

export const bySubmission = (a: Submission, b: Submission) => a.submittedAt - b.submittedAt || a.batchIndex - b.batchIndex;

export function cadenceOf(subs: Submission[], tip: ChainTip) {
  const s = [...subs].sort(bySubmission);
  const blocks: number[] = [];
  const secs: number[] = [];
  for (let i = 1; i < s.length; i++) {
    blocks.push(s[i].submittedAt - s[i - 1].submittedAt);
    if (s[i].submittedTime > 0 && s[i - 1].submittedTime > 0) secs.push(s[i].submittedTime - s[i - 1].submittedTime);
  }
  const last = s[s.length - 1];
  return {
    blocks: stats(blocks),
    secs: stats(secs),
    sinceLastBlocks: last ? tip.height - last.submittedAt : null,
    sinceLastSecs: last && last.submittedTime > 0 ? tip.timeSecs - last.submittedTime : null,
    lastBatchIndex: last ? last.batchIndex : null,
    onCadenceShare: secs.length ? secs.filter((x) => x <= THRESHOLDS.cadenceSecs).length / secs.length : null,
  };
}

/** Normalised anchor facts, from the anchor list (REST) or from state_anchored events (tx index). */
export interface AnchorFact {
  layerHeight: number;
  stateRoot: string;
  mainChainHeight: number;
  /** Unix s; 0 when unknown. */
  anchoredAt: number;
}

export interface AnchorMatch {
  anchored: Array<{ batchIndex: number; latencyBlocks: number; latencySecs: number | null; anchorHeight: number; anchorTime: number | null }>;
  never: number[];
  rootMismatch: number[];
}

const normHex = (h: string) => h.toLowerCase().replace(/^0x/, "");

/**
 * Match surviving batches to anchors by layer height = batch index and equal state root. An anchor recorded
 * before the batch was submitted (an earlier holder of a reused index) does not count.
 */
export function matchAnchors(batches: Pick<Submission, "batchIndex" | "stateRoot" | "submittedAt" | "submittedTime">[], anchors: AnchorFact[]): AnchorMatch {
  const byHeight = new Map<number, AnchorFact[]>();
  for (const a of anchors) {
    const l = byHeight.get(a.layerHeight) ?? [];
    l.push(a);
    byHeight.set(a.layerHeight, l);
  }
  const out: AnchorMatch = { anchored: [], never: [], rootMismatch: [] };
  for (const b of batches) {
    const cands = byHeight.get(b.batchIndex);
    if (!cands?.length) {
      out.never.push(b.batchIndex);
      continue;
    }
    const ok = cands
      .filter((a) => normHex(a.stateRoot) === normHex(b.stateRoot) && a.mainChainHeight >= b.submittedAt)
      .sort((x, y) => x.mainChainHeight - y.mainChainHeight)[0];
    if (!ok) {
      out.rootMismatch.push(b.batchIndex);
      out.never.push(b.batchIndex);
      continue;
    }
    out.anchored.push({
      batchIndex: b.batchIndex,
      latencyBlocks: ok.mainChainHeight - b.submittedAt,
      latencySecs: ok.anchoredAt > 0 && b.submittedTime > 0 ? ok.anchoredAt - b.submittedTime : null,
      anchorHeight: ok.mainChainHeight,
      anchorTime: ok.anchoredAt > 0 ? ok.anchoredAt : null,
    });
  }
  return out;
}

export type WindowState = "finalized" | "in-window" | "overdue" | "removed";

/** A surviving batch's finality state at the tip, by the chain's own window rule. */
export function windowStateOf(s: Submission, windowSecs: number, tip: ChainTip, graceSecs: number = THRESHOLDS.overdueGraceSecs): WindowState {
  if (s.status === "removed") return "removed";
  if (s.status === "finalized") return "finalized";
  const w = batchChallengeWindow({ submittedAt: s.submittedAt, submittedTime: s.submittedTime }, windowSecs, tip);
  if (!w.finalizable) return "in-window";
  if (w.mode === "time") return (w.secondsRemaining ?? 0) <= -graceSecs ? "overdue" : "in-window";
  // Block mode: no block times, so the grace is one block past the deadline.
  return (w.blocksRemaining ?? 0) < -1 ? "overdue" : "in-window";
}

export function finalityOf(subs: Submission[], windowSecs: number, tip: ChainTip) {
  let finalized = 0;
  let inWindow = 0;
  let removed = 0;
  const overdueIdx: number[] = [];
  const lag: number[] = [];
  for (const s of subs) {
    const st = windowStateOf(s, windowSecs, tip);
    if (st === "finalized") {
      finalized++;
      if (s.finalizedAt !== undefined && s.finalizedAt > 0) lag.push(s.finalizedAt - s.submittedAt);
    } else if (st === "removed") removed++;
    else if (st === "overdue") overdueIdx.push(s.batchIndex);
    else inWindow++;
  }
  const terminal = finalized + removed;
  const finalizable = finalized + overdueIdx.length;
  return {
    total: subs.length,
    finalized,
    inWindow,
    overdue: overdueIdx.length,
    overdueIdx,
    removed,
    finalizedShare: terminal ? finalized / terminal : null,
    timelyShare: finalizable ? 1 - overdueIdx.length / finalizable : null,
    lagBlocks: stats(lag),
  };
}

/**
 * Challenge-window coverage over the observed period [first submission, tip]. Time mode when every submission
 * carries a block time, block mode when none does; mixed → null.
 */
export function windowCoverageOf(subs: Submission[], windowSecs: number, tip: ChainTip) {
  if (!subs.length) return { mode: "unknown" as const, coverage: null, observedFrom: null, observedTo: null, openUnits: null, openNow: 0 };
  if (windowSecs <= 0) return { mode: "none" as const, coverage: null, observedFrom: null, observedTo: null, openUnits: null, openNow: 0 };
  const timed = subs.filter((s) => s.submittedTime > 0).length;
  const openNow = subs.filter((s) => s.status === "pending" && windowStateOf(s, windowSecs, tip, 0) === "in-window").length;
  if (timed === subs.length) {
    const from = Math.min(...subs.map((s) => s.submittedTime));
    const to = tip.timeSecs;
    const iv: Array<[number, number]> = [];
    for (const s of subs) {
      let end = s.submittedTime + windowSecs;
      if (s.status === "removed") {
        if (s.removedTime == null) return { mode: "time" as const, coverage: null, observedFrom: from, observedTo: to, openUnits: null, openNow };
        end = Math.min(end, s.removedTime);
      }
      iv.push([s.submittedTime, end]);
    }
    const open = unionLength(iv, from, to);
    return { mode: "time" as const, coverage: to > from ? open / (to - from) : null, observedFrom: from, observedTo: to, openUnits: open, openNow };
  }
  if (timed === 0) {
    const from = Math.min(...subs.map((s) => s.submittedAt));
    const to = tip.height;
    const iv: Array<[number, number]> = subs.map((s) => {
      const w = batchChallengeWindow({ submittedAt: s.submittedAt, submittedTime: 0 }, windowSecs, tip);
      let end = s.submittedAt + (w.windowBlocks ?? 0) + 1; // challenge accepted through height submittedAt + windowBlocks
      if (s.status === "removed" && s.removedAt !== undefined) end = Math.min(end, s.removedAt);
      return [s.submittedAt, end];
    });
    const open = unionLength(iv, from, to);
    return { mode: "blocks" as const, coverage: to > from ? open / (to - from) : null, observedFrom: from, observedTo: to, openUnits: open, openNow };
  }
  return { mode: "mixed" as const, coverage: null, observedFrom: null, observedTo: null, openUnits: null, openNow };
}

export function livenessOf(subs: Submission[], tip: ChainTip) {
  if (!subs.length) return { state: "no-batches" as LivenessState, last24h: 0, perDayLifetime: null, observedDays: null };
  const timed = subs.filter((s) => s.submittedTime > 0);
  const last = Math.max(...timed.map((s) => s.submittedTime), 0);
  if (!timed.length || !last) return { state: "unknown" as LivenessState, last24h: null, perDayLifetime: null, observedDays: null };
  const since = tip.timeSecs - last;
  const state: LivenessState = since <= THRESHOLDS.activeSecs ? "active" : since <= THRESHOLDS.quietSecs ? "quiet" : "dormant";
  const first = Math.min(...timed.map((s) => s.submittedTime));
  const days = (tip.timeSecs - first) / 86400;
  const last24h = timed.length === subs.length ? timed.filter((s) => s.submittedTime > tip.timeSecs - 86400).length : null;
  // A per-day rate over less than one observed day would be an extrapolation: not reported.
  return { state, last24h, perDayLifetime: days >= 1 ? subs.length / days : null, observedDays: days };
}

const pctTxt = (r: number) => `${(r * 100).toFixed(r === 1 || r === 0 ? 0 : 1)}%`;
const fmtDur = (s: number | null) => {
  if (s == null) return "—";
  const a = Math.abs(s);
  if (a < 120) return `${Math.round(s)} s`;
  if (a < 7200) return `${(s / 60).toFixed(a < 600 ? 1 : 0)} min`;
  if (a < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} d`;
};

/**
 * Points for a component: full weight on pass, weight × ratio on partial (floored to 0.01 so a partial can never
 * round up to full weight), 0 otherwise.
 */
export function earnedOf(weight: number, status: CheckStatus, ratio?: number): number {
  if (status === "partial") return Math.floor(weight * Math.min(1, Math.max(0, ratio ?? 0)) * 100 + 1e-9) / 100;
  return earnedFor(weight, status, ratio);
}

function comp(id: ComponentId, status: CheckStatus, basis: string, why: string, ratio?: number): ScoreComponent {
  const m = COMPONENTS.find((c) => c.id === id)!;
  return {
    id,
    label: m.label,
    weight: m.weight,
    earned: earnedOf(m.weight, status, ratio),
    status,
    ...(ratio !== undefined ? { ratio } : {}),
    basis,
    why,
  };
}

/** The scored components, from raw metrics only. */
export function scoreComponents(m: ReliabilityMetrics): ScoreComponent[] {
  const out: ScoreComponent[] = [];
  const L = m.liveness;
  const since = m.cadence.sinceLastSecs;
  if (L.state === "active") out.push(comp("liveness", "pass", "time since last batch", `Last batch ${fmtDur(since)} before the chain tip: within ${fmtDur(L.activeSecs)}.`));
  else if (L.state === "quiet") out.push(comp("liveness", "partial", "time since last batch", `Last batch ${fmtDur(since)} before the chain tip: quiet (over ${fmtDur(L.activeSecs)}, within ${fmtDur(L.quietSecs)}). Earns 10 of 25.`, 0.4));
  else if (L.state === "dormant") out.push(comp("liveness", "fail", "time since last batch", `Last batch ${fmtDur(since)} before the chain tip: dormant (over ${fmtDur(L.quietSecs)}).`));
  else if (L.state === "no-batches") out.push(comp("liveness", "fail", "batch count", "The rollup has never settled a batch."));
  else out.push(comp("liveness", "unknown", "time since last batch", "No submission carries a block time, so time since the last batch cannot be measured."));

  const C = m.cadence;
  if (C.onCadenceShare == null) out.push(comp("cadence", "unknown", "inter-batch intervals (s)", "Fewer than two time-stamped submissions: no interval to measure."));
  else
    out.push(
      comp(
        "cadence",
        statusForRatio(C.onCadenceShare),
        "inter-batch intervals (s)",
        `${pctTxt(C.onCadenceShare)} of ${C.secs.n} intervals are ≤ ${fmtDur(THRESHOLDS.cadenceSecs)} (median ${fmtDur(C.secs.median)}, p90 ${fmtDur(C.secs.p90)}, max ${fmtDur(C.secs.max)}).`,
        C.onCadenceShare
      )
    );

  const A = m.anchoring;
  if (A.neverAnchoredShare == null) out.push(comp("anchor-coverage", "unknown", "never-anchored share", A.surviving ? `Anchors could not be read${A.error ? `: ${A.error.slice(0, 120)}` : "."}` : "No surviving batches to anchor."));
  else {
    const r = 1 - A.neverAnchoredShare;
    const how = A.mode === "tx-index-fallback" ? " (count-based: tx-index state_anchored events ÷ batches; the anchor list is too large for the node)" : "";
    out.push(comp("anchor-coverage", statusForRatio(r), "never-anchored share", `${A.anchored} of ${A.surviving} batches anchored${how}; ${A.neverAnchored} never anchored.`, r));
  }
  if (A.promptShare == null) out.push(comp("anchor-latency", "unknown", "submission → anchor latency", A.surviving ? "No anchored batch whose latency could be measured." : "No surviving batches."));
  else
    out.push(
      comp(
        "anchor-latency",
        statusForRatio(A.promptShare),
        "submission → anchor latency",
        `${pctTxt(A.promptShare)} of ${A.latencyBlocks.n} measured anchors landed ≤ ${THRESHOLDS.anchorBlocks} blocks after submission (median ${A.latencyBlocks.median} blocks, max ${A.latencyBlocks.max})${A.mode === "tx-index-fallback" ? `; measured on the latest ${A.sample?.events ?? 0} state_anchored txs` : ""}.`,
        A.promptShare
      )
    );

  const F = m.finality;
  if (F.finalizedShare == null) out.push(comp("finality", "unknown", "finalized vs removed", `No batch has reached a terminal state yet (${F.inWindow} in window).`));
  else out.push(comp("finality", statusForRatio(F.finalizedShare), "finalized vs removed", `${F.finalized} finalized, ${F.removed} removed by upheld fraud proofs (${pctTxt(F.finalizedShare)} finalized of terminal); ${F.inWindow} still in window.`, F.finalizedShare));
  if (F.timelyShare == null) out.push(comp("timeliness", "unknown", "overdue batches", "No batch has reached the end of its window yet."));
  else
    out.push(
      comp(
        "timeliness",
        statusForRatio(F.timelyShare),
        "overdue batches",
        F.overdue ? `${F.overdue} batch(es) past their window by ≥ ${THRESHOLDS.overdueGraceSecs} s and not finalized: ${F.overdueIdx.slice(0, 8).map((i) => `#${i}`).join(", ")}.` : `No batch is past its window without finalizing (${F.finalized} finalized; median lag ${F.lagBlocks.median ?? "—"} blocks).`,
        F.timelyShare
      )
    );

  const W = m.window;
  out.push({
    ...comp("window-coverage", "unknown", "open-to-challenge share", W.coverage == null ? (W.mode === "none" ? "No challenge window (validity-proof settlement)." : "Coverage could not be measured.") : `Open to challenge ${pctTxt(W.coverage)} of the observed period; ${W.openNow} batch(es) open now; ${W.upheld} upheld challenge(s). Informational (weight 0).`),
    status: "info",
    earned: 0,
  });
  return out;
}

export function aggregateReliability(components: Pick<ScoreComponent, "weight" | "earned" | "status">[]) {
  const total = components.reduce((s, c) => s + c.weight, 0);
  const earned = components.reduce((s, c) => s + c.earned, 0);
  const unmeasured = components.filter((c) => c.status === "unknown").reduce((s, c) => s + c.weight, 0);
  // Floor, so 100 means every scored component passed in full.
  const score = total > 0 ? Math.floor((earned / total) * 100 + 1e-9) : 0;
  return { score, grade: gradeFor(score), unmeasured };
}

/* ------------------------------------------------------------------------ */
/* I/O                                                                      */
/* ------------------------------------------------------------------------ */

type Cached = { ok: boolean; status: number; statusText: string; body: unknown };
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 400);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One run shares every GET. The gateway answers 429 both for rate limiting and for gRPC RESOURCE_EXHAUSTED
 * (code 8, the 10 MiB limit); only the former is retried.
 */
function memoFetch(): FetchLike {
  const memo = new Map<string, Promise<Cached>>();
  const once = async (url: string, init?: Parameters<FetchLike>[1]): Promise<Cached> => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { method: init?.method ?? "GET", headers: init?.headers, body: init?.body, signal: AbortSignal.timeout(45_000) });
      const body = await r.json().catch(() => null);
      const resourceExhausted = (body as { code?: number } | null)?.code === 8;
      if (r.status === 429 && !resourceExhausted && attempt < 3) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      return { ok: r.ok, status: r.status, statusText: r.statusText, body };
    }
  };
  return (url, init) => {
    const key = (init?.method ?? "GET") === "GET" ? url : "";
    let p = key ? memo.get(key) : undefined;
    if (!p) {
      p = once(url, init);
      if (key) memo.set(key, p);
    }
    return p.then((c) => ({ ok: c.ok, status: c.status, statusText: c.statusText, json: async () => c.body }));
  };
}

async function getJson<T>(f: FetchLike, url: string): Promise<T> {
  const r = await f(url);
  const body = (await r.json()) as T & { message?: string };
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}: ${(body as { message?: string })?.message ?? r.statusText}`);
  return body;
}

const txSearchUrl = (query: string, limit: number, order: "ASC" | "DESC" = "DESC", page?: number) =>
  `${RELIABILITY_ENDPOINTS.rest}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(query)}${page ? `&page=${page}` : ""}&limit=${limit}&order_by=ORDER_BY_${order}`;

type RawTx = {
  txhash?: string;
  height?: string;
  code?: number;
  timestamp?: string;
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};

function blockTimeReader(f: FetchLike) {
  const memo = new Map<number, Promise<number | null>>();
  return (height: number) => {
    let p = memo.get(height);
    if (!p) {
      p = getJson<{ result?: { header?: { time?: string } } }>(f, `${RELIABILITY_ENDPOINTS.rpc}/header?height=${height}`)
        .then((j) => {
          const t = Date.parse(j.result?.header?.time ?? "");
          return Number.isFinite(t) ? Math.floor(t / 1000) : null;
        })
        .catch(() => null);
      memo.set(height, p);
    }
    return p;
  };
}

async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/* ------------------------------------------------------------------------ */
/* Measuring one rollup                                                     */
/* ------------------------------------------------------------------------ */

const toSubmission = (b: BatchView): Submission => ({
  batchIndex: b.batchIndex,
  stateRoot: normHex(b.stateRoot),
  submittedAt: b.submittedAt,
  submittedTime: b.submittedTime || 0,
  status: b.status === "finalized" ? "finalized" : b.status === "rejected" ? "removed" : "pending",
  ...(b.finalizedAt ? { finalizedAt: b.finalizedAt } : {}),
});

/** Resolve each upheld fraud proof to the submission it removed. */
async function removedSubmissions(f: FetchLike, rollupId: string, upheld: FraudUpheld[], blockTime: (h: number) => Promise<number | null>) {
  const urls: string[] = [];
  const unresolved: string[] = [];
  const used = new Set<string>();
  const byIndex = new Map<string, RawTx[]>();
  const subs: Submission[] = [];
  for (const u of [...upheld].sort((a, b) => a.height - b.height)) {
    let txs = byIndex.get(u.batchIndex);
    if (!txs) {
      const url = txSearchUrl(`batch_submitted.rollup_id='${rollupId}' AND batch_submitted.batch_index='${u.batchIndex}'`, 100, "ASC");
      urls.push(url);
      try {
        txs = (await getJson<{ tx_responses?: RawTx[] }>(f, url)).tx_responses ?? [];
      } catch {
        txs = [];
      }
      byIndex.set(u.batchIndex, txs);
    }
    const cand = txs
      .filter((t) => (t.code ?? 0) === 0 && Number(t.height) <= u.height && !used.has(t.txhash ?? ""))
      .sort((a, b) => Number(b.height) - Number(a.height))[0];
    if (!cand) {
      unresolved.push(`#${u.batchIndex} (upheld at ${u.height})`);
      continue;
    }
    used.add(cand.txhash ?? "");
    const ts = Date.parse(cand.timestamp ?? "");
    const removedTime = await blockTime(u.height);
    const anchoredEv = eventAttrs(cand.events, "state_anchored");
    subs.push({
      batchIndex: Number(u.batchIndex),
      stateRoot: normHex(anchoredEv?.state_root ?? ""),
      submittedAt: Number(cand.height),
      submittedTime: Number.isFinite(ts) ? Math.floor(ts / 1000) : 0,
      status: "removed",
      removedAt: u.height,
      removedTime,
    });
  }
  return { subs, urls, unresolved };
}

async function measureAnchors(
  f: FetchLike,
  client: ReturnType<typeof createRdkClient>,
  layerId: string,
  surviving: Submission[]
): Promise<{ metric: AnchorMetric; perBatch: Map<number, { anchor: TimelineRow["anchor"]; height: number | null; time: number | null }> }> {
  const listUrl = `${RELIABILITY_ENDPOINTS.rest}/qorechain/multilayer/v1/anchors/${encodeURIComponent(layerId)}`;
  const perBatch = new Map<number, { anchor: TimelineRow["anchor"]; height: number | null; time: number | null }>();
  const empty = { latencyBlocks: stats([]), latencySecs: stats([]), promptShare: null, neverAnchoredIdx: [], rootMismatchIdx: [] };
  if (!surviving.length) {
    return { metric: { mode: "anchor-list", surviving: 0, anchored: null, neverAnchored: null, neverAnchoredShare: null, ...empty, sources: [{ kind: "rest", label: "x/multilayer anchors", url: listUrl }] }, perBatch };
  }
  let anchors: AnchorView[] | null = null;
  let listError = "";
  try {
    anchors = await client.rest.getAnchors(layerId);
  } catch (e) {
    listError = errMsg(e);
    // The SDK's error drops the body; the memoised fetch still has it (no second request).
    try {
      const body = (await (await f(listUrl)).json()) as { code?: number; message?: string } | null;
      if (body?.message) listError = `${listError.trim()} — gRPC code ${body.code ?? "?"}: ${body.message}`;
    } catch {
      /* keep the SDK's message */
    }
  }

  const latencyOf = (m: AnchorMatch) => {
    const lb = m.anchored.map((a) => a.latencyBlocks);
    const ls = m.anchored.map((a) => a.latencySecs).filter((x): x is number => x !== null);
    return { latencyBlocks: stats(lb), latencySecs: stats(ls), promptShare: lb.length ? lb.filter((x) => x <= THRESHOLDS.anchorBlocks).length / lb.length : null };
  };

  if (anchors) {
    const facts: AnchorFact[] = anchors.map((a) => ({ layerHeight: a.layerHeight, stateRoot: a.stateRoot, mainChainHeight: a.mainChainHeight, anchoredAt: a.anchoredAt }));
    const m = matchAnchors(surviving, facts);
    for (const a of m.anchored) perBatch.set(a.batchIndex, { anchor: "anchored", height: a.anchorHeight, time: a.anchorTime });
    for (const i of m.never) perBatch.set(i, { anchor: "missing", height: null, time: null });
    return {
      metric: {
        mode: "anchor-list",
        surviving: surviving.length,
        anchored: m.anchored.length,
        neverAnchored: m.never.length,
        neverAnchoredShare: m.never.length / surviving.length,
        neverAnchoredIdx: m.never.slice(0, 200),
        rootMismatchIdx: m.rootMismatch.slice(0, 200),
        ...latencyOf(m),
        sources: [
          {
            kind: "rest",
            label: "x/multilayer anchors (layer_height, state_root, main_chain_height, anchored_at)",
            url: listUrl,
            fields: ["anchored", "never anchored", "latency (blocks, s)"],
            value: { anchors: anchors.length, matched: m.anchored.length, never: m.never.length, rootMismatch: m.rootMismatch.length },
          },
        ],
      },
      perBatch,
    };
  }

  // Fallback: the node cannot serve the anchor list (pqc-hygiene.ts does the same).
  const countUrl = txSearchUrl(`state_anchored.layer_id='${layerId}'`, 1);
  const pageUrl = txSearchUrl(`state_anchored.layer_id='${layerId}'`, 100);
  const sources: Source[] = [{ kind: "rest", label: "x/multilayer anchors (failed)", url: listUrl, value: { error: listError } }];
  let total: number | null = null;
  try {
    total = Number((await getJson<{ total?: string }>(f, countUrl)).total ?? 0);
    sources.push({ kind: "tx-index", label: "state_anchored event count (fallback)", url: countUrl, fields: ["anchored (count-based)"], value: { stateAnchoredEvents: total, surviving: surviving.length } });
  } catch (e) {
    sources.push({ kind: "tx-index", label: "state_anchored event count (failed)", url: countUrl, value: { error: errMsg(e) } });
  }
  let lat = { latencyBlocks: stats([]), latencySecs: stats([]), promptShare: null as number | null };
  let sample: AnchorMetric["sample"];
  let neverIdx: number[] = [];
  let mismatch: number[] = [];
  try {
    const page = (await getJson<{ tx_responses?: RawTx[] }>(f, pageUrl)).tx_responses ?? [];
    const facts: AnchorFact[] = [];
    for (const t of page) {
      if ((t.code ?? 0) !== 0) continue;
      for (const ev of t.events ?? []) {
        if (ev.type !== "state_anchored") continue;
        const a = eventAttrs([ev], "state_anchored")!;
        if (a.layer_id !== layerId) continue;
        const ts = Date.parse(t.timestamp ?? "");
        facts.push({ layerHeight: Number(a.layer_height), stateRoot: a.state_root ?? "", mainChainHeight: Number(a.main_chain_height ?? t.height), anchoredAt: Number.isFinite(ts) ? Math.floor(ts / 1000) : 0 });
      }
    }
    if (facts.length) {
      const fromH = Math.min(...facts.map((x) => x.mainChainHeight));
      const toH = Math.max(...facts.map((x) => x.mainChainHeight));
      // Batches submitted at/after the oldest sampled anchor: an anchor for them, if any, is in the page.
      const inWindow = surviving.filter((b) => b.submittedAt >= fromH);
      const m = matchAnchors(inWindow, facts);
      lat = latencyOf(m);
      neverIdx = m.never;
      mismatch = m.rootMismatch;
      for (const a of m.anchored) perBatch.set(a.batchIndex, { anchor: "anchored", height: a.anchorHeight, time: a.anchorTime });
      for (const i of m.never) perBatch.set(i, { anchor: "missing", height: null, time: null });
      sample = { events: facts.length, fromHeight: fromH, toHeight: toH, batchesInWindow: inWindow.length, neverAnchoredInWindow: m.never.length };
    }
    sources.push({
      kind: "tx-index",
      label: `latest ${facts.length} state_anchored txs (latency sample, window-exact gaps)`,
      url: pageUrl,
      fields: ["latency (blocks, s)", "never anchored in sample window"],
      value: sample ?? { events: 0 },
    });
  } catch (e) {
    sources.push({ kind: "tx-index", label: "latest state_anchored txs (failed)", url: pageUrl, value: { error: errMsg(e) } });
  }
  for (const b of surviving) if (!perBatch.has(b.batchIndex)) perBatch.set(b.batchIndex, { anchor: "unknown", height: null, time: null });
  const anchored = total === null ? null : Math.min(total, surviving.length);
  const never = anchored === null ? null : surviving.length - anchored;
  return {
    metric: {
      mode: "tx-index-fallback",
      surviving: surviving.length,
      anchored,
      neverAnchored: never,
      neverAnchoredShare: never === null ? null : never / surviving.length,
      neverAnchoredIdx: neverIdx,
      rootMismatchIdx: mismatch,
      ...lat,
      ...(sample ? { sample } : {}),
      error: listError,
      sources,
    },
    perBatch,
  };
}

async function computeRollup(rollupId: string): Promise<ReliabilityResult> {
  const started = Date.now();
  const f = memoFetch();
  const client = createRdkClient({ network: "testnet", fetch: f });
  const R = RELIABILITY_ENDPOINTS.rest;
  const rid = encodeURIComponent(rollupId);
  const rollupUrl = `${R}/qorechain/rdk/v1/rollup/${rid}`;
  const batchesUrl = `${R}/qorechain/rdk/v1/batches/${rid}?limit=100`;
  const tipUrl = `${RELIABILITY_ENDPOINTS.rpc}/status`;
  const upheldUrl = txSearchUrl(`rdk_fraud_upheld.rollup_id='${rollupId}'`, 100, "ASC", 1);

  // Tip first: everything the batch list reports as pending was still pending at this tip.
  const tip = await client.getChainTip();
  const rollup: RollupView = await client.rest.getRollup(rollupId);
  const layerId = rollup.layerId || rollupId;
  // Optimistic batches emit batch_submitted; zk batches finalize in the submitting tx and emit batch_finalized.
  const submitEvent = rollup.settlementMode === "zk" ? "batch_finalized" : "batch_submitted";
  const submittedCountUrl = txSearchUrl(`${submitEvent}.rollup_id='${rollupId}'`, 1);
  const [batches, upheld, submittedCount] = await Promise.all([
    client.rest.listBatches(rollupId),
    fraudUpheldEvents(client.rest, rollupId),
    getJson<{ total?: string }>(f, submittedCountUrl).then(
      (j) => Number(j.total ?? 0),
      () => null
    ),
  ]);
  const blockTime = blockTimeReader(f);
  const windowSecs = rollup.challengeWindowSec ?? null;

  const surviving = batches.map(toSubmission).filter((s) => s.status !== "removed");
  const rejectedListed = batches.length - surviving.length;
  const removed = await removedSubmissions(f, rollupId, upheld, blockTime);
  const subs = [...surviving, ...removed.subs].sort(bySubmission);

  const tipSource: Source = { kind: "rpc", label: "chain tip (height, block time)", url: tipUrl, value: tip };
  const batchesSource: Source = {
    kind: "rest",
    label: "x/rdk batches, every page via start_index = next_index (submitted_at, submitted_time, status, finalized_at)",
    url: batchesUrl,
    value: { surviving: surviving.length, rejectedStillListed: rejectedListed },
  };
  const removedSource: Source = {
    kind: "tx-index",
    label: `removed batches: ${upheld.length} rdk_fraud_upheld → their batch_submitted txs`,
    urls: [upheldUrl, ...removed.urls.slice(0, 20)],
    value: { upheld: upheld.length, resolved: removed.subs.length, unresolved: removed.unresolved },
  };

  // Cadence
  const cad = cadenceOf(subs, tip);
  const cadence: CadenceMetric = {
    submissions: subs.length,
    removedIncluded: removed.subs.length,
    ...cad,
    sources: [batchesSource, removedSource, { ...tipSource, fields: ["time since last batch"] }],
  };

  // Anchors
  const { metric: anchoring, perBatch } = await measureAnchors(f, client, layerId, surviving);

  // Finality
  const fin = windowSecs === null ? null : finalityOf([...surviving, ...removed.subs], windowSecs, tip);
  const finalizedSorted = surviving.filter((s) => s.status === "finalized" && s.finalizedAt).sort((a, b) => b.submittedAt - a.submittedAt);
  const lagSample = finalizedSorted.slice(0, THRESHOLDS.finalLagSample).filter((s) => s.submittedTime > 0);
  const lagSecsArr: number[] = [];
  const sampledIdx: number[] = [];
  await pool(lagSample, 4, async (s) => {
    const t = await blockTime(s.finalizedAt!);
    if (t !== null) {
      lagSecsArr.push(t - s.submittedTime);
      sampledIdx.push(s.batchIndex);
    }
  });
  const rollupSource: Source = { kind: "rest", label: "x/rdk rollup (challenge_window_sec, status)", url: rollupUrl, fields: ["window length"], value: { challengeWindowSec: windowSecs, status: rollup.status, settlementMode: rollup.settlementMode } };
  const finality: FinalityMetric = {
    total: fin?.total ?? subs.length,
    finalized: fin?.finalized ?? surviving.filter((s) => s.status === "finalized").length,
    inWindow: fin?.inWindow ?? 0,
    overdue: fin?.overdue ?? 0,
    overdueIdx: fin?.overdueIdx ?? [],
    removed: upheld.length,
    removedAnchored: removed.subs.filter((s) => s.stateRoot !== "").length,
    finalizedShare: fin?.finalizedShare ?? null,
    timelyShare: fin?.timelyShare ?? null,
    lagBlocks: fin?.lagBlocks ?? stats([]),
    lagSecs: { ...stats(lagSecsArr), sampledIdx: sampledIdx.sort((a, b) => b - a) },
    txIndexSubmissions: submittedCount,
    sources: [
      batchesSource,
      rollupSource,
      { ...tipSource, fields: ["in window / overdue at tip"] },
      removedSource,
      {
        kind: "rpc",
        label: `block time at finalized_at, latest ${sampledIdx.length} finalized batches (lag in seconds)`,
        urls: lagSample.slice(0, 3).map((s) => `${RELIABILITY_ENDPOINTS.rpc}/header?height=${s.finalizedAt}`),
        fields: ["finalization lag (s)"],
      },
      { kind: "tx-index", label: `${submitEvent} total (cross-check: surviving + removed)`, url: submittedCountUrl, value: { txIndex: submittedCount, survivingPlusRemoved: surviving.length + removed.subs.length } },
    ],
  };
  // Every upheld fraud proof removed one batch, whether or not its submission tx was found.
  if (fin && upheld.length !== fin.removed) {
    const terminal = fin.finalized + upheld.length;
    finality.finalizedShare = terminal ? fin.finalized / terminal : null;
  }
  // If the window is unknown, finality states for pending batches cannot be decided.
  if (fin === null) {
    finality.finalizedShare = null;
    finality.timelyShare = null;
  }

  // Window coverage
  const cov = windowSecs === null ? null : windowCoverageOf(subs, windowSecs, tip);
  const window: WindowMetric = {
    windowSecs,
    mode: cov?.mode ?? "unknown",
    coverage: removed.unresolved.length ? null : cov?.coverage ?? null,
    observedFrom: cov?.observedFrom ?? null,
    observedTo: cov?.observedTo ?? null,
    openUnits: removed.unresolved.length ? null : cov?.openUnits ?? null,
    openNow: cov?.openNow ?? 0,
    upheld: upheld.length,
    upheldEvents: upheld.slice(-20),
    sources: [rollupSource, batchesSource, removedSource, { ...tipSource, fields: ["end of observed period"] }],
  };

  // Liveness
  const live = livenessOf(subs, tip);
  const liveness: LivenessMetric = {
    state: live.state,
    activeSecs: THRESHOLDS.activeSecs,
    quietSecs: THRESHOLDS.quietSecs,
    last24h: live.last24h,
    perDayLifetime: live.perDayLifetime,
    observedDays: live.observedDays,
    sources: [batchesSource, removedSource, { ...tipSource, fields: ["time since last batch", "last 24 h window"] }],
  };

  const metrics: ReliabilityMetrics = { cadence, anchoring, finality, window, liveness };
  const components = scoreComponents(metrics);
  const agg = aggregateReliability(components);

  // Timeline: latest submissions, for the chart.
  const timeline: TimelineRow[] = subs.slice(-THRESHOLDS.timelineRows).map((s) => {
    const st = windowSecs === null ? (s.status === "finalized" ? "finalized" : s.status === "removed" ? "removed" : "in-window") : windowStateOf(s, windowSecs, tip);
    const a = s.status === "removed" ? undefined : perBatch.get(s.batchIndex);
    return {
      batchIndex: s.batchIndex,
      status: st,
      submittedAt: s.submittedAt,
      submittedTime: s.submittedTime,
      anchorHeight: a?.height ?? null,
      anchorTime: a?.time ?? null,
      anchor: s.status === "removed" ? "n/a" : a?.anchor ?? "unknown",
      finalizedAt: s.status === "finalized" ? s.finalizedAt ?? null : null,
      removedAt: s.removedAt ?? null,
      windowCloseTime: windowSecs && s.submittedTime > 0 ? s.submittedTime + windowSecs : null,
    };
  });

  return {
    rollupId,
    status: rollup.status,
    settlementMode: rollup.settlementMode,
    executionVm: rollup.executionVm || rollup.vmType,
    ...agg,
    components,
    metrics,
    timeline,
    tip,
    measuredAt: new Date().toISOString(),
    ms: Date.now() - started,
  };
}

/* ------------------------------------------------------------------------ */
/* Cache: memory (survives HMR via globalThis) + .qorva/reliability.json    */
/* ------------------------------------------------------------------------ */

type Store = {
  entries: Map<string, ReliabilityResult>;
  inflight: Map<string, Promise<ReliabilityResult>>;
  loaded: Promise<void> | null;
  writeTimer: ReturnType<typeof setTimeout> | null;
};
const g = globalThis as typeof globalThis & { __qorvaReliability?: Store };
const store: Store = (g.__qorvaReliability ??= { entries: new Map(), inflight: new Map(), loaded: null, writeTimer: null });

function ensureLoaded() {
  store.loaded ??= fs
    .readFile(CACHE_FILE, "utf8")
    .then((txt) => {
      const j = JSON.parse(txt) as { version?: number; entries?: Record<string, ReliabilityResult> };
      if (j.version !== CACHE_VERSION || !j.entries) return;
      for (const [k, v] of Object.entries(j.entries)) if (!store.entries.has(k)) store.entries.set(k, v);
    })
    .catch(() => undefined);
  return store.loaded;
}

function schedulePersist() {
  if (store.writeTimer) return;
  store.writeTimer = setTimeout(async () => {
    store.writeTimer = null;
    try {
      await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
      const entries = Object.fromEntries([...store.entries].map(([k, v]) => [k, { ...v, stale: undefined }]));
      const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ version: CACHE_VERSION, savedAt: new Date().toISOString(), entries }));
      await fs.rename(tmp, CACHE_FILE);
    } catch {
      /* cache is best-effort */
    }
  }, 500);
  store.writeTimer.unref?.();
}

const isFresh = (r: ReliabilityResult) => Date.now() - Date.parse(r.measuredAt) < TTL_MS;

function refresh(rollupId: string): Promise<ReliabilityResult> {
  const running = store.inflight.get(rollupId);
  if (running) return running;
  const p = computeRollup(rollupId)
    .then((r) => {
      store.entries.set(rollupId, r);
      schedulePersist();
      return r;
    })
    .finally(() => store.inflight.delete(rollupId));
  store.inflight.set(rollupId, p);
  return p;
}

/** Score one rollup: cached for 10 minutes unless `fresh`; concurrent calls share one computation. */
export async function scoreRollupReliability(rollupId: string, opts: { fresh?: boolean } = {}): Promise<ReliabilityResult> {
  await ensureLoaded();
  const cached = store.entries.get(rollupId);
  if (!opts.fresh && cached && isFresh(cached)) return cached;
  return refresh(rollupId);
}

/**
 * Score every rollup on the testnet (concurrency 3). Without `fresh`, stale cache entries are served marked
 * `stale` while they refresh in the background; only never-scored rollups block the response.
 */
export async function scoreAllReliability(opts: { fresh?: boolean } = {}): Promise<ReliabilityBoard> {
  const started = Date.now();
  await ensureLoaded();
  const client = createRdkClient({ network: "testnet" });
  const ids = (await client.rest.listRollups()).map((r) => r.rollupId);
  const errors: ReliabilityBoard["errors"] = [];
  const background: string[] = [];

  const results = await pool(ids, CONCURRENCY, async (id) => {
    const cached = store.entries.get(id);
    if (!opts.fresh && cached) {
      if (isFresh(cached)) return cached;
      background.push(id);
      return { ...cached, stale: true };
    }
    try {
      return await refresh(id);
    } catch (e) {
      errors.push({ rollupId: id, error: errMsg(e) });
      return null;
    }
  });

  if (background.length) void pool(background, CONCURRENCY, (id) => refresh(id).catch(() => null));

  const rollups = results
    .filter((r): r is ReliabilityResult => r !== null)
    .sort((a, b) => b.score - a.score || a.rollupId.localeCompare(b.rollupId));
  return { measuredAt: new Date().toISOString(), ms: Date.now() - started, weights: COMPONENTS, thresholds: THRESHOLDS, rollups, errors };
}
