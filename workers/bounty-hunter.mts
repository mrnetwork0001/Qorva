/**
 * Qorva bounty hunter: an opt-in watchtower that challenges fraudulent qledger-v1
 * batches on QoreChain testnet with its OWN key and earns half of the slashed bond.
 *
 *   npx tsx workers/bounty-hunter.mts [--once] [--dry-run] [--rollup <id>]... [--env-local]
 *
 * Every cycle it reads every qledger-v1 rollup, and for each rollup with a batch still
 * inside its challenge window it replays the rollup's real L1 inbox (incrementally: a
 * verified prefix ledger and the inbox are cached between cycles) and compares each
 * settled state and withdrawals root with the honest one. A batch that does not
 * reproduce becomes a candidate, and is challenged only after ALL of:
 *
 *  1. screening: not finalized / rejected / already under challenge, window still open
 *     with at least HUNTER_MIN_SECONDS_LEFT to spare, not already handled (state file),
 *     under the hourly cap, not a rollup this hunter's own account created;
 *  2. a fast fraud proof from the cached parent, decided with `checkQledgerFraud`;
 *  3. the authoritative check: `rebuildBatchContext` rebuilds the batch from chain
 *     (every earlier batch re-executed and checked against its stored root, the inbox
 *     range checked against the batch's dataHash) and `isFraud` decides the proof
 *     exactly as the chain will; the batch is re-read and the window re-checked after;
 *  4. live mode only: HUNTER_LIVE=1 and QORVA_HUNTER_MNEMONIC set (and no --dry-run),
 *     the hunter's balance is at least HUNTER_MIN_BALANCE_QOR, and the attempt is written
 *     to the state file BEFORE broadcasting, so a restart never sends it twice.
 *
 * Every decision is one JSON line on stdout and in <data dir>/decisions.jsonl.
 * The state file (<data dir>/state.json) holds no secrets.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  EMPTY_INBOX_ACC,
  QLEDGER_SLASH_BURN_PERCENT,
  QledgerLedger,
  batchChallengeWindow,
  buildQledgerFraudProof,
  bytesToHex,
  createRdkClient,
  decodeRdkTxError,
  defaultFetch,
  executeQledger,
  inboxRangeHash,
  pqcKeypairFromEnv,
  qledgerAccumulate,
  signerFromEnv,
  uqorToQor,
  type BatchView,
  type ChainTip,
  type ChallengeWindowStatus,
  type FetchLike,
  type QledgerEntry,
  type RdkTxClient,
  type RollupView,
} from "@qorechain/rdk";
import { loadEnvLocal } from "../scripts/_env";
import { REPLAY_CHAIN_ID, fetchWholeInbox, norm, type RestLike } from "../src/lib/replay-engine";
import { BatchGoneError, claimOf, eventAttrs, fraudUpheldEvents, isFraud, rebuildBatchContext } from "../src/lib/watchtower";

/* ------------------------------------------------------------------------ */
/* Config                                                                   */
/* ------------------------------------------------------------------------ */

export interface HunterConfig {
  /** True only with HUNTER_LIVE=1, QORVA_HUNTER_MNEMONIC set, and no --dry-run. */
  live: boolean;
  dataDir: string;
  pollSec: number;
  /** Most challenge broadcasts in any rolling hour. */
  maxPerHour: number;
  /** Refuse to send below this balance (uqor). */
  minBalanceUqor: bigint;
  /** Do not start a challenge with less than this left in the window (s, or blocks). */
  minSecondsLeft: number;
  /** Only these rollups (HUNTER_ROLLUPS / --rollup); null = every qledger-v1 rollup. */
  only: string[] | null;
  exclude: string[];
  gasPrice: string;
  concurrency: number;
}

