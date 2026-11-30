import { breathe } from "./breathe";
import { createHash, randomBytes } from "node:crypto";
import {
  createRdkClient,
  executeQledger,
  QledgerLedger,
  qledgerAccumulate,
  inboxRangeHash,
  qledgerAccountId,
  qledgerKeypairFromSeed,
  signQledgerTx,
  encodeQledgerTx,
  encodeQledgerDeposit,
  decodeQledgerTx,
  decodeQledgerDeposit,
  hexToBytes,
  bytesToHex,
  uqorToQor,
  EMPTY_INBOX_ACC,
  MIN_ROLLUP_DEPOSIT_UQOR,
  QLEDGER_DEPOSIT_POSTER_PREFIX,
  QLEDGER_MAX_BATCH_ENTRIES,
  QLEDGER_MAX_RECIPIENT_LEN,
  QLEDGER_WITHDRAWAL_COUNTER_ID,
  type BatchView,
  type QledgerEntry,
  type QledgerWithdrawal,
} from "@qorechain/rdk";
import { fetchWholeInbox, norm, REPLAY_CHAIN_ID } from "./replay-engine";
import { explainEntry, stepEntries, NOOP_REASON_LABEL, type DiffRow, type NoopReason, type StepKind } from "./batch-debugger";

/**
 * Qorva What-if — fork a qledger-v1 rollup at a settled batch and run hypothetical
 * inbox entries on the fork, with the chain's own rules (`executeQledger`).
 *
 * Nothing here is ever posted. What a scenario may contain is limited to what Qorva can
 * honestly construct:
 *  - deposits to any 32-byte account id (an x/rdk deposit needs no L2 signature);
 *  - transfers / withdrawals signed by *simulation* accounts, whose ML-DSA-44 keys are
 *    derived from the scenario's seed (never a real user's key);
 *  - real payloads already in the rollup's inbox (the next batch's range, or the entries
 *    still waiting for a batch), in any order or with some left out.
 *
 * Every entry goes through `executeQledger`, so the predicted state root is exactly what
 * the chain computes for that inbox sequence. Per-entry no-op reasons come from the batch
 * debugger's `explainEntry` and are only reported when they agree with execution.
 */

/* ------------------------------------------------------------------------ */
/* Scenario                                                                 */
/* ------------------------------------------------------------------------ */

/** `"sim:0"`…`"sim:7"` (a simulation account) or `0x` + 64 hex (any account id). */
export type AccountRef = string;

export type WhatIfOp =
  /** A hypothetical x/rdk deposit crediting `to`. `amount` in uqor (decimal string, ≥ 1 QOR like MsgDepositToRollup). */
  | { type: "deposit"; to: AccountRef; amount: string }
  /** A transfer signed by simulation account `from`. `nonce` omitted = the sender's nonce at that point of the scenario. */
  | { type: "transfer"; from: number; to: AccountRef; amount: string; nonce?: string }
  /** A withdrawal to an L1 address, signed by simulation account `from`. */
  | { type: "withdraw"; from: number; recipient: string; amount: string; nonce?: string }
  /** A real payload already in the rollup's inbox at sequence `seq` (from the next range). */
  | { type: "real"; seq: number };

export interface Scenario {
  rollupId: string;
  /** Fork after this settled batch; omitted = the latest one. */
  atBatch?: number;
  /** 32 hex chars; simulation keys derive from it, so the scenario reproduces exactly. */
  seed: string;
  ops: WhatIfOp[];
}

export const WHATIF_LIMITS = {
  /** One qledger-v1 batch consumes at most 64 inbox entries; a scenario is one batch. */
  maxOps: QLEDGER_MAX_BATCH_ENTRIES,
  simAccounts: 8,
  maxCodeLength: 24_000,
} as const;

export const ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const SEED_RE = /^[0-9a-f]{32}$/;
const ACCOUNT_RE = /^0x[0-9a-f]{64}$/;
const SIM_RE = /^sim:([0-7])$/;
const UINT_RE = /^\d{1,20}$/;
const RECIPIENT_RE = new RegExp(`^[\\x21-\\x7e]{1,${QLEDGER_MAX_RECIPIENT_LEN}}$`);
const MAX_U64 = (1n << 64n) - 1n;

export class ScenarioError extends Error {}

