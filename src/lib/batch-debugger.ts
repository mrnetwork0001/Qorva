import { breathe } from "./breathe";
import {
  createRdkClient,
  executeQledger,
  QledgerLedger,
  qledgerAccumulate,
  inboxRangeHash,
  qledgerAccountId,
  qledgerWithdrawalsRoot,
  decodeQledgerTx,
  decodeQledgerDeposit,
  verifyQledgerTx,
  isCanonicalQorAddress,
  bytesToHex,
  uqorToQor,
  EMPTY_INBOX_ACC,
  CHAIN_IDS,
  QLEDGER_DEPOSIT_POSTER_PREFIX,
  QLEDGER_KIND_TRANSFER,
  QLEDGER_KIND_WITHDRAW,
  QLEDGER_MAX_RECIPIENT_LEN,
  QLEDGER_SCHEME_MLDSA44,
  QLEDGER_WITHDRAWAL_COUNTER_ID,
  type BatchView,
  type QledgerEntry,
  type QledgerState,
  type QledgerTx,
  type QledgerWithdrawal,
  type RollupView,
} from "@qorechain/rdk";
import { fetchWholeInbox, norm, REPLAY_CHAIN_ID } from "./replay-engine";

/**
 * Qorva Batch Debugger — step through one settled qledger-v1 batch, entry by entry.
 *
 * The parent state is rebuilt by re-executing every earlier batch from the rollup's
 * real L1 inbox. The target batch is then executed one entry at a time with the SDK's
 * own `executeQledger` (the same rules the chain uses for fraud proofs), through a
 * recording state wrapper, so every state write is captured exactly as it happens.
 *
 * The per-entry *reason* for a no-op comes from {@link explainEntry}, which mirrors the
 * check order of `executeQledger` in @qorechain/rdk (src/qledger/exec.ts). The reason
 * is only reported when that analysis agrees with what execution actually did;
 * otherwise the step says "reason not determined" instead of guessing.
 */

/* ------------------------------------------------------------------------ */
/* Types                                                                    */
/* ------------------------------------------------------------------------ */

export type StepKind = "deposit" | "transfer" | "withdrawal" | "garbage";

export type NoopReason =
  | "deposit-undecodable"
  | "deposit-to-reserved-slot"
  | "deposit-overflow"
  | "undecodable"
  | "bad-signature"
  | "wrong-binding"
  | "nonce-mismatch"
  | "zero-amount"
  | "insufficient-balance"
  | "nonce-exhausted"
  | "transfer-to-reserved-slot"
  | "recipient-balance-overflow"
  | "withdraw-amount-too-large"
  | "recipient-not-utf8"
  | "invalid-recipient"
  | "withdrawal-counter-exhausted"
  | "not-determined";

export const NOOP_REASON_LABEL: Record<NoopReason, string> = {
  "deposit-undecodable": "Undecodable deposit payload",
  "deposit-to-reserved-slot": "Deposit to the reserved withdrawal-counter slot",
  "deposit-overflow": "Deposit would overflow the account balance (u64)",
  undecodable: "Undecodable payload (not a qledger-v1 transaction)",
  "bad-signature": "Bad ML-DSA-44 signature",
  "wrong-binding": "Signed for a different chain / rollup",
  "nonce-mismatch": "Nonce mismatch",
  "zero-amount": "Zero amount",
  "insufficient-balance": "Insufficient balance",
  "nonce-exhausted": "Sender nonce exhausted (u64 max)",
  "transfer-to-reserved-slot": "Transfer to the reserved withdrawal-counter slot",
  "recipient-balance-overflow": "Recipient balance would overflow (u64)",
  "withdraw-amount-too-large": "Withdrawal amount above i64 max",
  "recipient-not-utf8": "Withdrawal recipient is not valid UTF-8",
  "invalid-recipient": "Withdrawal recipient is not a canonical qor1 address",
  "withdrawal-counter-exhausted": "Rollup withdrawal counter exhausted",
  "not-determined": "No-op (reason not determined)",
};

export interface AccountState {
  balance: string; // uqor, bigint-safe decimal string
  nonce: string;
}

export interface DiffRow {
  accountIdHex: string;
  /** `true` for the rollup's reserved withdrawal-counter slot (its balance is the next withdrawal index). */
  reserved: boolean;
  /** `null` when the account did not exist (zero account) before this entry. */
  before: AccountState | null;
  /** `null` when the write left the account at zero (it is not stored). */
  after: AccountState | null;
  created: boolean;
}