const list = (v: string | undefined) =>
  (v ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

function qorToUqorInt(q: string): bigint {
  const m = q.trim().match(/^(\d+)(?:\.(\d{1,6}))?$/);
  if (!m) throw new Error(`Not a QOR amount: ${q}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}

export function configFromEnv(
  env: Record<string, string | undefined>,
  flags: { dryRun?: boolean; rollups?: string[] } = {}
): { cfg: HunterConfig; problems: string[] } {
  const problems: string[] = [];
  const wantsLive = env.HUNTER_LIVE === "1";
  const hasKey = !!env.QORVA_HUNTER_MNEMONIC?.trim();
  if (wantsLive && !hasKey && !flags.dryRun) problems.push("HUNTER_LIVE=1 but QORVA_HUNTER_MNEMONIC is not set.");
  const int = (name: string, def: number, min: number) => {
    const raw = env[name];
    if (raw === undefined || raw === "") return def;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min) {
      problems.push(`${name}=${raw} is not a number >= ${min}.`);
      return def;
    }
    return Math.floor(n);
  };
  let minBalanceUqor = 2_000_000n;
  try {
    if (env.HUNTER_MIN_BALANCE_QOR) minBalanceUqor = qorToUqorInt(env.HUNTER_MIN_BALANCE_QOR);
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }
  const only = [...list(env.HUNTER_ROLLUPS), ...(flags.rollups ?? [])];
  return {
    cfg: {
      live: wantsLive && hasKey && !flags.dryRun,
      dataDir: path.resolve(env.HUNTER_DATA_DIR || path.join(process.cwd(), ".qorva", "hunter")),
      pollSec: int("HUNTER_POLL_SEC", 60, 10),
      maxPerHour: int("HUNTER_MAX_PER_HOUR", 3, 0),
      minBalanceUqor,
      minSecondsLeft: int("HUNTER_MIN_SECONDS_LEFT", 30, 0),
      only: only.length ? only : null,
      exclude: list(env.HUNTER_EXCLUDE),
      gasPrice: env.QORE_GAS_PRICE || "0.15uqor",
      concurrency: int("HUNTER_CONCURRENCY", 2, 1),
    },
    problems,
  };
}

/* ------------------------------------------------------------------------ */
/* State (persisted, no secrets)                                            */
/* ------------------------------------------------------------------------ */

export type SendStatus = "sending" | "sent" | "failed" | "unknown";

export interface SendRecord {
  key: string;
  rollupId: string;
  batchIndex: number;
  claimedRoot: string;
  honestRoot: string;
  status: SendStatus;
  /** When the attempt was written (before broadcast). */
  at: string;
  updatedAt?: string;
  tx?: string;
  height?: number;
  error?: string;
  slashedUqor?: string;
  rewardUqor?: string;
}

export interface CycleSummary {
  at: string;
  mode: "dry-run" | "live";
  ms: number;
  rollups: number;
  watched: number;
  /** Watched rollups with no batch inside its challenge window (nothing to replay). */
  idleRollups: number;
  withOpenBatches: number;
  openBatches: number;
  replayedBatches: number;
  candidates: number;
  plans: number;
  sent: number;
  skips: Record<string, number>;
  errors: number;
}

export interface HunterState {
  version: 1;
  address: string | null;
  mode: "dry-run" | "live";
  /** Every broadcast attempt ever made (never pruned: it is the double-send guard). */
  sends: SendRecord[];
  /** Dry-run plans by key (what live mode would have sent). */
  plans: Record<string, { first: string; last: string; count: number; rollupId: string; batchIndex: number }>;
  lastCycle: CycleSummary | null;
}

export function newState(mode: HunterState["mode"] = "dry-run"): HunterState {
  return { version: 1, address: null, mode, sends: [], plans: {}, lastCycle: null };
}

export function batchKey(rollupId: string, batchIndex: number, stateRoot: string) {
  return `${rollupId}#${batchIndex}#${norm(stateRoot)}`;
}

export class StateFile {
  readonly file: string;
  constructor(readonly dir: string) {
    this.file = path.join(dir, "state.json");
  }
  load(mode: HunterState["mode"]): HunterState {
    if (!existsSync(this.file)) return newState(mode);
    const raw = JSON.parse(readFileSync(this.file, "utf8")) as HunterState;
    if (raw.version !== 1 || !Array.isArray(raw.sends)) throw new Error(`${this.file} is not a bounty-hunter state file.`);
    return { ...newState(mode), ...raw, mode };
  }
  save(s: HunterState) {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2));
    renameSync(tmp, this.file);
  }
}

/** One hunter per data dir: a second instance could double-send. Returns a release function. */
export function acquireLock(dir: string): () => void {
  mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, "hunter.lock");
  const take = () => writeFileSync(lock, String(process.pid), { flag: "wx" });
  try {
    take();
  } catch {
    const pid = Number(readFileSync(lock, "utf8").trim());
    let alive = false;
    try {
      if (pid > 0) {
        process.kill(pid, 0);
        alive = true;
      }
    } catch {
      alive = false;
    }
    if (alive && pid !== process.pid) throw new Error(`Another bounty hunter (pid ${pid}) holds ${lock}.`);
    unlinkSync(lock);
    take();
  }
  return () => {
    try {
      if (readFileSync(lock, "utf8").trim() === String(process.pid)) unlinkSync(lock);
    } catch {
      /* already gone */
    }
  };
}

/* ------------------------------------------------------------------------ */
/* Decision log                                                             */
/* ------------------------------------------------------------------------ */

export type LogFn = (event: string, fields?: Record<string, unknown>) => void;

const jsonSafe = (_k: string, v: unknown) =>
  typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? `<${v.length} bytes>` : v;

export function makeLogger(dataDir: string | null, echo = true): LogFn {
  const file = dataDir ? path.join(dataDir, "decisions.jsonl") : null;
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  return (event, fields = {}) => {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields }, jsonSafe);
    if (echo) process.stdout.write(`${line}\n`);
    if (file) {
      try {
        appendFileSync(file, `${line}\n`);
      } catch {
        /* stdout still has it */
      }
    }
  };
}

/* ------------------------------------------------------------------------ */
/* Decisions                                                                */
/* ------------------------------------------------------------------------ */

export type SkipReason =
  | "finalized"
  | "rejected"
  | "challenged"
  | "window-closed"
  | "window-closing"
  | "already-handled"
  | "rate-limited"
  | "own-rollup"
  | "honest"
  | "removed"
  | "batch-changed"
  | "cannot-rebuild"
  | "low-balance"
  | "no-key";

export interface ChallengePlan {
  key: string;
  rollupId: string;
  batchIndex: number;
  claimedStateRoot: string;
  honestStateRoot: string;
  claimedWithdrawalsRoot: string;
  honestWithdrawalsRoot: string;
  /** The encoded fraud proof for challengeBatch (never logged, only its hash). */
  proof: Uint8Array;
  proofBytes: number;
  proofSha256: string;
  parentBatches: number;
  entries: number;
  window: { mode: ChallengeWindowStatus["mode"]; remaining: number | null };
  expectedSlashUqor: string;
  expectedRewardUqor: string;
  checkedBy: "rebuildBatchContext+isFraud";
  rebuildMs: number;
}

export type Decision =
  | { action: "skip"; reason: SkipReason; rollupId: string; batchIndex: number; detail?: string }
  | { action: "plan"; plan: ChallengePlan };