function u64(v: unknown, what: string): string {
  if (typeof v !== "string" || !UINT_RE.test(v)) throw new ScenarioError(`${what} must be a decimal string of uqor (digits only).`);
  const n = BigInt(v);
  if (n > MAX_U64) throw new ScenarioError(`${what} exceeds u64 max.`);
  return n.toString();
}
function accountRef(v: unknown, what: string): AccountRef {
  const s = typeof v === "string" ? v.toLowerCase() : "";
  if (SIM_RE.test(s) || ACCOUNT_RE.test(s)) return s;
  throw new ScenarioError(`${what} must be "sim:0"…"sim:7" or a 0x-prefixed 32-byte account id.`);
}
function simIndex(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= WHATIF_LIMITS.simAccounts)
    throw new ScenarioError(`${what} must be a simulation account index 0…${WHATIF_LIMITS.simAccounts - 1}. Qorva signs only for simulation accounts.`);
  return v;
}

/** Validates and normalises untrusted input into a {@link Scenario}. Throws {@link ScenarioError}. */
export function parseScenario(input: unknown): Scenario {
  if (!input || typeof input !== "object") throw new ScenarioError("Scenario must be an object.");
  const o = input as Record<string, unknown>;
  const rollupId = String(o.rollupId ?? "");
  if (!ID_RE.test(rollupId)) throw new ScenarioError("Invalid rollup id.");
  let atBatch: number | undefined;
  if (o.atBatch !== undefined && o.atBatch !== null && o.atBatch !== "") {
    const n = Number(o.atBatch);
    if (!Number.isInteger(n) || n < 0 || n > 1e9) throw new ScenarioError("atBatch must be a non-negative integer.");
    atBatch = n;
  }
  const seed = o.seed === undefined || o.seed === "" ? randomBytes(16).toString("hex") : String(o.seed).toLowerCase();
  if (!SEED_RE.test(seed)) throw new ScenarioError("seed must be 32 hex characters.");
  if (!Array.isArray(o.ops)) throw new ScenarioError("ops must be an array.");
  if (o.ops.length > WHATIF_LIMITS.maxOps)
    throw new ScenarioError(`At most ${WHATIF_LIMITS.maxOps} operations (one qledger-v1 batch consumes at most ${QLEDGER_MAX_BATCH_ENTRIES} inbox entries).`);
  const ops = o.ops.map((raw, i): WhatIfOp => {
    const at = `ops[${i}]`;
    if (!raw || typeof raw !== "object") throw new ScenarioError(`${at} must be an object.`);
    const r = raw as Record<string, unknown>;
    const nonce = r.nonce === undefined || r.nonce === null || r.nonce === "" ? undefined : u64(r.nonce, `${at}.nonce`);
    switch (r.type) {
      case "deposit": {
        const amount = u64(r.amount, `${at}.amount`);
        if (BigInt(amount) < MIN_ROLLUP_DEPOSIT_UQOR)
          throw new ScenarioError(`${at}: x/rdk rejects deposits under ${MIN_ROLLUP_DEPOSIT_UQOR} uqor (1 QOR), so such a deposit never reaches the inbox.`);
        return { type: "deposit", to: accountRef(r.to, `${at}.to`), amount };
      }
      case "transfer":
        return { type: "transfer", from: simIndex(r.from, `${at}.from`), to: accountRef(r.to, `${at}.to`), amount: u64(r.amount, `${at}.amount`), ...(nonce !== undefined ? { nonce } : {}) };
      case "withdraw": {
        const recipient = typeof r.recipient === "string" ? r.recipient : "";
        if (!RECIPIENT_RE.test(recipient)) throw new ScenarioError(`${at}.recipient must be 1–${QLEDGER_MAX_RECIPIENT_LEN} printable ASCII characters (a qor1 address).`);
        return { type: "withdraw", from: simIndex(r.from, `${at}.from`), recipient, amount: u64(r.amount, `${at}.amount`), ...(nonce !== undefined ? { nonce } : {}) };
      }
      case "real": {
        const seq = Number(r.seq);
        if (!Number.isInteger(seq) || seq < 1 || seq > 1e12) throw new ScenarioError(`${at}.seq must be a positive inbox sequence.`);
        return { type: "real", seq };
      }
      default:
        throw new ScenarioError(`${at}.type must be deposit, transfer, withdraw or real.`);
    }
  });
  return { rollupId, ...(atBatch !== undefined ? { atBatch } : {}), seed, ops };
}