export interface DecodedEntry {
  // deposits
  depositor?: string;
  account?: string;
  // transactions
  from?: string;
  to?: string;
  recipient?: string;
  nonce?: string;
  publicKeyPrefix?: string;
  // both
  amount?: string;
  amountQor?: string;
  // garbage
  payloadBytes: number;
  payloadHead: string;
  /** ASCII rendering of the first 96 bytes, non-printable bytes as "·". */
  payloadText?: string;
}

export interface DebugStep {
  seq: number;
  l1Height: string;
  poster: string;
  kind: StepKind;
  decoded: DecodedEntry;
  effect: "applied" | "no-op";
  reason?: NoopReason;
  reasonLabel?: string;
  reasonDetail?: string;
  /** Extra context for an applied entry (e.g. a self-transfer only advances the nonce). */
  note?: string;
  diff: DiffRow[];
  withdrawal?: { index: string; recipient: string; amount: string; amountQor: string };
  rootAfter: string;
}

export interface DebugResult {
  rollupId: string;
  chainId: string;
  batchIndex: number;
  batchCount: number;
  status: string;
  submittedAt: number;
  inboxStart: number;
  inboxEnd: number;
  inboxVerified: boolean | null;
  parentRoot: string;
  chainParentRoot: string;
  parentAgrees: boolean;
  chainRoot: string;
  finalRoot: string;
  wholeBatchRoot: string;
  /** finalRoot (stepwise) == wholeBatchRoot == chainRoot. */
  rootsAgree: boolean;
  withdrawalsRoot: string;
  wholeBatchWithdrawalsRoot: string;
  chainWithdrawalsRoot: string;
  withdrawalsRootsAgree: boolean;
  counts: { entries: number; applied: number; noop: number; deposit: number; transfer: number; withdrawal: number; garbage: number };
  steps: DebugStep[];
  ms: number;
  cached: boolean;
}

export interface BatchSummary {
  batchIndex: number;
  inboxStart: number;
  inboxEnd: number;
  entries: number;
  txCount: number;
  status: string;
  submittedAt: number;
}

/* ------------------------------------------------------------------------ */
/* SDK-mirroring analysis                                                   */
/* ------------------------------------------------------------------------ */

const MAX_U64 = (1n << 64n) - 1n;
const MAX_I64 = (1n << 63n) - 1n;
// Wire constants of decodeQledgerTx (src/qledger/tx.ts in @qorechain/rdk).
const TX_VERSION = 1;
const MLDSA44_PUBLIC_KEY_SIZE = 1312;
const MLDSA44_SIGNATURE_SIZE = 2420;
const COUNTER_HEX = bytesToHex(QLEDGER_WITHDRAWAL_COUNTER_ID);
const utf8 = (s: string) => new TextEncoder().encode(s);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const hx = (b: Uint8Array) => `0x${bytesToHex(b)}`;

type Read = (id: Uint8Array) => { balance: bigint; nonce: bigint };
type Verdict = { applies: true; note?: string } | { applies: false; reason: NoopReason; detail: string };

/**
 * Re-derives why `decodeQledgerTx` returned undefined, walking the same checks in the
 * same order (version byte, scheme byte, header length, kind, `to` / recipient length,
 * exact total length). Only called after the SDK decoder already rejected the payload.
 */