export function planForLog(p: ChallengePlan) {
  const { proof: _proof, ...rest } = p;
  return rest;
}

/** Seconds (time mode) or blocks (block mode, ~1 s on testnet) left to challenge. */
export function remainingOf(w: ChallengeWindowStatus): number | null {
  return w.mode === "time" ? (w.secondsRemaining ?? null) : (w.blocksRemaining ?? null);
}

const statusOf = (b: Pick<BatchView, "status">) => String(b.status ?? "").toLowerCase();
export const isTerminal = (b: Pick<BatchView, "status">) => /final|reject/.test(statusOf(b));

/** Broadcast attempts in the rolling hour before `nowMs` (every attempt counts, sent or not). */
export function sendsInLastHour(state: HunterState, nowMs: number) {
  return state.sends.filter((s) => nowMs - new Date(s.at).getTime() < 3_600_000).length;
}

export function rateLimited(state: HunterState, cfg: Pick<HunterConfig, "maxPerHour">, nowMs: number) {
  return sendsInLastHour(state, nowMs) >= cfg.maxPerHour;
}

/** Cheap checks that need no replay. `null` = go on. */
export function screen(
  batch: Pick<BatchView, "status" | "batchIndex" | "stateRoot" | "rollupId">,
  window: ChallengeWindowStatus,
  state: HunterState,
  cfg: Pick<HunterConfig, "maxPerHour" | "minSecondsLeft">,
  nowMs: number,
  rollupId = batch.rollupId
): { reason: SkipReason; detail?: string } | null {
  const st = statusOf(batch);
  if (st.includes("final")) return { reason: "finalized", detail: "challenge window closed and batch finalized" };
  if (st.includes("reject")) return { reason: "rejected" };
  if (st.includes("challeng")) return { reason: "challenged", detail: "a challenge is already pending on this batch" };
  if (!window.open) return { reason: "window-closed" };
  const left = remainingOf(window);
  if (left !== null && left < cfg.minSecondsLeft)
    return { reason: "window-closing", detail: `${left} ${window.mode === "time" ? "s" : "blocks"} left` };
  const key = batchKey(rollupId, batch.batchIndex, batch.stateRoot);
  const prior = state.sends.find((s) => s.key === key);
  if (prior) return { reason: "already-handled", detail: `attempt ${prior.status}${prior.tx ? ` in ${prior.tx}` : ""} at ${prior.at}` };
  if (rateLimited(state, cfg, nowMs))
    return { reason: "rate-limited", detail: `${sendsInLastHour(state, nowMs)} attempts in the last hour (cap ${cfg.maxPerHour})` };
  return null;
}

export interface ChainDeps {
  rest: RestLike;
  tip: () => Promise<ChainTip>;
  /** The global default window (s), used when a rollup does not expose its own. */
  defaultWindowSec: number;
  /** Expected slash (uqor): the chain's minimum submitter bond. */
  minSubmitterBondUqor: string;
}

export function windowOf(
  batch: Pick<BatchView, "submittedAt" | "submittedTime">,
  rollup: Pick<RollupView, "challengeWindowSec">,
  deps: Pick<ChainDeps, "defaultWindowSec">,
  tip: ChainTip
) {
  return batchChallengeWindow(batch, rollup.challengeWindowSec ?? deps.defaultWindowSec, tip);
}

/**
 * The full decision for one batch: screen it, then rebuild it from chain with
 * `rebuildBatchContext` and decide the fraud proof with `isFraud`, exactly as the chain
 * will. Returns a plan only when the proof says FRAUD. Sends nothing.
 */