/** URL-safe scenario string: `w1.` + base64url(JSON). Shareable and reproducible (keys derive from the seed). */
export function encodeScenario(s: Scenario): string {
  return `w1.${Buffer.from(JSON.stringify(s), "utf8").toString("base64url")}`;
}
export function decodeScenario(code: string): Scenario {
  if (typeof code !== "string" || code.length > WHATIF_LIMITS.maxCodeLength || !/^w1\.[A-Za-z0-9_-]+$/.test(code))
    throw new ScenarioError("Not a Qorva what-if scenario link.");
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(code.slice(3), "base64url").toString("utf8"));
  } catch {
    throw new ScenarioError("Scenario link is corrupted.");
  }
  return parseScenario(json);
}

/* ------------------------------------------------------------------------ */
/* Simulation accounts                                                      */
/* ------------------------------------------------------------------------ */

export const SIM_LABELS = ["SIM-A", "SIM-B", "SIM-C", "SIM-D", "SIM-E", "SIM-F", "SIM-G", "SIM-H"] as const;

/** ML-DSA-44 key of simulation account `index`: seed = SHA-256("qorva/whatif/v1/" + seed + "/" + index). */
export function simKey(seed: string, index: number) {
  const s = createHash("sha256").update(`qorva/whatif/v1/${seed}/${index}`).digest();
  return qledgerKeypairFromSeed(new Uint8Array(s));
}

export interface SimAccount {
  index: number;
  label: string;
  accountIdHex: string;
  publicKeyPrefix: string;
}

/* ------------------------------------------------------------------------ */
/* Result                                                                   */
/* ------------------------------------------------------------------------ */

export interface AcctSnap {
  balance: string;
  nonce: string;
}

export interface WhatIfStep {
  i: number;
  op: WhatIfOp;
  /** "hypothetical" for a constructed entry, "real" for a payload already in the inbox. */
  origin: "hypothetical" | "real";
  kind: StepKind;
  label: string;
  /** The nonce the signed tx carries (sim transfers / withdrawals). */
  nonce?: string;
  effect: "applied" | "no-op";
  reason?: NoopReason;
  reasonLabel?: string;
  reasonDetail?: string;
  note?: string;
  diff: DiffRow[];
  withdrawal?: { index: string; recipient: string; amount: string; amountQor: string };
  rootAfter: string;
  payloadBytes: number;
}

export interface TouchedAccount {
  accountIdHex: string;
  sim?: number;
  reserved: boolean;
  before: AcctSnap | null;
  after: AcctSnap | null;
}

export interface RangeEntry {
  seq: number;
  kind: StepKind;
  poster: string;
  summary: string;
  /** What it does when executed in its real inbox order on the fork. */
  effect: "applied" | "no-op";
  reason?: NoopReason;
}

export interface NextRange {
  /** "next-batch": the range the following settled batch consumed. "pending": inbox entries no batch has consumed yet. */
  source: "next-batch" | "pending" | "none";
  batchIndex?: number;
  chainRoot?: string;
  from: number;
  to: number;
  /** Entries beyond the first 64 pending ones are not listed. */
  total: number;
  entries: RangeEntry[];
}

export interface WhatIfResult {
  hypothetical: true;
  posted: false;
  chainId: string;
  rollupId: string;
  scenario: Scenario;
  scenarioCode: string;
  fork: { batchIndex: number; batchCount: number; latestBatch: number; inboxEnd: number; status: string; submittedAt: number; accounts: number };
  baseRoot: string;
  chainRootAtBase: string;
  /** The rebuilt root at the fork equals the root the batch settled on L1. */
  baseVerified: boolean;
  /** Every replayed batch range hashed to the dataHash it committed (null when none was committed). */
  baseInboxVerified: boolean | null;
  simAccounts: SimAccount[];
  steps: WhatIfStep[];
  finalRoot: string;
  /** executeQledger over the whole sequence at once (must equal finalRoot). */
  wholeRoot: string;
  rootsAgree: boolean;
  /** What one batch consuming exactly this sequence would publish ("" when there is no withdrawal). */
  withdrawalsRoot: string;
  withdrawals: Array<{ index: string; recipient: string; amount: string; amountQor: string }>;
  accounts: TouchedAccount[];
  counts: { ops: number; applied: number; noop: number; hypothetical: number; real: number };
  nextRange: NextRange;
  /** Set when the scenario is built only from the next settled batch's real entries. */
  compare?: { batchIndex: number; chainRoot: string; sameInbox: boolean; matchesChain: boolean };
  warnings: string[];
  forkAccounts: Array<{ accountIdHex: string; balance: string; nonce: string }>;
  /** When the inbox this result used was read from the chain (ms since epoch). */
  inboxReadAt: number;
  ms: number;
}