function whyUndecodable(b: Uint8Array): string {
  const n = b.length;
  if (n === 0) return "Empty payload.";
  if (n >= 4 && b[0] === 0x51 && b[1] === 0x4c && b[2] === 0x44 && b[3] === 0x50)
    return `Payload is a "QLDP" deposit encoding posted as rollup data. Only entries the chain writes for x/rdk deposits (poster "deposit:…") credit an account; a posted one must decode as a transaction and does not.`;
  if (n < 2) return `Payload is ${n} byte; a transaction starts with version ${TX_VERSION} and scheme ${QLEDGER_SCHEME_MLDSA44}.`;
  if (b[0] !== TX_VERSION) return `First byte is 0x${b[0].toString(16).padStart(2, "0")}; a qledger-v1 transaction starts with version byte 0x01.`;
  if (b[1] !== QLEDGER_SCHEME_MLDSA44) return `Scheme byte is ${b[1]}; ML-DSA-44 (${QLEDGER_SCHEME_MLDSA44}) is the only qledger-v1 scheme.`;
  let p = 2 + MLDSA44_PUBLIC_KEY_SIZE;
  if (n < p + 1 + 8) return `Payload is ${n} bytes, too short for the header (version, scheme, ${MLDSA44_PUBLIC_KEY_SIZE}-byte ML-DSA-44 key, kind, nonce = ${p + 9} bytes).`;
  const kind = b[p];
  p += 9;
  if (kind === QLEDGER_KIND_TRANSFER) {
    if (n < p + 32) return `Transfer is truncated before its 32-byte recipient account id.`;
    p += 32;
  } else if (kind === QLEDGER_KIND_WITHDRAW) {
    if (n < p + 1) return `Withdrawal is truncated before its recipient length.`;
    const rl = b[p];
    p += 1;
    if (rl === 0 || rl > QLEDGER_MAX_RECIPIENT_LEN) return `Withdrawal recipient length is ${rl}; it must be 1 to ${QLEDGER_MAX_RECIPIENT_LEN} bytes.`;
    if (n < p + rl) return `Withdrawal is truncated inside its ${rl}-byte recipient.`;
    p += rl;
  } else {
    return `Kind byte is ${kind}; only ${QLEDGER_KIND_TRANSFER} (transfer) and ${QLEDGER_KIND_WITHDRAW} (withdrawal) exist.`;
  }
  const want = p + 8 + MLDSA44_SIGNATURE_SIZE;
  return `Payload is ${n} bytes; this ${kind === QLEDGER_KIND_TRANSFER ? "transfer" : "withdrawal"} must be exactly ${want} (amount + ${MLDSA44_SIGNATURE_SIZE}-byte ML-DSA-44 signature, one transaction per post).`;
}

/**
 * Mirrors `executeQledger` for one entry against the current state, without writing.
 * Each branch cites the SDK condition it mirrors. Returns whether the entry applies,
 * or the first failing rule.
 */