export async function decide(
  deps: ChainDeps,
  input: {
    rollup: Pick<RollupView, "rollupId" | "creator" | "challengeWindowSec">;
    batch: BatchView;
    inbox?: Map<number, QledgerEntry>;
    hunterAddress?: string | null;
  },
  state: HunterState,
  cfg: Pick<HunterConfig, "maxPerHour" | "minSecondsLeft">,
  nowMs = Date.now()
): Promise<Decision> {
  const { rollup, batch } = input;
  const id = rollup.rollupId;
  const idx = batch.batchIndex;
  const skip = (reason: SkipReason, detail?: string): Decision => ({ action: "skip", reason, rollupId: id, batchIndex: idx, detail });

  const s1 = screen(batch, windowOf(batch, rollup, deps, await deps.tip()), state, cfg, nowMs, id);
  if (s1) return skip(s1.reason, s1.detail);
  if (input.hunterAddress && rollup.creator === input.hunterAddress)
    return skip("own-rollup", "the hunter's account created this rollup: a challenge would slash its own bond");

  const t0 = Date.now();
  let ctx;
  try {
    ctx = await rebuildBatchContext(deps.rest, id, idx, input.inbox ? { inbox: input.inbox } : {});
  } catch (e) {
    if (e instanceof BatchGoneError) return skip("removed", e.message);
    return skip("cannot-rebuild", e instanceof Error ? e.message : String(e));
  }
  const rebuildMs = Date.now() - t0;

  // The chain judges the batch it holds now: it must be the one we screened.
  if (norm(ctx.batch.stateRoot) !== norm(batch.stateRoot) || ctx.batch.inboxEnd !== batch.inboxEnd)
    return skip("batch-changed", `chain now holds root ${norm(ctx.batch.stateRoot)} (inbox end ${ctx.batch.inboxEnd})`);
  // The rebuild can take a while: re-check status and window against a fresh tip.
  const w2 = windowOf(ctx.batch, rollup, deps, await deps.tip());
  const s2 = screen(ctx.batch, w2, state, cfg, Date.now(), id);
  if (s2) return skip(s2.reason, `${s2.detail ?? ""} (after rebuild)`.trim());

  let fraud: boolean;
  try {
    fraud = isFraud(id, ctx.claim, ctx.proof);
  } catch (e) {
    return skip("cannot-rebuild", `the proof cannot decide this batch: ${e instanceof Error ? e.message : String(e)}`);
  }
  const honestRoot = bytesToHex(ctx.honest.stateRoot);
  if (!fraud)
    return skip("honest", `re-executes to its published root ${honestRoot.slice(0, 16)}… (${ctx.entries.length} entries)`);

  const slash = BigInt(deps.minSubmitterBondUqor || "0");
  return {
    action: "plan",
    plan: {
      key: batchKey(id, idx, batch.stateRoot),
      rollupId: id,
      batchIndex: idx,
      claimedStateRoot: norm(ctx.batch.stateRoot),
      honestStateRoot: honestRoot,
      claimedWithdrawalsRoot: norm(ctx.batch.withdrawalsRoot ?? ""),
      honestWithdrawalsRoot: bytesToHex(ctx.honest.withdrawalsRoot),
      proof: ctx.proof,
      proofBytes: ctx.proof.length,
      proofSha256: createHash("sha256").update(ctx.proof).digest("hex"),
      parentBatches: ctx.parentBatches,
      entries: ctx.entries.length,
      window: { mode: w2.mode, remaining: remainingOf(w2) },
      expectedSlashUqor: slash.toString(),
      expectedRewardUqor: ((slash * BigInt(100 - QLEDGER_SLASH_BURN_PERCENT)) / 100n).toString(),
      checkedBy: "rebuildBatchContext+isFraud",
      rebuildMs,
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Acting on a plan                                                         */
/* ------------------------------------------------------------------------ */

type DeliverLike = {
  code: number;
  height: number;
  transactionHash: string;
  rawLog?: string;
  codespace?: string;
  events?: ReadonlyArray<{ type: string; attributes: ReadonlyArray<{ key: string; value: string }> }>;
};

export interface Sender {
  address: string;
  balanceUqor(): Promise<bigint>;
  challenge(rollupId: string, batchIndex: number, proof: Uint8Array): Promise<DeliverLike>;
}

export type Outcome =
  | { kind: "dry-run" }
  | { kind: "skipped"; reason: SkipReason; detail?: string }
  | { kind: "sent"; record: SendRecord }
  | { kind: "failed"; record: SendRecord };

/**
 * Dry-run: log the plan, record it, send nothing. Live: re-check the cap and the
 * balance, write the attempt to the state file, THEN broadcast.
 */
export async function actOnPlan(
  plan: ChallengePlan,
  opts: {
    cfg: Pick<HunterConfig, "live" | "maxPerHour" | "minBalanceUqor">;
    state: HunterState;
    save: (s: HunterState) => void;
    sender: Sender | null;
    log: LogFn;
  }
): Promise<Outcome> {
  const { cfg, state, save, sender, log } = opts;
  const now = new Date().toISOString();
  if (!cfg.live) {
    const p = state.plans[plan.key];
    state.plans[plan.key] = p
      ? { ...p, last: now, count: p.count + 1 }
      : { first: now, last: now, count: 1, rollupId: plan.rollupId, batchIndex: plan.batchIndex };
    save(state);
    log("decision", { action: "dry-run", note: "would challenge; dry-run sends nothing", ...planForLog(plan) });
    return { kind: "dry-run" };
  }
  const skip = (reason: SkipReason, detail?: string): Outcome => {
    log("decision", { action: "skip", reason, rollupId: plan.rollupId, batchIndex: plan.batchIndex, detail });
    return { kind: "skipped", reason, detail };
  };
  if (!sender) return skip("no-key", "live mode without a connected hunter key");
  if (state.sends.some((s) => s.key === plan.key)) return skip("already-handled");
  if (rateLimited(state, cfg, Date.now())) return skip("rate-limited", `cap ${cfg.maxPerHour}/h`);
  let bal: bigint;
  try {
    bal = await sender.balanceUqor();
  } catch (e) {
    return skip("low-balance", `balance unreadable: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (bal < cfg.minBalanceUqor)
    return skip("low-balance", `${uqorToQor(bal.toString())} QOR < minimum ${uqorToQor(cfg.minBalanceUqor.toString())} QOR`);

  // Write-ahead: once this is on disk the batch is never sent again by this hunter.
  const rec: SendRecord = {
    key: plan.key,
    rollupId: plan.rollupId,
    batchIndex: plan.batchIndex,
    claimedRoot: plan.claimedStateRoot,
    honestRoot: plan.honestStateRoot,
    status: "sending",
    at: now,
  };
  state.sends.push(rec);
  save(state);
  log("decision", { action: "sending", challenger: sender.address, ...planForLog(plan) });

  try {
    const res = await sender.challenge(plan.rollupId, plan.batchIndex, plan.proof);
    rec.tx = res.transactionHash;
    rec.height = res.height;
    rec.updatedAt = new Date().toISOString();
    if (res.code === 0) {
      const up = eventAttrs(res.events, "rdk_fraud_upheld");
      rec.status = "sent";
      rec.slashedUqor = up?.slashed?.replace(/uqor$/, "");
      rec.rewardUqor = up?.challenger_reward?.replace(/uqor$/, "");
      save(state);
      log("decision", { action: "sent", ...rec });
      return { kind: "sent", record: rec };
    }
    const d = decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog });
    rec.status = "failed";
    rec.error = `${d.message}${d.hint ? ` (${d.hint})` : ""}`;
    save(state);
    log("decision", { action: "failed", ...rec });
    return { kind: "failed", record: rec };
  } catch (e) {
    // The broadcast may or may not have landed: never retry it, reconcile from chain later.
    rec.status = "unknown";
    rec.error = e instanceof Error ? e.message : String(e);
    rec.updatedAt = new Date().toISOString();
    save(state);
    log("decision", { action: "unknown", ...rec });
    return { kind: "failed", record: rec };
  }
}

/** After a restart: settle attempts whose outcome was never recorded, from chain events. Never resends. */
export async function reconcile(rest: RestLike, state: HunterState, save: (s: HunterState) => void, log: LogFn) {
  const open = state.sends.filter((s) => s.status === "sending" || s.status === "unknown");
  for (const s of open) {
    const evs = await fraudUpheldEvents(rest, s.rollupId).catch(() => null);
    const hit = state.address
      ? evs?.find((e) => Number(e.batchIndex) === s.batchIndex && e.challenger === state.address)
      : undefined;
    if (hit && (!s.tx || hit.tx.toUpperCase() === s.tx.toUpperCase())) {
      s.status = "sent";
      s.tx = hit.tx;
      s.height = hit.height;
      s.slashedUqor = hit.slashed.replace(/uqor$/, "");
      s.rewardUqor = hit.challengerReward.replace(/uqor$/, "");
    } else s.status = "unknown";
    s.updatedAt = new Date().toISOString();
    log("recover", { key: s.key, status: s.status, tx: s.tx ?? null, note: "attempt from a previous run; it is never re-sent" });
  }
  if (open.length) save(state);
}

/* ------------------------------------------------------------------------ */
/* Detection: incremental replay of rollups with open batches               */
/* ------------------------------------------------------------------------ */

interface Prefix {
  batchIndex: number;
  stateRoot: string;
  inboxEnd: number;
  acc: Uint8Array;
  ledger: QledgerLedger;
}

interface RollupCache {
  inbox: Map<number, QledgerEntry>;
  inboxHeight: number;
  prefix: Prefix | null;
  /** Keys a full proof judged honest despite a replay difference. */
  honest: Set<string>;
  /** Keys already logged (so each batch's verdict is logged once, not every cycle). */
  announced: Set<string>;
}

export interface Candidate {
  rollup: RollupView;
  batch: BatchView;
  parent: QledgerLedger;
  accFrom: Uint8Array;
  entries: QledgerEntry[];
  replayedRoot: string;
}

function rangeOf(inbox: Map<number, QledgerEntry>, from: number, to: number): QledgerEntry[] | null {
  const out: QledgerEntry[] = [];
  for (let s = from + 1; s <= to; s++) {
    const e = inbox.get(s);
    if (!e) return null;
    out.push(e);
  }
  return out;
}

export class Detector {
  private caches = new Map<string, RollupCache>();
  constructor(private deps: ChainDeps, private log: LogFn) {}

  inboxOf(rollupId: string) {
    return this.caches.get(rollupId)?.inbox;
  }
  markHonest(rollupId: string, key: string) {
    this.caches.get(rollupId)?.honest.add(key);
  }

  private async refreshInbox(id: string, c: RollupCache, full: boolean) {
    const rest = this.deps.rest;
    if (full || c.inbox.size === 0) {
      c.inbox = await fetchWholeInbox(rest, id);
    } else {
      // Only posts/deposits from the last seen height on (one block of overlap; entries are keyed by sequence).
      const since = Math.max(0, c.inboxHeight - 1);
      const scoped = {
        searchTxs: (q: string, o?: { pageLimit?: number; maxPages?: number }) => rest.searchTxs(`${q} AND tx.height>=${since}`, o),
      } as unknown as RestLike;
      for (const [k, v] of await fetchWholeInbox(scoped, id)) c.inbox.set(k, v);
    }
    let h = 0;
    for (const e of c.inbox.values()) h = Math.max(h, Number(e.height));
    c.inboxHeight = h;
  }

  /**
   * Replay `view` from its verified prefix up to the first batch that does not reproduce.
   * Only does work when the rollup has a batch still inside its challenge window.
   */
  async scan(view: RollupView, tip: ChainTip) {
    const t0 = Date.now();
    const id = view.rollupId;
    const env = { chainId: REPLAY_CHAIN_ID, rollupId: id };
    const batches = [...(await this.deps.rest.listBatches(id))].sort((a, b) => a.batchIndex - b.batchIndex);
    const open = batches.filter((b) => !isTerminal(b) && windowOf(b, view, this.deps, tip).open);
    const pending = batches.filter((b) => !isTerminal(b)).length;
    const out = {
      rollupId: id,
      batches: batches.length,
      finalized: batches.filter((b) => statusOf(b).includes("final")).length,
      pending,
      open: open.length,
      replayed: 0,
      reproduced: 0,
      candidates: [] as Candidate[],
      note: undefined as string | undefined,
      ms: 0,
    };
    if (!open.length) {
      out.ms = Date.now() - t0;
      return out;
    }

    let c = this.caches.get(id);
    if (!c) {
      c = { inbox: new Map(), inboxHeight: 0, prefix: null, honest: new Set(), announced: new Set() };
      this.caches.set(id, c);
    }
    await this.refreshInbox(id, c, false);

    // The cached prefix still holds only if the chain still has that batch with the same root and range.
    if (c.prefix) {
      const pb = batches.find((b) => b.batchIndex === c!.prefix!.batchIndex);
      if (!pb || norm(pb.stateRoot) !== c.prefix.stateRoot || pb.inboxEnd !== c.prefix.inboxEnd) c.prefix = null;
    }
    let ledger = c.prefix ? c.prefix.ledger.clone() : new QledgerLedger();
    let seq = c.prefix?.inboxEnd ?? 0;
    let acc: Uint8Array = c.prefix?.acc ?? (EMPTY_INBOX_ACC as Uint8Array);
    let last: BatchView | null = null;
    let refetched = false;

    for (const b of batches.filter((x) => x.batchIndex > (c!.prefix?.batchIndex ?? -1))) {
      if (b.inboxStart !== seq) {
        out.note = `inbox gap at batch ${b.batchIndex}: starts at ${b.inboxStart}, previous ended at ${seq}`;
        break;
      }
      let entries = rangeOf(c.inbox, seq, b.inboxEnd);
      let accTo = entries ? qledgerAccumulate({ ...env, from: seq, accFrom: acc, entries }) : null;
      const rangeOk = () =>
        !!entries &&
        !!accTo &&
        bytesToHex(inboxRangeHash({ ...env, from: BigInt(seq), to: BigInt(b.inboxEnd), accFrom: acc, accTo })) === norm(b.dataHash);
      if (!rangeOk() && !refetched) {
        refetched = true;
        await this.refreshInbox(id, c, true);
        entries = rangeOf(c.inbox, seq, b.inboxEnd);
        accTo = entries ? qledgerAccumulate({ ...env, from: seq, accFrom: acc, entries }) : null;
      }
      if (!entries || !accTo) {
        out.note = `batch ${b.batchIndex}: inbox range (${seq}, ${b.inboxEnd}] is not fully in the transaction index yet`;
        break;
      }
      if (!rangeOk()) {
        out.note = `batch ${b.batchIndex}: inbox read back does not hash to its dataHash; cannot judge it`;
        break;
      }

      const terminal = isTerminal(b);
      const work = terminal ? ledger : ledger.clone();
      const res = executeQledger(env, work, entries);
      out.replayed++;
      const key = batchKey(id, b.batchIndex, b.stateRoot);
      // Settled batches are compared by state root (as Replay does): older batches committed withdrawals
      // under an earlier leaf format, so their stored withdrawals root is not today's. For batches still
      // open, a withdrawals-root difference also makes a candidate; the fraud proof then decides.
      const same =
        bytesToHex(res.stateRoot) === norm(b.stateRoot) &&
        (terminal || bytesToHex(res.withdrawalsRoot) === norm(b.withdrawalsRoot ?? ""));
      if (same || c.honest.has(key)) {
        ledger = work;
        seq = b.inboxEnd;
        acc = accTo as Uint8Array;
        last = b;
        out.reproduced++;
        if (!terminal && !c.announced.has(key)) {
          c.announced.add(key);
          const w = windowOf(b, view, this.deps, tip);
          this.log("decision", {
            action: "skip",
            reason: "honest",
            rollupId: id,
            batchIndex: b.batchIndex,
            detail: "re-executes to its published roots",
            window: { mode: w.mode, open: w.open, remaining: remainingOf(w) },
          });
        }
        continue;
      }
      if (terminal) {
        if (!c.announced.has(key)) {
          c.announced.add(key);
          this.log("decision", {
            action: "skip",
            reason: statusOf(b).includes("reject") ? "rejected" : "finalized",
            rollupId: id,
            batchIndex: b.batchIndex,
            detail: `does not reproduce (replayed ${bytesToHex(res.stateRoot).slice(0, 16)}…, settled ${norm(b.stateRoot).slice(0, 16)}…) but is ${b.status}: too late to challenge`,
          });
        }
        out.note = `batch ${b.batchIndex} (${b.status}) does not reproduce; later batches build on it`;
        break;
      }
      out.candidates.push({ rollup: view, batch: b, parent: ledger, accFrom: acc, entries, replayedRoot: bytesToHex(res.stateRoot) });
      break; // later batches build on this root: only the first bad batch is provable
    }
    if (last) c.prefix = { batchIndex: last.batchIndex, stateRoot: norm(last.stateRoot), inboxEnd: last.inboxEnd, acc, ledger };
    out.ms = Date.now() - t0;
    return out;
  }
}

/** Fast pre-check from the cached parent (same proof builder and decider as the chain). */
export function fastFraudCheck(c: Candidate): boolean {
  const env = { chainId: REPLAY_CHAIN_ID, rollupId: c.rollup.rollupId };
  const { proof } = buildQledgerFraudProof(env, c.parent.clone(), c.accFrom, c.entries);
  return isFraud(c.rollup.rollupId, claimOf(c.batch), proof);
}

/* ------------------------------------------------------------------------ */
/* One cycle                                                                */
/* ------------------------------------------------------------------------ */

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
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

export async function runCycle(ctx: {
  deps: ChainDeps;
  detector: Detector;
  cfg: HunterConfig;
  state: HunterState;
  save: (s: HunterState) => void;
  sender: Sender | null;
  log: LogFn;
}): Promise<CycleSummary> {
  const { deps, detector, cfg, state, save, sender, log } = ctx;
  const t0 = Date.now();
  const sum: CycleSummary = {
    at: new Date().toISOString(),
    mode: cfg.live ? "live" : "dry-run",
    ms: 0,
    rollups: 0,
    watched: 0,
    idleRollups: 0,
    withOpenBatches: 0,
    openBatches: 0,
    replayedBatches: 0,
    candidates: 0,
    plans: 0,
    sent: 0,
    skips: {},
    errors: 0,
  };
  const bump = (r: string) => (sum.skips[r] = (sum.skips[r] ?? 0) + 1);

  const views = await deps.rest.listRollups();
  sum.rollups = views.length;
  const watched = views.filter(
    (v) => v.executionVm === "qledger-v1" && (!cfg.only || cfg.only.includes(v.rollupId)) && !cfg.exclude.includes(v.rollupId)
  );
  sum.watched = watched.length;
  const tip = await deps.tip();

  const scans = await pool(watched, cfg.concurrency, async (v) => {
    try {
      return await detector.scan(v, tip);
    } catch (e) {
      sum.errors++;
      log("error", { rollupId: v.rollupId, stage: "scan", message: e instanceof Error ? e.message : String(e) });
      return null;
    }
  });

  for (const s of scans) {
    if (!s) continue;
    sum.replayedBatches += s.replayed;
    sum.openBatches += s.open;
    if (s.open > 0) {
      sum.withOpenBatches++;
      log("rollup", {
        rollupId: s.rollupId,
        batches: s.batches,
        finalized: s.finalized,
        pending: s.pending,
        open: s.open,
        replayedNow: s.replayed,
        reproduced: s.reproduced,
        candidates: s.candidates.length,
        note: s.note,
        ms: s.ms,
      });
    } else sum.idleRollups++;
  }

  // Candidates are handled one at a time: sends are serialized and each re-reads the state.
  for (const c of scans.flatMap((s) => s?.candidates ?? [])) {
    sum.candidates++;
    const id = c.rollup.rollupId;
    const idx = c.batch.batchIndex;
    const key = batchKey(id, idx, c.batch.stateRoot);
    const pre = screen(c.batch, windowOf(c.batch, c.rollup, deps, await deps.tip()), state, cfg, Date.now(), id);
    if (pre) {
      bump(pre.reason);
      log("decision", { action: "skip", reason: pre.reason, rollupId: id, batchIndex: idx, detail: pre.detail });
      continue;
    }
    let fast: boolean;
    try {
      fast = fastFraudCheck(c);
    } catch (e) {
      bump("cannot-rebuild");
      log("decision", { action: "skip", reason: "cannot-rebuild", rollupId: id, batchIndex: idx, detail: `fast proof: ${e instanceof Error ? e.message : String(e)}` });
      continue;
    }
    if (!fast) {
      detector.markHonest(id, key);
      bump("honest");
      log("decision", { action: "skip", reason: "honest", rollupId: id, batchIndex: idx, detail: "replay differed but the fraud proof decides the batch is honest" });
      continue;
    }
    log("candidate", { rollupId: id, batchIndex: idx, claimedRoot: norm(c.batch.stateRoot), replayedRoot: c.replayedRoot, note: "fast proof says FRAUD; running the authoritative rebuild" });
    const d = await decide(deps, { rollup: c.rollup, batch: c.batch, inbox: detector.inboxOf(id), hunterAddress: state.address }, state, cfg);
    if (d.action === "skip") {
      if (d.reason === "honest") detector.markHonest(id, key);
      bump(d.reason);
      log("decision", { action: "skip", reason: d.reason, rollupId: id, batchIndex: idx, detail: d.detail });
      continue;
    }
    sum.plans++;
    const o = await actOnPlan(d.plan, { cfg, state, save, sender, log });
    if (o.kind === "sent") sum.sent++;
    else if (o.kind === "skipped") bump(o.reason);
  }

  sum.ms = Date.now() - t0;
  state.lastCycle = sum;
  save(state);
  log("cycle", { ...sum });
  return sum;
}

/* ------------------------------------------------------------------------ */
/* Live key                                                                  */
/* ------------------------------------------------------------------------ */

/** The hunter's own env: only its mnemonic, so it never picks up an operator key or PQC seed. */
const hunterEnv = () => ({ QORE_MNEMONIC: process.env.QORVA_HUNTER_MNEMONIC?.trim() });

export async function hunterAddressFromEnv(): Promise<string | null> {
  if (!process.env.QORVA_HUNTER_MNEMONIC?.trim()) return null;
  const signer = await signerFromEnv(hunterEnv());
  if (!signer) return null;
  const [a] = await signer.getAccounts();
  return a.address;
}

async function connectSender(rdk: ReturnType<typeof createRdkClient>, gasPrice: string): Promise<Sender> {
  const env = hunterEnv();
  const signer = await signerFromEnv(env);
  if (!signer) throw new Error("QORVA_HUNTER_MNEMONIC is not a valid mnemonic.");
  const [acct] = await signer.getAccounts();
  let client: RdkTxClient | null = null;
  let registers = false;
  const connect = async () => {
    if (client && !registers) return client;
    const pqc = await pqcKeypairFromEnv(rdk, acct.address, env);
    if (!pqc) throw new Error("Could not derive the hunter's ML-DSA-87 key from QORVA_HUNTER_MNEMONIC.");
    client = await rdk.connectTx(signer, { gasPrice, pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
    registers = pqc.includePqcPublicKey;
    return client;
  };
  return {
    address: acct.address,
    balanceUqor: async () => BigInt(await rdk.rest.getBalance(acct.address)),
    challenge: async (rollupId, batchIndex, proof) => {
      const c = await connect();
      const res = (await c.challengeBatch({ rollupId, batchIndex: BigInt(batchIndex), proof }, { fee: "auto" })) as DeliverLike;
      // After the first transaction the PQC key is registered; reconnect without re-registering.
      if (res.code === 0 && registers) client = null;
      return res;
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Main                                                                     */
/* ------------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Reads only (GET): retry 429 and 5xx with backoff, honoring Retry-After. A busy rollup's
 * inbox is ~200 pages and the public LCD rate-limits; one 429 must not lose the scan.
 * Transactions are broadcast over RPC by cosmjs, never through this, so nothing is resent.
 */
export function retryingFetch(base: FetchLike = defaultFetch, tries = 6): FetchLike {
  return async (url, init) => {
    for (let i = 0; ; i++) {
      const res = await base(url, init);
      const retryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
      if (!retryable || i >= tries || (init?.method && init.method !== "GET")) return res;
      const after = Number((res as unknown as { headers?: { get?: (k: string) => string | null } }).headers?.get?.("retry-after"));
      await sleep(after > 0 ? Math.min(after, 60) * 1000 : Math.min(1000 * 2 ** i, 30_000));
    }
  };
}

function parseArgs(argv: string[]) {
  const flags = { once: false, dryRun: false, envLocal: false, rollups: [] as string[] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--once") flags.once = true;
    else if (a === "--dry-run") flags.dryRun = true;
    else if (a === "--env-local") flags.envLocal = true;
    else if (a === "--rollup" && argv[i + 1]) flags.rollups.push(argv[++i]);
    else if (a.startsWith("--rollup=")) flags.rollups.push(a.slice(9));
    else if (a === "--help" || a === "-h") {
      process.stdout.write(
        "Usage: npx tsx workers/bounty-hunter.mts [--once] [--dry-run] [--rollup <id>]... [--env-local]\n" +
          "Live only with HUNTER_LIVE=1 and QORVA_HUNTER_MNEMONIC set; --dry-run always wins.\n"
      );
      process.exit(0);
    } else throw new Error(`Unknown argument ${a}`);
  }
  return flags;
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  // Opt-in only: by default the hunter reads nothing but its own environment (systemd EnvironmentFile).
  if (flags.envLocal) loadEnvLocal();
  const { cfg, problems } = configFromEnv(process.env, { dryRun: flags.dryRun, rollups: flags.rollups });
  const log = makeLogger(cfg.dataDir);
  if (problems.length) {
    log("config-error", { problems });
    process.exit(2);
  }
  const release = acquireLock(cfg.dataDir);
  let stopping = false;
  let inflight = 0;
  let wake: (() => void) | null = null;
  const stop = (sig: string) => {
    if (stopping) return;
    stopping = true;
    log("stop", { signal: sig, inflight });
    wake?.();
    // Nothing being broadcast: stop now (the state file is always saved after each step).
    if (inflight === 0) {
      release();
      process.exit(0);
    }
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("exit", release);

  const rdk = createRdkClient({ network: "testnet", fetch: retryingFetch() });
  const store = new StateFile(cfg.dataDir);
  const state = store.load(cfg.live ? "live" : "dry-run");
  const save = (s: HunterState) => {
    store.save(s);
    // A stop arrived during a broadcast: exit as soon as its outcome is on disk.
    if (stopping && inflight === 0) {
      log("stop", { note: "exiting after saving state" });
      release();
      process.exit(0);
    }
  };

  const raw = cfg.live ? await connectSender(rdk, cfg.gasPrice) : null;
  const sender: Sender | null = raw && {
    address: raw.address,
    balanceUqor: () => raw.balanceUqor(),
    challenge: async (rollupId, batchIndex, proof) => {
      inflight++;
      try {
        return await raw.challenge(rollupId, batchIndex, proof);
      } finally {
        inflight--;
      }
    },
  };
  state.address = sender?.address ?? (await hunterAddressFromEnv());
  save(state);

  const params = await rdk.rest.getParams();
  const deps: ChainDeps = {
    rest: rdk.rest,
    tip: () => rdk.getChainTip(),
    defaultWindowSec: Number(params.defaultChallengeWindow),
    minSubmitterBondUqor: params.minSubmitterBond ?? "1000000000",
  };
  log("start", {
    mode: state.mode,
    chainId: REPLAY_CHAIN_ID,
    hunter: state.address,
    once: flags.once,
    dataDir: cfg.dataDir,
    pollSec: cfg.pollSec,
    maxPerHour: cfg.maxPerHour,
    minBalanceQor: uqorToQor(cfg.minBalanceUqor.toString()),
    minSecondsLeft: cfg.minSecondsLeft,
    only: cfg.only,
    exclude: cfg.exclude,
    defaultWindowSec: deps.defaultWindowSec,
    expectedRewardQor: uqorToQor(((BigInt(deps.minSubmitterBondUqor) * BigInt(100 - QLEDGER_SLASH_BURN_PERCENT)) / 100n).toString()),
    priorAttempts: state.sends.length,
  });
  if (cfg.live && sender) {
    const bal = await sender.balanceUqor().catch(() => null);
    log("balance", { address: sender.address, qor: bal === null ? null : uqorToQor(bal.toString()), minimumQor: uqorToQor(cfg.minBalanceUqor.toString()) });
  }
  await reconcile(rdk.rest, state, save, log);

  const detector = new Detector(deps, log);
  while (!stopping) {
    try {
      await runCycle({ deps, detector, cfg, state, save, sender, log });
    } catch (e) {
      log("error", { stage: "cycle", message: e instanceof Error ? e.message : String(e) });
      if (flags.once) process.exitCode = 1;
    }
    if (flags.once) break;
    await new Promise<void>((r) => {
      const t = setTimeout(r, cfg.pollSec * 1000);
      wake = () => {
        clearTimeout(t);
        r();
      };
    });
    wake = null;
  }
  release();
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((e) => {
    process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), event: "fatal", message: e instanceof Error ? e.message : String(e) })}\n`);
    process.exit(1);
  });
}