/* ------------------------------------------------------------------------ */
/* Core (network-free)                                                      */
/* ------------------------------------------------------------------------ */

const hx = (b: Uint8Array) => `0x${bytesToHex(b)}`;
const COUNTER_HEX = hx(QLEDGER_WITHDRAWAL_COUNTER_ID);
const HYPOTHETICAL_DEPOSITOR = `${QLEDGER_DEPOSIT_POSTER_PREFIX}hypothetical`;
const HYPOTHETICAL_POSTER = "hypothetical (not posted)";
const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

export function simAccounts(seed: string): SimAccount[] {
  return SIM_LABELS.map((label, index) => {
    const k = simKey(seed, index);
    return { index, label, accountIdHex: hx(k.accountId), publicKeyPrefix: hx(k.publicKey.slice(0, 16)) };
  });
}

function summarizeEntry(e: QledgerEntry, sims: Map<string, string>): { kind: StepKind; summary: string } {
  const name = (h: string) => sims.get(h) ?? short(h);
  if (e.poster.startsWith(QLEDGER_DEPOSIT_POSTER_PREFIX)) {
    const d = decodeQledgerDeposit(e.payload);
    return d ? { kind: "deposit", summary: `Deposit ${uqorToQor(d.amount)} QOR to ${name(hx(d.account))}` } : { kind: "garbage", summary: "Undecodable deposit" };
  }
  const tx = decodeQledgerTx(e.payload);
  if (!tx) return { kind: "garbage", summary: `${e.payload.length}-byte payload (not a qledger-v1 tx)` };
  const from = name(hx(qledgerAccountId(tx.publicKey, tx.scheme)));
  if (tx.to) return { kind: "transfer", summary: `Transfer ${uqorToQor(tx.amount)} QOR ${from} → ${name(hx(tx.to))} · nonce ${tx.nonce}` };
  return { kind: "withdrawal", summary: `Withdraw ${uqorToQor(tx.amount)} QOR ${from} → ${tx.recipient} · nonce ${tx.nonce}` };
}

/**
 * Runs a scenario on a forked ledger. `base` is not modified. `realEntries` holds the real
 * inbox entries a `real` op may reference. Throws {@link ScenarioError} for a `real` op
 * outside it.
 */