export function explainEntry(
  env: { chainId: string; rollupId: string },
  read: Read,
  e: QledgerEntry,
  altBindings: () => Array<{ chainId: string; rollupId: string }> = () => []
): { kind: StepKind; tx?: QledgerTx; deposit?: { account: Uint8Array; amount: bigint }; verdict: Verdict } {
  // SDK: if (e.poster.startsWith(QLEDGER_DEPOSIT_POSTER_PREFIX)) { ... }
  if (e.poster.startsWith(QLEDGER_DEPOSIT_POSTER_PREFIX)) {
    const dep = decodeQledgerDeposit(e.payload);
    // SDK: if (!dep || eq(dep.account, QLEDGER_WITHDRAWAL_COUNTER_ID)) continue;
    if (!dep)
      return {
        kind: "garbage",
        verdict: { applies: false, reason: "deposit-undecodable", detail: `Deposit payload is ${e.payload.length} bytes; a deposit is "QLDP" | account[32] | be64(amount) = 44 bytes.` },
      };
    if (eq(dep.account, QLEDGER_WITHDRAWAL_COUNTER_ID))
      return {
        kind: "deposit",
        deposit: dep,
        verdict: { applies: false, reason: "deposit-to-reserved-slot", detail: `Account ${hx(dep.account)} is the reserved withdrawal-counter slot; the chain ignores deposits to it.` },
      };
    // SDK: if (a.balance > MAX_U64 - dep.amount) continue;
    const a = read(dep.account);
    if (a.balance > MAX_U64 - dep.amount)
      return {
        kind: "deposit",
        deposit: dep,
        verdict: { applies: false, reason: "deposit-overflow", detail: `Balance ${a.balance} + ${dep.amount} exceeds u64 max.` },
      };
    return { kind: "deposit", deposit: dep, verdict: { applies: true } };
  }

  // SDK: const tx = decodeQledgerTx(e.payload); if (!tx || !verifyQledgerTx(...)) continue;
  const tx = decodeQledgerTx(e.payload);
  if (!tx) return { kind: "garbage", verdict: { applies: false, reason: "undecodable", detail: whyUndecodable(e.payload) } };
  const kind: StepKind = tx.kind === QLEDGER_KIND_TRANSFER ? "transfer" : "withdrawal";
  if (!verifyQledgerTx(tx, env.chainId, env.rollupId)) {
    // The signature fails for this (chain, rollup). If it verifies for another binding, the
    // sender signed a valid tx for somewhere else (qledgerSigningMessage binds both ids).
    for (const alt of altBindings()) {
      if (alt.chainId === env.chainId && alt.rollupId === env.rollupId) continue;
      if (verifyQledgerTx(tx, alt.chainId, alt.rollupId))
        return {
          kind,
          tx,
          verdict: {
            applies: false,
            reason: "wrong-binding",
            detail: `The ML-DSA-44 signature is valid for chain "${alt.chainId}", rollup "${alt.rollupId}", not "${env.chainId}" / "${env.rollupId}". The signing message binds both ids, so it does not verify here.`,
          },
        };
    }
    return {
      kind,
      tx,
      verdict: {
        applies: false,
        reason: "bad-signature",
        detail: `The ML-DSA-44 signature does not verify for "${env.chainId}" / "${env.rollupId}" (nor for any other rollup on the chain Qorva checked).`,
      },
    };
  }

  const from = qledgerAccountId(tx.publicKey, tx.scheme);
  const { balance, nonce } = read(from);
  // SDK: if (tx.nonce !== nonce || tx.amount === 0n || balance < tx.amount || nonce === MAX_U64) continue;
  if (tx.nonce !== nonce)
    return { kind, tx, verdict: { applies: false, reason: "nonce-mismatch", detail: `Tx nonce is ${tx.nonce}; the sender's account nonce is ${nonce}.` } };
  if (tx.amount === 0n)
    return { kind, tx, verdict: { applies: false, reason: "zero-amount", detail: "A zero-amount transaction is ignored (the nonce does not advance)." } };
  if (balance < tx.amount)
    return {
      kind,
      tx,
      verdict: { applies: false, reason: "insufficient-balance", detail: `Sender holds ${balance} uqor (${uqorToQor(balance)} QOR); the tx moves ${tx.amount} uqor (${uqorToQor(tx.amount)} QOR).` },
    };
  if (nonce === MAX_U64)
    return { kind, tx, verdict: { applies: false, reason: "nonce-exhausted", detail: "The sender's nonce is at u64 max and cannot advance." } };

  if (tx.kind === QLEDGER_KIND_TRANSFER) {
    const to = tx.to!;
    // SDK: if (eq(to, QLEDGER_WITHDRAWAL_COUNTER_ID)) continue;
    if (eq(to, QLEDGER_WITHDRAWAL_COUNTER_ID))
      return { kind, tx, verdict: { applies: false, reason: "transfer-to-reserved-slot", detail: "The recipient is the reserved withdrawal-counter slot." } };
    // SDK: if (eq(to, from)) { state.set(from, balance, nonce + 1n); continue; }  — applied, nonce only.
    if (eq(to, from)) return { kind, tx, verdict: { applies: true, note: "Self-transfer: under qledger-v1 the balance is unchanged and only the nonce advances." } };
    // SDK: if (t.balance > MAX_U64 - tx.amount) continue;
    const t = read(to);
    if (t.balance > MAX_U64 - tx.amount)
      return { kind, tx, verdict: { applies: false, reason: "recipient-balance-overflow", detail: `Recipient balance ${t.balance} + ${tx.amount} exceeds u64 max.` } };
    return { kind, tx, verdict: { applies: true } };
  }

  // tx.kind === QLEDGER_KIND_WITHDRAW
  // SDK: if (tx.amount > MAX_I64 || !validUtf8 || !isCanonicalQorAddress(tx.recipient)) continue;
  if (tx.amount > MAX_I64)
    return { kind, tx, verdict: { applies: false, reason: "withdraw-amount-too-large", detail: `Amount ${tx.amount} exceeds i64 max (${MAX_I64}).` } };
  const raw = tx.recipientBytes ?? utf8(tx.recipient ?? "");
  if (!eq(utf8(tx.recipient ?? ""), raw))
    return { kind, tx, verdict: { applies: false, reason: "recipient-not-utf8", detail: `Recipient bytes ${hx(raw)} are not valid UTF-8.` } };
  if (!isCanonicalQorAddress(tx.recipient ?? ""))
    return {
      kind,
      tx,
      verdict: {
        applies: false,
        reason: "invalid-recipient",
        detail: `"${tx.recipient}" is not a canonical (lowercase, re-encoding) qor1 bech32 address, so x/rdk could not pay it.`,
      },
    };
  // SDK: const next = state.get(QLEDGER_WITHDRAWAL_COUNTER_ID).balance; if (next === MAX_U64) continue;
  if (read(QLEDGER_WITHDRAWAL_COUNTER_ID).balance === MAX_U64)
    return { kind, tx, verdict: { applies: false, reason: "withdrawal-counter-exhausted", detail: "The rollup's withdrawal counter is at u64 max." } };
  return { kind, tx, verdict: { applies: true } };
}

/* ------------------------------------------------------------------------ */
/* Recording state                                                          */
/* ------------------------------------------------------------------------ */

/** Wraps a ledger so every `set` executeQledger performs is captured with its prior value. */
class RecordingState implements QledgerState {
  writes: Array<{ id: Uint8Array; before: { balance: bigint; nonce: bigint }; after: { balance: bigint; nonce: bigint } }> = [];
  constructor(private readonly inner: QledgerLedger) {}
  get(id: Uint8Array) {
    return this.inner.get(id);
  }
  set(id: Uint8Array, balance: bigint, nonce: bigint) {
    const before = this.inner.get(id);
    this.writes.push({ id: id.slice(), before: { ...before }, after: { balance, nonce } });
    this.inner.set(id, balance, nonce);
  }
  root() {
    return this.inner.root();
  }
}

const isZero = (a: { balance: bigint; nonce: bigint }) => a.balance === 0n && a.nonce === 0n;
const acct = (a: { balance: bigint; nonce: bigint }): AccountState | null =>
  isZero(a) ? null : { balance: a.balance.toString(), nonce: a.nonce.toString() };

function diffFromWrites(writes: RecordingState["writes"]): DiffRow[] {
  // Collapse several writes to one account into one row (first before → last after).
  const rows = new Map<string, DiffRow>();
  for (const w of writes) {
    const k = bytesToHex(w.id);
    const prev = rows.get(k);
    if (prev) prev.after = acct(w.after);
    else rows.set(k, { accountIdHex: `0x${k}`, reserved: k === COUNTER_HEX, before: acct(w.before), after: acct(w.after), created: false });
  }
  for (const r of rows.values()) r.created = r.before === null && r.after !== null;
  return [...rows.values()];
}

/* ------------------------------------------------------------------------ */
/* Chain data (cached)                                                      */
/* ------------------------------------------------------------------------ */

type Meta = { rollup: RollupView; batches: BatchView[] };
/** Batch lists are cheap to read and change as batches settle: refresh often. */
const META_TTL_MS = 30_000;
/** The whole-inbox read is the slow part (tens of seconds on busy rollups): keep it, refetch only when a batch needs sequences it lacks. */
const INBOX_REFETCH_AFTER_MS = 30_000;
const RESULT_TTL_MS = 10 * 60_000;
/**
 * Caches live on globalThis so they survive dev-server module reloads (any file change
 * re-evaluates this module, and the inbox read is the expensive part).
 */
type Checkpoint = { pos: number; prevRoot: string; ledger: QledgerLedger; acc: Uint8Array; seq: number };
type Store = {
  metas: Map<string, { at: number; value: Promise<Meta> }>;
  inboxes: Map<string, { at: number; value: Promise<Map<number, QledgerEntry>> }>;
  results: Map<string, { at: number; value: Promise<DebugResult> }>;
  checkpoints: Map<string, { list: Checkpoint[] }>;
  rollupIds: { at: number; ids: Promise<string[]> } | null;
};
const G = globalThis as unknown as { __qorvaBatchDebuggerV1?: Store };
const store: Store = (G.__qorvaBatchDebuggerV1 ??= {
  metas: new Map(),
  inboxes: new Map(),
  results: new Map(),
  checkpoints: new Map(),
  rollupIds: null,
});
const { metas, inboxes, results, checkpoints } = store;
/** Parent-ledger checkpoints per rollup, keyed by batch position. */
const CHECKPOINT_EVERY = 64;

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
  return cached(metas, rollupId, META_TTL_MS, async () => {
    const { rest } = rdk();
    const [rollup, raw] = await Promise.all([rest.getRollup(rollupId), rest.listBatches(rollupId)]);
    if (rollup.executionVm !== "qledger-v1")
      throw new Error(`${rollupId} runs ${rollup.executionVm || "a custom VM"}; the debugger re-executes qledger-v1 rollups only.`);
    return { rollup, batches: [...raw].sort((a, b) => a.batchIndex - b.batchIndex) };
  });
}