export function simulateOnLedger(input: {
  rollupId: string;
  chainId?: string;
  base: QledgerLedger;
  seed: string;
  ops: WhatIfOp[];
  realEntries?: Map<number, QledgerEntry>;
}) {
  const chainId = input.chainId ?? REPLAY_CHAIN_ID;
  const env = { chainId, rollupId: input.rollupId };
  const sims = simAccounts(input.seed);
  const keys = new Map<number, ReturnType<typeof simKey>>();
  const key = (i: number) => {
    let k = keys.get(i);
    if (!k) keys.set(i, (k = simKey(input.seed, i)));
    return k;
  };
  const resolve = (ref: AccountRef): Uint8Array => {
    const m = SIM_RE.exec(ref);
    return m ? key(Number(m[1])).accountId : hexToBytes(ref.slice(2));
  };
  const simNames = new Map(sims.map((s) => [s.accountIdHex, s.label]));

  // 1. Build the inbox entries in order. An omitted nonce is the sender's nonce at that point,
  //    which needs the state as executed so far: keep a working ledger in step.
  const work = input.base.clone();
  const entries: QledgerEntry[] = [];
  const meta: Array<{ origin: "hypothetical" | "real"; nonce?: string }> = [];
  for (const [i, op] of input.ops.entries()) {
    let e: QledgerEntry;
    let nonce: string | undefined;
    if (op.type === "deposit") {
      e = { height: 0n, poster: HYPOTHETICAL_DEPOSITOR, payload: encodeQledgerDeposit(resolve(op.to), BigInt(op.amount)) };
    } else if (op.type === "real") {
      const r = input.realEntries?.get(op.seq);
      if (!r) throw new ScenarioError(`ops[${i}]: inbox sequence ${op.seq} is not in the range this fork can replay.`);
      e = r;
    } else {
      const k = key(op.from);
      const n = op.nonce !== undefined ? BigInt(op.nonce) : work.get(k.accountId).nonce;
      nonce = n.toString();
      const tx = signQledgerTx({
        ...env,
        secretKey: k.secretKey,
        publicKey: k.publicKey,
        nonce: n,
        amount: BigInt(op.amount),
        ...(op.type === "transfer" ? { to: resolve(op.to) } : { recipient: op.recipient }),
      });
      e = { height: 0n, poster: HYPOTHETICAL_POSTER, payload: encodeQledgerTx(tx) };
    }
    executeQledger(env, work, [e]);
    entries.push(e);
    meta.push({ origin: op.type === "real" ? "real" : "hypothetical", nonce });
  }

  // 2. Step them with the debugger's recorder (diffs, effects) and the same rules' explanations.
  const stepped = stepEntries(env, input.base, entries);
  const explainLedger = input.base.clone();
  const steps: WhatIfStep[] = stepped.steps.map((s, i) => {
    const e = entries[i];
    const x = explainEntry(env, (id) => explainLedger.get(id), e);
    executeQledger(env, explainLedger, [e]);
    const op = input.ops[i];
    const step: WhatIfStep = {
      i,
      op,
      origin: meta[i].origin,
      kind: s.kind,
      label: (op.type === "real" ? `seq ${op.seq} · ` : "") + summarizeEntry(e, simNames).summary,
      ...(meta[i].nonce !== undefined ? { nonce: meta[i].nonce } : {}),
      effect: s.effect,
      diff: s.diff,
      rootAfter: `0x${s.rootAfter}`,
      payloadBytes: e.payload.length,
    };
    if (s.withdrawals[0]) {
      const w = s.withdrawals[0];
      step.withdrawal = { index: w.index.toString(), recipient: w.recipient, amount: w.amount.toString(), amountQor: uqorToQor(w.amount) };
    }
    if (s.effect === "no-op") {
      const reason: NoopReason = s.reason ?? "not-determined";
      step.reason = reason;
      step.reasonLabel = NOOP_REASON_LABEL[reason];
      step.reasonDetail =
        !x.verdict.applies && x.verdict.reason === reason
          ? x.verdict.detail
          : "executeQledger left the state unchanged, but Qorva's mirror of its rules expected this entry to apply.";
    } else if (s.note) step.note = s.note;
    return step;
  });

  const withdrawals: QledgerWithdrawal[] = stepped.whole.withdrawals;
  const wr = bytesToHex(stepped.whole.withdrawalsRoot);

  // Accounts touched: first "before" → last "after" across the steps.
  const touched = new Map<string, TouchedAccount>();
  for (const s of steps)
    for (const d of s.diff) {
      const t = touched.get(d.accountIdHex);
      if (t) t.after = d.after;
      else {
        const sim = sims.find((x) => x.accountIdHex === d.accountIdHex);
        touched.set(d.accountIdHex, { accountIdHex: d.accountIdHex, ...(sim ? { sim: sim.index } : {}), reserved: d.accountIdHex === COUNTER_HEX, before: d.before, after: d.after });
      }
    }

  return {
    entries,
    steps,
    sims,
    finalRoot: `0x${stepped.finalRoot}`,
    wholeRoot: `0x${stepped.wholeBatchRoot}`,
    workRoot: hx(work.root()),
    withdrawalsRoot: wr ? `0x${wr}` : "",
    withdrawals: withdrawals.map((w) => ({ index: w.index.toString(), recipient: w.recipient, amount: w.amount.toString(), amountQor: uqorToQor(w.amount) })),
    accounts: [...touched.values()],
    rangeSummary: (list: Array<{ seq: number; entry: QledgerEntry }>): RangeEntry[] => {
      const out = stepEntries(env, input.base, list.map((l) => l.entry));
      return list.map((l, i) => {
        const s = out.steps[i];
        return {
          seq: l.seq,
          kind: s.kind,
          poster: l.entry.poster,
          summary: summarizeEntry(l.entry, simNames).summary,
          effect: s.effect,
          ...(s.reason ? { reason: s.reason } : {}),
        };
      });
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Chain data (cached on globalThis, like the debugger)                     */
/* ------------------------------------------------------------------------ */

type Meta = { batches: BatchView[] };
type Fork = { pos: number; root: string; ledger: QledgerLedger; acc: Uint8Array; seq: number; inboxOk: boolean | null };
type Store = {
  metas: Map<string, { at: number; value: Promise<Meta> }>;
  inboxes: Map<string, { at: number; value: Promise<Map<number, QledgerEntry>> }>;
  forks: Map<string, Fork[]>;
};
const G = globalThis as unknown as { __qorvaWhatIfV1?: Store };
const store: Store = (G.__qorvaWhatIfV1 ??= { metas: new Map(), inboxes: new Map(), forks: new Map() });
const META_TTL_MS = 30_000;
/** Pending entries change as people post: refresh the inbox (in the background) after this long. */
const INBOX_TTL_MS = 60_000;
const MAX_FORKS_PER_ROLLUP = 6;

const rdk = () => createRdkClient({ network: "testnet" });

function cached<T>(map: Map<string, { at: number; value: Promise<T> }>, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = load();
  map.set(key, { at: Date.now(), value });
  value.catch(() => map.get(key)?.value === value && map.delete(key));
  return value;
}

function loadMeta(rollupId: string): Promise<Meta> {
  return cached(store.metas, rollupId, META_TTL_MS, async () => {
    const { rest } = rdk();
    const [rollup, raw] = await Promise.all([rest.getRollup(rollupId), rest.listBatches(rollupId)]);
    if (rollup.executionVm !== "qledger-v1")
      throw new ScenarioError(`${rollupId} runs ${rollup.executionVm || "a custom VM"}; What-if forks qledger-v1 rollups only.`);
    return { batches: [...raw].sort((a, b) => a.batchIndex - b.batchIndex) };
  });
}

/**
 * The rollup's whole inbox. A cached read older than {@link INBOX_TTL_MS} is still served
 * (a busy rollup's read takes tens of seconds) while a fresh one loads in the background;
 * `at` says how old the served read is.
 */
async function loadInbox(rollupId: string, force = false): Promise<{ inbox: Map<number, QledgerEntry>; at: number }> {
  const hit = store.inboxes.get(rollupId);
  const fetchNow = () => {
    const value = fetchWholeInbox(rdk().rest, rollupId);
    const entry = { at: Date.now(), value };
    value.then(
      () => store.inboxes.set(rollupId, entry),
      () => {}
    );
    return entry;
  };
  if (!hit || force) {
    const e = fetchNow();
    store.inboxes.set(rollupId, e);
    e.value.catch(() => store.inboxes.get(rollupId) === e && store.inboxes.delete(rollupId));
    return { inbox: await e.value, at: e.at };
  }
  if (Date.now() - hit.at > INBOX_TTL_MS && !refreshing.has(rollupId)) {
    refreshing.add(rollupId);
    fetchNow().value.finally(() => refreshing.delete(rollupId)).catch(() => {});
  }
  return { inbox: await hit.value, at: hit.at };
}
const refreshing = new Set<string>();

function rangeEntries(inbox: Map<number, QledgerEntry>, from: number, to: number, label: string): QledgerEntry[] {
  const out: QledgerEntry[] = [];
  for (let s = from + 1; s <= to; s++) {
    const e = inbox.get(s);
    if (!e) throw new Error(`Inbox entry ${s} (${label}) is not in the testnet transaction index, so the fork cannot be rebuilt.`);
    out.push(e);
  }
  return out;
}

/** The ledger after batch position `pos`, rebuilt from genesis (resuming from a cached fork). */
async function forkAt(rollupId: string, batches: BatchView[], pos: number, inbox: Map<number, QledgerEntry>): Promise<Fork> {
  const chainId = REPLAY_CHAIN_ID;
  const env = { chainId, rollupId };
  let list = store.forks.get(rollupId) ?? [];
  // A cached fork stays valid while the batch it ends at still carries the same settled root.
  list = list.filter((f) => f.pos < batches.length && f.root === norm(batches[f.pos].stateRoot));
  store.forks.set(rollupId, list);
  const exact = list.find((f) => f.pos === pos);
  if (exact) return exact;
  const from = list.filter((f) => f.pos < pos).sort((a, b) => b.pos - a.pos)[0];
  const ledger = from ? from.ledger.clone() : new QledgerLedger();
  let acc: Uint8Array = from ? from.acc : EMPTY_INBOX_ACC;
  let seq = from ? from.seq : 0;
  let inboxOk: boolean | null = from ? from.inboxOk : null;
  for (let i = from ? from.pos + 1 : 0; i <= pos; i++) {
    await breathe();
    const b = batches[i];
    if (b.inboxStart !== seq) throw new Error(`Inbox gap before batch #${b.batchIndex}: rebuilt to sequence ${seq}, batch starts at ${b.inboxStart}.`);
    const entries = rangeEntries(inbox, seq, b.inboxEnd, `batch #${b.batchIndex}`);
    const accTo = qledgerAccumulate({ chainId, rollupId, from: seq, accFrom: acc, entries }) as Uint8Array;
    const committed = norm(b.dataHash ?? "");
    if (committed) {
      const ok = bytesToHex(inboxRangeHash({ chainId, rollupId, from: BigInt(seq), to: BigInt(b.inboxEnd), accFrom: acc, accTo })) === committed;
      inboxOk = (inboxOk ?? true) && ok;
    }
    acc = accTo;
    executeQledger(env, ledger, entries);
    seq = b.inboxEnd;
  }
  const fork: Fork = { pos, root: bytesToHex(ledger.root()), ledger, acc, seq, inboxOk };
  list.push(fork);
  if (list.length > MAX_FORKS_PER_ROLLUP) list.splice(0, list.length - MAX_FORKS_PER_ROLLUP);
  return fork;
}

/* ------------------------------------------------------------------------ */
/* Entry point                                                              */
/* ------------------------------------------------------------------------ */

/** Fork `scenario.rollupId` at a settled batch and run the scenario on it. Read-only: nothing is posted. */
export async function simulate(scenarioInput: Scenario | unknown): Promise<WhatIfResult> {
  const started = Date.now();
  const scenario = parseScenario(scenarioInput);
  const { rollupId } = scenario;
  const chainId = REPLAY_CHAIN_ID;
  const { batches } = await loadMeta(rollupId);
  if (!batches.length) throw new ScenarioError(`${rollupId} has no settled batch to fork from.`);
  const pos = scenario.atBatch === undefined ? batches.length - 1 : batches.findIndex((b) => b.batchIndex === scenario.atBatch);
  if (pos < 0) throw new ScenarioError(`${rollupId} has no settled batch #${scenario.atBatch} (it has ${batches.length}).`);
  const at = batches[pos];

  let read = await loadInbox(rollupId);
  // A batch that settled after the cached inbox read needs newer sequences: refetch once.
  if (!read.inbox.has(at.inboxEnd) && at.inboxEnd > 0) read = await loadInbox(rollupId, true);
  const inbox = read.inbox;
  const fork = await forkAt(rollupId, batches, pos, inbox);
  const base = fork.ledger.clone();

  // The next range: the following settled batch, or what is waiting in the inbox.
  let nextList: Array<{ seq: number; entry: QledgerEntry }> = [];
  let next: Omit<NextRange, "entries"> = { source: "none", from: at.inboxEnd, to: at.inboxEnd, total: 0 };
  if (pos < batches.length - 1) {
    const nb = batches[pos + 1];
    nextList = rangeEntries(inbox, nb.inboxStart, nb.inboxEnd, `batch #${nb.batchIndex}`).map((entry, i) => ({ seq: nb.inboxStart + 1 + i, entry }));
    next = { source: "next-batch", batchIndex: nb.batchIndex, chainRoot: `0x${norm(nb.stateRoot)}`, from: nb.inboxStart, to: nb.inboxEnd, total: nextList.length };
  } else {
    let total = 0;
    for (let s = at.inboxEnd + 1; inbox.has(s); s++) {
      total++;
      if (nextList.length < QLEDGER_MAX_BATCH_ENTRIES) nextList.push({ seq: s, entry: inbox.get(s)! });
    }
    if (total) next = { source: "pending", from: at.inboxEnd, to: at.inboxEnd + nextList.length, total };
  }

  const sim = simulateOnLedger({
    rollupId,
    chainId,
    base,
    seed: scenario.seed,
    ops: scenario.ops,
    realEntries: new Map(nextList.map((l) => [l.seq, l.entry])),
  });

  const warnings: string[] = [];
  const realSeqs = scenario.ops.flatMap((o) => (o.type === "real" ? [o.seq] : []));
  const hypotheticalCount = scenario.ops.length - realSeqs.length;
  const rangeSeqs = nextList.map((l) => l.seq);
  const inOrderPrefix = realSeqs.every((s, i) => s === rangeSeqs[i]);
  if (realSeqs.length && (!inOrderPrefix || new Set(realSeqs).size !== realSeqs.length))
    warnings.push(
      "Real entries are replayed in a different order, repeated or with some left out. A sequencer cannot do this: a batch consumes its inbox range in order and commits to it in its dataHash. This shows what the root would be had these payloads reached the inbox in this order."
    );
  if (next.source === "pending" && hypotheticalCount > 0) {
    const firstHyp = scenario.ops.findIndex((o) => o.type !== "real");
    const realBefore = scenario.ops.slice(0, firstHyp).filter((o) => o.type === "real").length;
    if (realBefore < next.total)
      warnings.push(
        `${next.total} real ${next.total === 1 ? "entry is" : "entries are"} already waiting in the inbox. Any new post lands after ${next.total === 1 ? "it" : "them"}, so for an exact prediction load the pending range before the hypothetical entries.`
      );
  }
  if (sim.finalRoot !== sim.wholeRoot || sim.workRoot !== sim.finalRoot)
    warnings.push("Stepwise and whole-sequence execution disagree. This is a Qorva bug, not a chain fault.");

  let compare: WhatIfResult["compare"];
  if (next.source === "next-batch" && realSeqs.length && hypotheticalCount === 0) {
    const sameInbox = realSeqs.length === rangeSeqs.length && inOrderPrefix;
    compare = { batchIndex: next.batchIndex!, chainRoot: next.chainRoot!, sameInbox, matchesChain: sim.finalRoot === next.chainRoot };
  }

  const steps = sim.steps;
  const applied = steps.filter((s) => s.effect === "applied").length;
  const forkAccounts = base
    .accounts()
    .filter((a) => hx(a.id) !== COUNTER_HEX)
    .sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0))
    .slice(0, 24)
    .map((a) => ({ accountIdHex: hx(a.id), balance: a.balance.toString(), nonce: a.nonce.toString() }));

  return {
    hypothetical: true,
    posted: false,
    chainId,
    rollupId,
    scenario,
    scenarioCode: encodeScenario(scenario),
    fork: {
      batchIndex: at.batchIndex,
      batchCount: batches.length,
      latestBatch: batches[batches.length - 1].batchIndex,
      inboxEnd: at.inboxEnd,
      status: at.status,
      submittedAt: at.submittedAt,
      accounts: base.accounts().length,
    },
    baseRoot: `0x${fork.root}`,
    chainRootAtBase: `0x${norm(at.stateRoot)}`,
    baseVerified: fork.root === norm(at.stateRoot),
    baseInboxVerified: fork.inboxOk,
    simAccounts: sim.sims,
    steps,
    finalRoot: sim.finalRoot,
    wholeRoot: sim.wholeRoot,
    rootsAgree: sim.finalRoot === sim.wholeRoot && sim.workRoot === sim.finalRoot,
    withdrawalsRoot: sim.withdrawalsRoot,
    withdrawals: sim.withdrawals,
    accounts: sim.accounts,
    counts: { ops: steps.length, applied, noop: steps.length - applied, hypothetical: hypotheticalCount, real: realSeqs.length },
    nextRange: { ...next, entries: sim.rangeSummary(nextList) },
    ...(compare ? { compare } : {}),
    warnings,
    forkAccounts,
    inboxReadAt: read.at,
    ms: Date.now() - started,
  };
}