/** The rollup's inbox, holding every sequence in (0, upTo] when the index has them. */
async function loadInbox(rollupId: string, upTo: number): Promise<Map<number, QledgerEntry>> {
  const fetchNow = () => fetchWholeInbox(rdk().rest, rollupId);
  const hit = inboxes.get(rollupId);
  if (hit) {
    const inbox = await hit.value.catch(() => null);
    let complete = !!inbox;
    for (let s = 1; complete && s <= upTo; s++) complete = inbox!.has(s);
    if (complete) return inbox!;
    // Missing sequences: refetch, unless we just did (then the index really lacks them).
    if (inbox && Date.now() - hit.at < INBOX_REFETCH_AFTER_MS) return inbox;
  }
  return cached(inboxes, rollupId, 0, fetchNow);
}

/** Every rollup id on the chain, to tell "signed for another rollup" apart from a bad signature. */
function allRollupIds(): Promise<string[]> {
  if (store.rollupIds && Date.now() - store.rollupIds.at < 10 * 60_000) return store.rollupIds.ids;
  const ids = rdk()
    .rest.listRollups()
    .then((rs) => rs.map((r) => r.rollupId))
    .catch(() => [] as string[]);
  store.rollupIds = { at: Date.now(), ids };
  return ids;
}

export async function listDebuggableBatches(rollupId: string): Promise<{ rollupId: string; batches: BatchSummary[] }> {
  const { batches } = await loadMeta(rollupId);
  return {
    rollupId,
    batches: batches.map((b) => {
      return {
        batchIndex: b.batchIndex,
        inboxStart: b.inboxStart,
        inboxEnd: b.inboxEnd,
        entries: Math.max(0, b.inboxEnd - b.inboxStart),
        txCount: b.txCount,
        status: b.status,
        submittedAt: b.submittedAt,
      };
    }),
  };
}

/* ------------------------------------------------------------------------ */
/* Core: step one batch                                                     */
/* ------------------------------------------------------------------------ */

function entriesFor(inbox: Map<number, QledgerEntry>, from: number, to: number, label: string): QledgerEntry[] {
  const out: QledgerEntry[] = [];
  for (let s = from + 1; s <= to; s++) {
    const e = inbox.get(s);
    if (!e) throw new Error(`Inbox entry ${s} (${label}) is not in the testnet transaction index, so the parent state cannot be rebuilt.`);
    out.push(e);
  }
  return out;
}

function decodedFor(e: QledgerEntry, x: ReturnType<typeof explainEntry>): DecodedEntry {
  const d: DecodedEntry = { payloadBytes: e.payload.length, payloadHead: hx(e.payload.slice(0, 48)) };
  if (x.deposit) {
    d.depositor = e.poster.slice(QLEDGER_DEPOSIT_POSTER_PREFIX.length);
    d.account = hx(x.deposit.account);
    d.amount = x.deposit.amount.toString();
    d.amountQor = uqorToQor(x.deposit.amount);
  } else if (x.tx) {
    d.from = hx(qledgerAccountId(x.tx.publicKey, x.tx.scheme));
    if (x.tx.to) d.to = hx(x.tx.to);
    if (x.tx.recipient !== undefined) d.recipient = x.tx.recipient;
    d.nonce = x.tx.nonce.toString();
    d.amount = x.tx.amount.toString();
    d.amountQor = uqorToQor(x.tx.amount);
    d.publicKeyPrefix = hx(x.tx.publicKey.slice(0, 16));
  } else {
    // ASCII rendering of the head (non-printable bytes as "·"): often shows whose app format it is.
    d.payloadText = Array.from(e.payload.slice(0, 96), (c) => (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : "·")).join("");
  }
  return d;
}

async function run(rollupId: string, batchIndex: number): Promise<DebugResult> {
  const started = Date.now();
  const chainId = REPLAY_CHAIN_ID;
  const env = { chainId, rollupId };
  const { batches } = await loadMeta(rollupId);
  const pos = batches.findIndex((b) => b.batchIndex === batchIndex);
  if (pos < 0) throw new Error(`${rollupId} has no settled batch #${batchIndex} (it has ${batches.length}).`);
  const target = batches[pos];
  const inbox = await loadInbox(rollupId, target.inboxEnd);

  // 1. Rebuild the parent ledger (and the inbox accumulator) from genesis, resuming from
  //    the nearest cached checkpoint taken from the same inbox snapshot.
  //    A checkpoint stays valid across inbox refreshes while the batch before it still
  //    carries the same settled state root.
  const rootBefore = (p: number) => (p > 0 ? norm(batches[p - 1].stateRoot) : "");
  let cp = checkpoints.get(rollupId);
  if (!cp) checkpoints.set(rollupId, (cp = { list: [] }));
  cp.list = cp.list.filter((c) => c.pos <= batches.length && c.prevRoot === rootBefore(c.pos));
  const from = cp.list.filter((c) => c.pos <= pos).sort((a, b) => b.pos - a.pos)[0];
  const ledger = from ? from.ledger.clone() : new QledgerLedger();
  let acc: Uint8Array = from ? from.acc : EMPTY_INBOX_ACC;
  let seq = from ? from.seq : 0;
  for (let i = from ? from.pos : 0; i < pos; i++) {
    await breathe();
    const b = batches[i];
    if (b.inboxStart !== seq)
      throw new Error(`Inbox gap before batch #${b.batchIndex}: rebuilt to sequence ${seq}, batch starts at ${b.inboxStart}.`);
    const entries = entriesFor(inbox, seq, b.inboxEnd, `batch #${b.batchIndex}`);
    acc = qledgerAccumulate({ chainId, rollupId, from: seq, accFrom: acc, entries }) as Uint8Array;
    executeQledger(env, ledger, entries);
    seq = b.inboxEnd;
    if ((i + 1) % CHECKPOINT_EVERY === 0 && !cp.list.some((c) => c.pos === i + 1))
      cp.list.push({ pos: i + 1, prevRoot: rootBefore(i + 1), ledger: ledger.clone(), acc, seq });
  }
  if (!cp.list.some((c) => c.pos === pos)) {
    cp.list.push({ pos, prevRoot: rootBefore(pos), ledger: ledger.clone(), acc, seq });
    // Keep the periodic checkpoints plus a few recent exact parents.
    const extra = cp.list.filter((c) => c.pos % CHECKPOINT_EVERY !== 0);
    if (extra.length > 16) cp.list.splice(cp.list.indexOf(extra[0]), 1);
  }
  if (target.inboxStart !== seq)
    throw new Error(`Inbox gap: rebuilt to sequence ${seq}, batch #${batchIndex} starts at ${target.inboxStart}.`);
  const parentRoot = bytesToHex(ledger.root());
  const entries = entriesFor(inbox, seq, target.inboxEnd, `batch #${batchIndex}`);

  // The range the batch consumed, checked against the dataHash it committed on L1.
  const accTo = qledgerAccumulate({ chainId, rollupId, from: seq, accFrom: acc, entries }) as Uint8Array;
  const committed = norm(target.dataHash ?? "");
  const inboxVerified = committed
    ? bytesToHex(inboxRangeHash({ chainId, rollupId, from: BigInt(seq), to: BigInt(target.inboxEnd), accFrom: acc, accTo })) === committed
    : null;

  // 2. Reference: the whole batch in one executeQledger call, on a clone of the parent.
  const whole = executeQledger(env, ledger.clone(), entries);

  // 3. Step: one executeQledger call per entry, recording every write.
  const ids = await allRollupIds();
  const altBindings = () => [
    ...ids.map((r) => ({ chainId, rollupId: r })),
    ...Object.values(CHAIN_IDS)
      .filter((c) => c !== chainId)
      .map((c) => ({ chainId: c, rollupId })),
  ];
  const steps: DebugStep[] = [];
  const withdrawals: QledgerWithdrawal[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const x = explainEntry(env, (id) => ledger.get(id), e, altBindings);
    const rec = new RecordingState(ledger);
    const res = executeQledger(env, rec, [e]);
    withdrawals.push(...res.withdrawals);
    const applied = rec.writes.length > 0;
    const step: DebugStep = {
      seq: seq + 1 + i,
      l1Height: String(e.height),
      poster: e.poster,
      kind: x.kind,
      decoded: decodedFor(e, x),
      effect: applied ? "applied" : "no-op",
      diff: diffFromWrites(rec.writes),
      rootAfter: `0x${bytesToHex(res.stateRoot)}`,
    };
    if (res.withdrawals[0]) {
      const w = res.withdrawals[0];
      step.withdrawal = { index: w.index.toString(), recipient: w.recipient, amount: w.amount.toString(), amountQor: uqorToQor(w.amount) };
    }
    if (applied && x.verdict.applies) {
      if (x.verdict.note) step.note = x.verdict.note;
    } else if (!applied && !x.verdict.applies) {
      step.reason = x.verdict.reason;
      step.reasonLabel = NOOP_REASON_LABEL[x.verdict.reason];
      step.reasonDetail = x.verdict.detail;
    } else if (!applied) {
      // Execution ignored the entry but the mirrored rules say it applies: never guess.
      step.reason = "not-determined";
      step.reasonLabel = NOOP_REASON_LABEL["not-determined"];
      step.reasonDetail = "executeQledger left the state unchanged, but Qorva's mirror of its rules expected this entry to apply.";
    } else {
      step.note = `Qorva's mirror of the rules predicted a no-op (${x.verdict.applies ? "" : x.verdict.reason}), but executeQledger applied the entry. The diff shown is what execution did.`;
    }
    steps.push(step);
  }

  const finalRoot = bytesToHex(ledger.root());
  const wholeBatchRoot = bytesToHex(whole.stateRoot);
  const chainRoot = norm(target.stateRoot);
  const stepWr = bytesToHex(qledgerWithdrawalsRoot(chainId, rollupId, withdrawals));
  const wholeWr = bytesToHex(whole.withdrawalsRoot);
  const chainWr = norm(target.withdrawalsRoot ?? "");
  const chainParent = pos > 0 ? norm(batches[pos - 1].stateRoot) : norm(target.prevStateRoot ?? "");

  const counts = { entries: steps.length, applied: 0, noop: 0, deposit: 0, transfer: 0, withdrawal: 0, garbage: 0 };
  for (const s of steps) {
    counts[s.effect === "applied" ? "applied" : "noop"]++;
    counts[s.kind]++;
  }

  return {
    rollupId,
    chainId,
    batchIndex,
    batchCount: batches.length,
    status: target.status,
    submittedAt: target.submittedAt,
    inboxStart: target.inboxStart,
    inboxEnd: target.inboxEnd,
    inboxVerified,
    parentRoot: `0x${parentRoot}`,
    chainParentRoot: chainParent ? `0x${chainParent}` : "",
    parentAgrees: !chainParent || chainParent === parentRoot,
    chainRoot: `0x${chainRoot}`,
    finalRoot: `0x${finalRoot}`,
    wholeBatchRoot: `0x${wholeBatchRoot}`,
    rootsAgree: finalRoot === wholeBatchRoot && finalRoot === chainRoot,
    withdrawalsRoot: stepWr ? `0x${stepWr}` : "",
    wholeBatchWithdrawalsRoot: wholeWr ? `0x${wholeWr}` : "",
    chainWithdrawalsRoot: chainWr ? `0x${chainWr}` : "",
    // The chain may store an empty or field-reduced withdrawals root; only the stepwise vs whole-batch check is strict.
    withdrawalsRootsAgree: stepWr === wholeWr,
    counts,
    steps,
    ms: Date.now() - started,
    cached: false,
  };
}

/** Step through one settled batch. Results are cached in memory per (rollup, batch). */
export async function debugBatch(rollupId: string, batchIndex: number): Promise<DebugResult> {
  const key = `${rollupId}#${batchIndex}`;
  const hit = results.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) {
    const v = await hit.value;
    return { ...v, cached: true };
  }
  const value = run(rollupId, batchIndex);
  results.set(key, { at: Date.now(), value });
  value.catch(() => results.delete(key));
  return value;
}

/** Test hook: step a batch against a given parent ledger without touching the network. */
export function stepEntries(
  env: { chainId: string; rollupId: string },
  parent: QledgerLedger,
  entries: QledgerEntry[],
  altBindings: Array<{ chainId: string; rollupId: string }> = []
) {
  const ledger = parent.clone();
  const whole = executeQledger(env, parent.clone(), entries);
  const steps = entries.map((e) => {
    const x = explainEntry(env, (id) => ledger.get(id), e, () => altBindings);
    const rec = new RecordingState(ledger);
    const res = executeQledger(env, rec, [e]);
    const applied = rec.writes.length > 0;
    return {
      kind: x.kind,
      effect: applied ? ("applied" as const) : ("no-op" as const),
      reason: !applied ? (x.verdict.applies ? ("not-determined" as const) : x.verdict.reason) : undefined,
      note: applied && x.verdict.applies ? x.verdict.note : undefined,
      diff: diffFromWrites(rec.writes),
      withdrawals: res.withdrawals,
      rootAfter: bytesToHex(res.stateRoot),
    };
  });
  return { steps, finalRoot: bytesToHex(ledger.root()), wholeBatchRoot: bytesToHex(whole.stateRoot), whole };
}
