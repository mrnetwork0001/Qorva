import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createRdkClient,
  signerFromEnv,
  pqcKeypairFromEnv,
  planQledgerBatch,
  qledgerKeypairFromSeed,
  qledgerWithdrawalProof,
  signQledgerTx,
  encodeQledgerTx,
  decodeRdkTxError,
  bytesToHex,
  uqorToQor,
  isRestNotFound,
  kemKeypairFromSeed,
  kemKeyFingerprint,
  sealEnvelope,
  openEnvelope,
  parseEnvelope,
  buildSettlementReceipt,
  verifySettlementReceipt,
  QLEDGER_MAX_POST_BYTES,
  QLEDGER_SLASH_BURN_PERCENT,
  QledgerLedger,
  type RdkTxClient,
  type BatchView,
  type SettlementReceipt,
  type ReceiptVerification,
} from "@qorechain/rdk";
import { REPLAY_CHAIN_ID, replayRollup, getFork, norm as normHex, type ReplayEvent } from "./replay-engine";
import {
  BatchGoneError,
  eventAttrs,
  fetchPostedPayload,
  flipLastByte,
  fraudUpheldEvents,
  isFraud,
  rebuildBatchContext,
} from "./watchtower";

/**
 * Qorva's testnet sequencer: a real qledger-v1 rollup on QoreChain diana.
 *
 * It is off unless an operator key is configured (QORE_MNEMONIC or
 * QORE_OPERATOR_PRIVATE_KEY_HEX in .env.local). Nothing here simulates: every
 * action is a transaction on the testnet and returns its hash.
 *
 * The flow follows the official workshop (qorechain/build-before-qday, workshop 4):
 * create the rollup (based sequencing, qledger-v1) → bond the submitter → deposit
 * → post ML-DSA-44-signed L2 transactions → planQledgerBatch → submitBatch with an
 * ML-DSA-87 anchor → after the challenge window, executeWithdrawal with a Merkle proof.
 *
 * The parent ledger of every batch is rebuilt from the chain with Qorva Replay,
 * and the sequencer refuses to batch if its own settled roots do not replay.
 *
 * Drills (for the judges' "shown with real diana transactions" list):
 *  - `cheat`      a deliberate fault-injection drill: the operator submits one batch
 *                 with a state root that has one byte flipped (unanchored).
 *  - `challenge`  Qorva's watchtower, a SECOND account (QORVA_WATCHER_MNEMONIC),
 *                 rebuilds the batch from chain alone, proves the fraud locally with
 *                 checkQledgerFraud, and only then sends challengeBatch. The chain
 *                 re-executes, removes the batch, rolls the inbox back and slashes the
 *                 operator's bond (half burned, half to the watchtower).
 *  - `kem-register` / `sealed-post` / `kem-open`  ML-KEM-1024: publish encapsulation
 *                 keys in the chain's KEM registry, post a batch manifest sealed to
 *                 those registered keys into the rollup inbox, and read it back so only
 *                 a recipient can open it.
 */

export const CHAIN_ID = REPLAY_CHAIN_ID;
const STATE_DIR = path.join(process.cwd(), ".qorva");
const stateFile = (rollupId: string) => path.join(STATE_DIR, `testnet-${rollupId}.json`);
/** The same state with every secret removed (npm run qorva:public-state); what a public deployment ships. */
const publicStateFile = (rollupId: string) => path.join(STATE_DIR, `testnet-${rollupId}.public.json`);

export type TestnetAction =
  | "setup"
  | "deposit"
  | "transfer"
  | "withdraw"
  | "batch"
  | "claim"
  | "cheat"
  | "challenge"
  | "kem-register"
  | "sealed-post"
  | "kem-open";

export const ALL_ACTIONS: TestnetAction[] = [
  "setup",
  "deposit",
  "transfer",
  "withdraw",
  "batch",
  "claim",
  "cheat",
  "challenge",
  "kem-register",
  "sealed-post",
  "kem-open",
];

export interface TxRecord {
  at: string;
  action: string;
  label: string;
  hash: string;
  height: number;
  ok: boolean;
  error?: string;
  detail?: Record<string, string | number>;
}

interface L2Key {
  label: string;
  /** Secret. Absent in the public copy of the state, which carries accountIdHex instead. */
  seedHex?: string;
  accountIdHex?: string;
}

interface PendingTx {
  accountLabel: string;
  nonce: number;
  kind: "transfer" | "withdraw";
  hash: string;
}

interface SettledWithdrawal {
  index: string;
  recipient: string;
  amount: string;
  claimedTx?: string;
}

/** What a challenger needs about the drill batch (all hex without 0x). */
export interface DrillBatch {
  batchIndex: string;
  inboxStart: string;
  consumedAcc: string;
  inboxEnd: string;
  dataHash: string;
  prevStateRoot: string;
  /** The deliberately wrong root that was submitted. */
  stateRoot: string;
  /** The root an honest batch would have published (for display; the watchtower recomputes it). */
  honestStateRoot: string;
  withdrawalsRoot: string;
  cheatTx: string;
  transferTx?: string;
  at: string;
  resolved?: { how: string; tx?: string; challenger?: string; at: string };
}

export interface ChallengeResult {
  batchIndex: string;
  tx: string;
  height: number;
  watcher: string;
  proofBytes: number;
  watcherBeforeUqor: string;
  watcherAfterUqor: string;
  operatorBondBeforeUqor: string;
  operatorBondAfterUqor: string;
  slashed?: string;
  challengerReward?: string;
  burned?: string;
  inboxRolledBackTo?: string;
  batchAfter: string;
  at: string;
}

export interface SealedPost {
  tx: string;
  height: number;
  sequence: string | null;
  bytes: number;
  plaintextSha256: string;
  envelopeSha256: string;
  members: string[];
  epoch: number;
  at: string;
  /** What was sealed, without the secret material (the manifest itself is not secret to its recipients). */
  summary: string;
  opened?: { at: string; ok: boolean; note: string };
}

interface KemState {
  /** 64-byte ML-KEM-1024 seed (d || z) of the operator; never printed or served. */
  operatorSeedHex?: string;
  /** 64-byte ML-KEM-1024 seed of the watcher account (a second recipient). */
  watcherSeedHex?: string;
  /** Public fingerprints, kept in the public copy of the state in place of the seeds. */
  operatorFingerprint?: string;
  watcherFingerprint?: string;
  posts: SealedPost[];
}

interface State {
  rollupId: string;
  l2: L2Key[];
  pending: PendingTx[];
  withdrawals: Record<string, SettledWithdrawal[]>; // by batch index
  log: TxRecord[];
  addresses?: { operator?: string; watcher?: string };
  drill?: { bad?: DrillBatch; history: DrillBatch[]; challenges: ChallengeResult[] };
  kem?: KemState;
  /** Steps the one-command runbook (scripts/testnet-demo.mts) has completed. */
  demo?: Record<string, { at: string; note?: string }>;
  /** Set when this is the public copy (no seeds): a deployed site shows it but never writes it. */
  publicCopy?: boolean;
}

function rollupIdFromEnv() {
  return (process.env.QORVA_ROLLUP_ID || "qorva-l2").trim();
}

function loadState(): State {
  const rollupId = rollupIdFromEnv();
  if (existsSync(stateFile(rollupId))) return JSON.parse(readFileSync(stateFile(rollupId), "utf8")) as State;
  if (existsSync(publicStateFile(rollupId))) return { ...(JSON.parse(readFileSync(publicStateFile(rollupId), "utf8")) as State), publicCopy: true };
  // Two L2 accounts with fresh ML-DSA-44 seeds. Testnet only; kept in .qorva/ (git-ignored).
  const fresh: State = {
    rollupId,
    l2: [
      { label: "A", seedHex: randomBytes(32).toString("hex") },
      { label: "B", seedHex: randomBytes(32).toString("hex") },
    ],
    pending: [],
    withdrawals: {},
    log: [],
  };
  saveState(fresh);
  return fresh;
}

function saveState(s: State) {
  if (s.publicCopy) return; // the public copy is read-only
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(stateFile(s.rollupId), JSON.stringify(s, null, 2), { mode: 0o600 });
}

export function isConfigured() {
  return Boolean(process.env.QORE_MNEMONIC?.trim() || process.env.QORE_OPERATOR_PRIVATE_KEY_HEX?.trim());
}

export function isWatcherConfigured() {
  return Boolean(process.env.QORVA_WATCHER_MNEMONIC?.trim());
}

const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;

let txClient: { client: RdkTxClient; registersPqc: boolean; derivation: string } | null = null;
async function connect() {
  if (txClient && !txClient.registersPqc) return txClient;
  const signer = await signerFromEnv(process.env);
  if (!signer) throw new Error("No operator key: set QORE_MNEMONIC or QORE_OPERATOR_PRIVATE_KEY_HEX in .env.local.");
  const [acct] = await signer.getAccounts();
  const pqc = await pqcKeypairFromEnv(rdk, acct.address, process.env);
  if (!pqc) throw new Error("No ML-DSA-87 key source: QORE_MNEMONIC or QORE_PQC_SEED_HEX is required.");
  const client = await rdk.connectTx(signer, {
    gasPrice: process.env.QORE_GAS_PRICE || "0.15uqor",
    pqcKeypair: pqc.keypair,
    includePqcPublicKey: pqc.includePqcPublicKey,
  });
  txClient = { client, registersPqc: pqc.includePqcPublicKey, derivation: pqc.derivation };
  return txClient;
}

/** The watchtower's own env: only its mnemonic, so it never picks up the operator's PQC seed. */
const watcherEnv = () => ({ QORE_MNEMONIC: process.env.QORVA_WATCHER_MNEMONIC?.trim() });

let watcherClient: { client: RdkTxClient; registersPqc: boolean } | null = null;
async function connectWatcher() {
  if (watcherClient && !watcherClient.registersPqc) return watcherClient;
  if (!isWatcherConfigured()) {
    throw new Error("No watchtower key: set QORVA_WATCHER_MNEMONIC in .env.local (npm run qorva:watcher -- --new).");
  }
  const env = watcherEnv();
  const signer = await signerFromEnv(env);
  if (!signer) throw new Error("QORVA_WATCHER_MNEMONIC is not a valid mnemonic.");
  const [acct] = await signer.getAccounts();
  const op = await operatorAddress();
  if (op && op === acct.address) throw new Error("The watchtower must be a different account from the operator.");
  const pqc = await pqcKeypairFromEnv(rdk, acct.address, env);
  if (!pqc) throw new Error("Could not derive the watchtower's ML-DSA-87 key from QORVA_WATCHER_MNEMONIC.");
  const client = await rdk.connectTx(signer, {
    gasPrice: process.env.QORE_GAS_PRICE || "0.15uqor",
    pqcKeypair: pqc.keypair,
    includePqcPublicKey: pqc.includePqcPublicKey,
  });
  watcherClient = { client, registersPqc: pqc.includePqcPublicKey };
  return watcherClient;
}

async function operatorAddress(): Promise<string | null> {
  const signer = await signerFromEnv(process.env);
  if (!signer) return null;
  const [a] = await signer.getAccounts();
  return a.address;
}

export async function watcherAddress(): Promise<string | null> {
  if (!isWatcherConfigured()) return null;
  const signer = await signerFromEnv(watcherEnv());
  if (!signer) return null;
  const [a] = await signer.getAccounts();
  return a.address;
}

/** One action at a time: the operator account has one sequence number. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

type Deliver = {
  code: number;
  height: number;
  transactionHash: string;
  rawLog?: string;
  codespace?: string;
  events?: ReadonlyArray<{ type: string; attributes: ReadonlyArray<{ key: string; value: string }> }>;
};

function record(s: State, action: string, label: string, res: Deliver, detail?: TxRecord["detail"]): TxRecord {
  const ok = res.code === 0;
  const rec: TxRecord = {
    at: new Date().toISOString(),
    action,
    label,
    hash: res.transactionHash,
    height: res.height,
    ok,
    detail,
  };
  if (!ok) {
    const d = decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog });
    rec.error = `${d.message}${d.hint ? ` (${d.hint})` : ""}`;
  }
  s.log.unshift(rec);
  s.log = s.log.slice(0, 200);
  saveState(s);
  if (!ok) throw Object.assign(new Error(`${label} refused: ${rec.error}`), { record: rec });
  // After the first transaction the PQC key is registered; reconnect without re-registering.
  if (txClient?.registersPqc) txClient = null;
  if (watcherClient?.registersPqc) watcherClient = null;
  return rec;
}

function keyOf(s: State, label: string) {
  const k = s.l2.find((x) => x.label === label);
  if (!k) throw new Error(`Unknown L2 account ${label}.`);
  if (!k.seedHex) throw new Error("This deployment holds only the public copy of the rollup state; it cannot sign.");
  return qledgerKeypairFromSeed(k.seedHex);
}

/** An L2 account's id, from its seed or, in the public copy, as stored. */
function accountIdOf(k: L2Key): string {
  if (k.seedHex) return bytesToHex(qledgerKeypairFromSeed(k.seedHex).accountId);
  return normHex(k.accountIdHex ?? "");
}

const norm = (h: string) => h.replace(/^0x/, "").toLowerCase();
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitBlocks(n: number) {
  const h0 = await rest.getLatestHeight();
  while ((await rest.getLatestHeight()) < h0 + n) await sleep(1500);
}

/** Rebuild this rollup's ledger from the chain with Replay. Throws if any settled root fails to replay. */
async function replayOwnLedger(rollupId: string) {
  let done: Extract<ReplayEvent, { type: "done" }> | null = null;
  await replayRollup(rollupId, (e) => {
    if (e.type === "done") done = e;
  });
  const d = done as Extract<ReplayEvent, { type: "done" }> | null;
  if (!d) throw new Error("Replay did not finish.");
  if (d.diverged > 0 || d.skipped > 0) {
    throw new Error(
      `Refusing to sequence: Replay of ${rollupId} found ${d.diverged} diverged and ${d.skipped} skipped batches.` +
        (loadState().drill?.bad && !loadState().drill?.bad?.resolved
          ? " A fault-injection drill batch is outstanding: run the watchtower challenge first."
          : "")
    );
  }
  return { ledger: getFork(rollupId)?.ledger ?? new QledgerLedger(), replayed: d.batchesReplayed };
}

function nextNonce(s: State, label: string, ledger: QledgerLedger | null) {
  const { accountId } = keyOf(s, label);
  const id = bytesToHex(accountId);
  const onLedger = ledger?.accounts().find((a) => bytesToHex(a.id) === id);
  const base = Number(onLedger?.nonce ?? 0n);
  const pend = s.pending.filter((p) => p.accountLabel === label && p.nonce >= base).map((p) => p.nonce);
  return pend.length ? Math.max(base, Math.max(...pend) + 1) : base;
}

// ---------------------------------------------------------------- ML-KEM keys

/** Create the ML-KEM-1024 seeds on first use (crypto.randomBytes, 64 bytes each; never printed). */
function ensureKem(s: State): Required<Pick<KemState, "operatorSeedHex" | "watcherSeedHex">> & KemState {
  s.kem ??= { posts: [] };
  s.kem.posts ??= [];
  if (!s.kem.operatorSeedHex) s.kem.operatorSeedHex = randomBytes(64).toString("hex");
  if (!s.kem.watcherSeedHex) s.kem.watcherSeedHex = randomBytes(64).toString("hex");
  saveState(s);
  return s.kem as Required<Pick<KemState, "operatorSeedHex" | "watcherSeedHex">> & KemState;
}

const kemFingerprintHex = (pk: Uint8Array | string) => bytesToHex(kemKeyFingerprint(pk));

async function kemStatusFor(address: string | null | undefined, seedHex: string | undefined, publicFingerprint?: string) {
  if (!address) return null;
  const local = seedHex ? kemKeypairFromSeed(seedHex).publicKey : null;
  const localFingerprint = local ? kemFingerprintHex(local) : (publicFingerprint ?? null);
  const onChain = await rest.getKemKey(address).catch(() => undefined);
  const chainFingerprint = onChain ? kemFingerprintHex(onChain.publicKey) : null;
  return {
    address,
    localFingerprint,
    chainFingerprint,
    algorithm: onChain?.algorithmName ?? null,
    registeredHeight: onChain?.registeredHeight ?? null,
    registered: Boolean(localFingerprint && chainFingerprint && localFingerprint === chainFingerprint),
  };
}

// ---------------------------------------------------------------- status

export interface TestnetStatus {
  configured: boolean;
  /** No key here, but the public copy of the state is: a public deployment showing qorva-l2 read-only. */
  readOnly: boolean;
  watcherConfigured: boolean;
  network: { chainId: string; height: number | null };
  rollupId: string;
  params: {
    stakeQor: string;
    burnRate: string;
    bondQor: string;
    minDepositQor: string;
    challengeWindowSec: number;
    postFeePerByteUqor: string;
  } | null;
  operator: {
    address: string;
    balanceQor: string;
    balanceUqor: string;
    pqcRegistered: boolean;
    pqcAlgorithm: string | null;
  } | null;
  watcher: {
    address: string;
    balanceQor: string;
    balanceUqor: string;
    pqcRegistered: boolean;
    pqcAlgorithm: string | null;
  } | null;
  needs: { label: string; uqor: string; met: boolean }[];
  rollup: {
    exists: boolean;
    status?: string;
    creator?: string;
    executionVm?: string;
    sequencing?: string;
    escrowQor?: string;
    bondQor?: string;
    pendingBatches?: number;
    inbox?: { head: number; consumed: number };
    batches: Array<{
      batchIndex: number;
      status: string;
      txCount: number;
      stateRoot: string;
      submittedAt: number;
      finalizedAt?: number;
      inboxStart: number;
      inboxEnd: number;
      withdrawals: SettledWithdrawal[];
    }>;
  };
  l2: Array<{ label: string; accountIdHex: string; balanceQor: string | null; nonce: number | null; pending: number }>;
  drills: {
    bad: (DrillBatch & { onChainStatus: string | null }) | null;
    challenges: ChallengeResult[];
    kem: {
      operator: Awaited<ReturnType<typeof kemStatusFor>>;
      watcher: Awaited<ReturnType<typeof kemStatusFor>>;
      posts: SealedPost[];
    };
  };
  log: TxRecord[];
  error?: string;
}

export async function getTestnetStatus(): Promise<TestnetStatus> {
  const s = loadState();
  const out: TestnetStatus = {
    configured: isConfigured(),
    readOnly: !isConfigured() && Boolean(s.publicCopy),
    watcherConfigured: isWatcherConfigured(),
    network: { chainId: CHAIN_ID, height: null },
    rollupId: s.rollupId,
    params: null,
    operator: null,
    watcher: null,
    needs: [],
    rollup: { exists: false, batches: [] },
    l2: [],
    drills: {
      bad: null,
      challenges: s.drill?.challenges ?? [],
      kem: { operator: null, watcher: null, posts: s.kem?.posts ?? [] },
    },
    log: s.log.slice(0, 40),
  };
  try {
    const [height, params] = await Promise.all([rest.getLatestHeight(), rest.getParams()]);
    out.network.height = height;
    out.params = {
      stakeQor: uqorToQor(params.minStakeForRollup),
      burnRate: params.rollupCreationBurnRate,
      bondQor: uqorToQor(params.minSubmitterBond ?? "1000000000"),
      minDepositQor: "1",
      challengeWindowSec: Number(params.defaultChallengeWindow),
      postFeePerByteUqor: String(params.postedDataFeePerByte ?? 0),
    };

    let rollup: Awaited<ReturnType<typeof rest.getRollup>> | null = null;
    try {
      rollup = await rest.getRollup(s.rollupId);
    } catch {
      rollup = null;
    }

    const address = out.configured ? await operatorAddress() : out.readOnly ? (s.addresses?.operator ?? null) : null;
    if (address) {
      const [bal, pqc] = await Promise.all([
        rest.getBalance(address),
        rest.getPqcAccount(address).catch(() => null),
      ]);
      out.operator = {
        address,
        balanceUqor: bal,
        balanceQor: uqorToQor(bal),
        pqcRegistered: Boolean(pqc?.publicKey),
        pqcAlgorithm: pqc?.algorithmName ?? null,
      };
      const fees = 50_000_000n; // ~50 QOR headroom for gas and posted-data fees
      const stake = rollup ? 0n : BigInt(params.minStakeForRollup);
      const bond = rollup ? 0n : BigInt(params.minSubmitterBond ?? "1000000000");
      const deposits = 4_000_000n;
      const have = BigInt(bal);
      let running = 0n;
      for (const [label, v] of [
        ["Rollup stake (1% burned, rest stays staked)", stake],
        ["Submitter bond (refundable after unbond)", bond],
        ["L2 deposits (A 3 QOR, B 1 QOR)", deposits],
        ["Gas and posted-data fees (headroom)", fees],
      ] as const) {
        running += v;
        out.needs.push({ label, uqor: v.toString(), met: have >= running });
      }
    }

    const watcher = out.readOnly ? (s.addresses?.watcher ?? null) : await watcherAddress();
    if (watcher) {
      const [bal, pqc] = await Promise.all([rest.getBalance(watcher), rest.getPqcAccount(watcher).catch(() => null)]);
      out.watcher = {
        address: watcher,
        balanceUqor: bal,
        balanceQor: uqorToQor(bal),
        pqcRegistered: Boolean(pqc?.publicKey),
        pqcAlgorithm: pqc?.algorithmName ?? null,
      };
    }

    out.drills.kem.operator = await kemStatusFor(address ?? s.addresses?.operator, s.kem?.operatorSeedHex, s.kem?.operatorFingerprint);
    out.drills.kem.watcher = await kemStatusFor(watcher ?? s.addresses?.watcher, s.kem?.watcherSeedHex, s.kem?.watcherFingerprint);

    if (rollup) {
      const [batches, inbox, bond] = await Promise.all([
        rest.listBatches(s.rollupId),
        rest.getInbox(s.rollupId).catch(() => null),
        rest.getSubmitterBond(s.rollupId, rollup.creator).catch(() => null),
      ]);
      out.rollup = {
        exists: true,
        status: rollup.status.replace("ROLLUP_STATUS_", "").toLowerCase(),
        creator: rollup.creator,
        executionVm: rollup.executionVm,
        sequencing: rollup.sequencing,
        escrowQor: rollup.escrowBalance ? uqorToQor(rollup.escrowBalance) : "0",
        bondQor: bond ? uqorToQor(bond.amount) : "0",
        pendingBatches: bond?.pending ?? 0,
        inbox: inbox ? { head: inbox.headSequence, consumed: inbox.consumedSequence } : undefined,
        batches: [...batches]
          .sort((a: BatchView, b: BatchView) => b.batchIndex - a.batchIndex)
          .slice(0, 30)
          .map((b) => ({
            batchIndex: b.batchIndex,
            status: String(b.status).replace("BATCH_STATUS_", "").toLowerCase(),
            txCount: b.txCount,
            stateRoot: `0x${norm(b.stateRoot)}`,
            submittedAt: b.submittedAt,
            finalizedAt: b.finalizedAt || undefined,
            inboxStart: b.inboxStart,
            inboxEnd: b.inboxEnd,
            withdrawals: s.withdrawals[String(b.batchIndex)] ?? [],
          })),
      };
      // An open drill, or else the most recent resolved one, so the page keeps showing how it ended
      // (resolving a drill moves it from `bad` into `history`).
      const bad = s.drill?.bad ?? s.drill?.history?.[0];
      if (bad) {
        const onChain = batches.find((b) => b.batchIndex === Number(bad.batchIndex));
        out.drills.bad = {
          ...bad,
          onChainStatus:
            onChain && norm(onChain.stateRoot) === bad.stateRoot
              ? String(onChain.status).replace("BATCH_STATUS_", "").toLowerCase()
              : null, // removed by the chain (fraud upheld) or replaced by a later honest batch
        };
      }
    }

    const fork = rollup ? getFork(s.rollupId) : null;
    out.l2 = s.l2.map((k) => {
      const id = accountIdOf(k);
      const a = fork?.ledger.accounts().find((x) => bytesToHex(x.id) === id);
      return {
        label: k.label,
        accountIdHex: `0x${id}`,
        balanceQor: fork ? uqorToQor(a?.balance ?? 0n) : null,
        nonce: fork ? Number(a?.nonce ?? 0n) : null,
        pending: s.pending.filter((p) => p.accountLabel === k.label).length,
      };
    });
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

/** Re-execute our own rollup so the L2 balances in status are the replayed ones. */
export async function refreshLedger() {
  const s = loadState();
  try {
    await rest.getRollup(s.rollupId);
  } catch {
    return { replayed: 0 };
  }
  const { ledger, replayed } = await replayOwnLedger(s.rollupId);
  // Pending txs at or below the ledger nonce are settled.
  s.pending = s.pending.filter((p) => {
    const k = s.l2.find((x) => x.label === p.accountLabel);
    const a = k && ledger.accounts().find((x) => bytesToHex(x.id) === accountIdOf(k));
    return p.nonce >= Number(a?.nonce ?? 0n);
  });
  saveState(s);
  return { replayed };
}

// ---------------------------------------------------------------- read-only helpers (scripts, evidence)

/** The state file without any secret (no L2 seeds, no KEM seeds). */
export function readStateSummary() {
  const s = loadState();
  return {
    rollupId: s.rollupId,
    stateFile: stateFile(s.rollupId),
    l2: s.l2.map((k) => ({ label: k.label, accountIdHex: `0x${accountIdOf(k)}` })),
    pending: s.pending,
    withdrawals: s.withdrawals,
    log: s.log,
    addresses: s.addresses ?? {},
    drill: s.drill ?? { history: [], challenges: [] },
    kem: {
      hasOperatorSeed: Boolean(s.kem?.operatorSeedHex),
      hasWatcherSeed: Boolean(s.kem?.watcherSeedHex),
      operatorFingerprint: s.kem?.operatorSeedHex ? kemFingerprintHex(kemKeypairFromSeed(s.kem.operatorSeedHex).publicKey) : (s.kem?.operatorFingerprint ?? null),
      watcherFingerprint: s.kem?.watcherSeedHex ? kemFingerprintHex(kemKeypairFromSeed(s.kem.watcherSeedHex).publicKey) : (s.kem?.watcherFingerprint ?? null),
      posts: s.kem?.posts ?? [],
    },
    demo: s.demo ?? {},
  };
}

/** Mark a runbook step done (scripts/testnet-demo.mts). */
export function markDemoStep(step: string, note?: string) {
  const s = loadState();
  s.demo ??= {};
  s.demo[step] = { at: new Date().toISOString(), note };
  saveState(s);
}

export async function resolveAddresses() {
  const s = loadState();
  const [operator, watcher] = await Promise.all([operatorAddress(), watcherAddress()]);
  if ((operator && s.addresses?.operator !== operator) || (watcher && s.addresses?.watcher !== watcher)) {
    s.addresses = { ...s.addresses, ...(operator ? { operator } : {}), ...(watcher ? { watcher } : {}) };
    saveState(s);
  }
  return { operator: operator ?? s.addresses?.operator ?? null, watcher: watcher ?? s.addresses?.watcher ?? null };
}

/**
 * Build the settlement receipt of one of our batches and verify it against live
 * chain state (read-only). Also checks that the same receipt with one hex digit of
 * the root changed does NOT verify. Saved to .qorva/receipt-<rollup>-<batch>.json.
 */
export async function settlementReceipt(batchIndex: number): Promise<{
  receipt: SettlementReceipt;
  verification: ReceiptVerification;
  forgedRejected: boolean;
  file: string;
}> {
  const s = loadState();
  const receipt = await buildSettlementReceipt(rdk, s.rollupId, batchIndex);
  const verification = await verifySettlementReceipt(receipt, { client: rdk });
  const r = receipt.stateRoot;
  const forged = { ...receipt, stateRoot: r.slice(0, -1) + (r.endsWith("0") ? "1" : "0") };
  const vf = await verifySettlementReceipt(forged, { client: rdk });
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(STATE_DIR, `receipt-${s.rollupId}-${batchIndex}.json`);
  writeFileSync(file, JSON.stringify(receipt, null, 2));
  return { receipt, verification, forgedRejected: !vf.valid, file };
}

// ---------------------------------------------------------------- actions

export interface ActionInput {
  action: TestnetAction;
  account?: string; // "A" | "B"
  to?: string; // "A" | "B"
  amountQor?: string;
  batchIndex?: number;
  withdrawalIndex?: number;
  /** kem-open: the sealed post's transaction hash (default: the latest). */
  postTx?: string;
}

/** What an action did: the transactions it signed, plus a human-readable report (read-only steps included). */
export interface ActionOutcome {
  records: TxRecord[];
  report: string[];
  data?: Record<string, unknown>;
}

function toUqor(q: string | undefined, min = 1n) {
  if (!q || !/^\d+(\.\d{1,6})?$/.test(q)) throw new Error("Amount must be a QOR value with up to 6 decimals.");
  const [i, f = ""] = q.split(".");
  const v = BigInt(i) * 1_000_000n + BigInt(f.padEnd(6, "0"));
  if (v < min) throw new Error(`Amount must be at least ${uqorToQor(min)} QOR.`);
  return v;
}

const NEEDS_OPERATOR: TestnetAction[] = [
  "setup",
  "deposit",
  "transfer",
  "withdraw",
  "batch",
  "claim",
  "cheat",
  "kem-register",
  "sealed-post",
];

/** Least the watchtower should hold before a drill: the challenge costs only gas (~0.5–0.7 QOR, plus ~0.09 for its first-tx PQC registration). */
const WATCHER_MIN_UQOR = 2_000_000n;

export function runAction(input: ActionInput): Promise<ActionOutcome> {
  if (NEEDS_OPERATOR.includes(input.action) && !isConfigured()) {
    return Promise.reject(new Error("Testnet mode is off: no operator key in .env.local."));
  }
  if (input.action === "challenge" && !isWatcherConfigured()) {
    return Promise.reject(
      new Error("No watchtower key: set QORVA_WATCHER_MNEMONIC in .env.local (npm run qorva:watcher -- --new), fund it, restart.")
    );
  }
  return serial(async () => {
    const s = loadState();
    const id = s.rollupId;
    const out: TxRecord[] = [];
    const report: string[] = [];
    const done = (data?: Record<string, unknown>): ActionOutcome => ({ records: out, report, data });

    switch (input.action) {
      case "setup": {
        const { client: tx } = await connect();
        const params = await rest.getParams();
        const exists = await rest.getRollup(id).then(
          () => true,
          () => false
        );
        if (!exists) {
          const res = await tx.createRollup(
            {
              rollupId: id,
              profile: "nft",
              vmType: "native",
              stakeAmount: params.minStakeForRollup,
              executionVm: "qledger-v1",
              sequencing: "based",
            },
            { fee: "auto" }
          );
          out.push(
            record(s, "setup", `Create rollup ${id} (qledger-v1, based)`, res, {
              stakeQor: uqorToQor(params.minStakeForRollup),
            })
          );
        }
        const bond = await rest.getSubmitterBond(id, tx.address).catch(() => ({ amount: "0" }));
        const need = BigInt(params.minSubmitterBond ?? "1000000000") - BigInt(bond.amount);
        if (need > 0n) {
          const res = await (await connect()).client.bondRollupSubmitter({ rollupId: id, amount: need.toString() }, { fee: "auto" });
          out.push(record(s, "setup", `Bond submitter (${uqorToQor(need)} QOR)`, res));
        }
        if (!out.length) throw new Error("Already set up: the rollup exists and the submitter bond is at the minimum.");
        return done();
      }

      case "deposit": {
        const { client: tx } = await connect();
        const label = input.account ?? "A";
        const amount = toUqor(input.amountQor, 1_000_000n);
        const { accountId } = keyOf(s, label);
        const res = await tx.depositToRollup({ rollupId: id, account: accountId, amount }, { fee: "auto" });
        out.push(record(s, "deposit", `Deposit ${uqorToQor(amount)} QOR to L2 account ${label}`, res));
        return done();
      }

      case "transfer":
      case "withdraw": {
        const { client: tx } = await connect();
        const label = input.account ?? "A";
        const amount = toUqor(input.amountQor, 1n);
        const key = keyOf(s, label);
        const fork = getFork(id)?.ledger ?? (await replayOwnLedger(id)).ledger;
        const nonce = nextNonce(s, label, fork);
        const l2tx =
          input.action === "transfer"
            ? signQledgerTx({
                chainId: CHAIN_ID,
                rollupId: id,
                ...key,
                nonce,
                amount,
                to: keyOf(s, input.to ?? (label === "A" ? "B" : "A")).accountId,
              })
            : signQledgerTx({ chainId: CHAIN_ID, rollupId: id, ...key, nonce, amount, recipient: tx.address });
        const data = encodeQledgerTx(l2tx);
        const res = await tx.postRollupData({ rollupId: id, data }, { fee: "auto" });
        const what =
          input.action === "transfer"
            ? `L2 ${label} → ${input.to ?? (label === "A" ? "B" : "A")}: ${uqorToQor(amount)} QOR (ML-DSA-44, nonce ${nonce})`
            : `L2 ${label} withdraws ${uqorToQor(amount)} QOR to ${tx.address.slice(0, 12)}… (nonce ${nonce})`;
        out.push(record(s, input.action, what, res, { bytes: data.length, nonce }));
        s.pending.push({ accountLabel: label, nonce, kind: input.action, hash: res.transactionHash });
        saveState(s);
        return done();
      }

      case "batch": {
        const { client: tx } = await connect();
        const { ledger } = await replayOwnLedger(id);
        const plan = await planQledgerBatch(rest, {
          chainId: CHAIN_ID,
          rollupId: id,
          submitter: tx.address,
          ledger,
        });
        const res = await tx.submitBatch(plan.input, { fee: "auto", anchor: "require" });
        const idx = String(plan.input.batchIndex);
        s.withdrawals[idx] = plan.result.withdrawals.map((w) => ({
          index: String(w.index),
          recipient: w.recipient,
          amount: String(w.amount),
        }));
        out.push(
          record(s, "batch", `Batch ${idx}: ${plan.entries.length} entries, anchored with ML-DSA-87`, res, {
            batchIndex: idx,
            stateRoot: `0x${bytesToHex(plan.input.stateRoot)}`,
            inboxEnd: String(plan.input.inboxEnd),
            withdrawals: plan.result.withdrawals.length,
          })
        );
        await refreshLedger().catch(() => undefined);
        return done({ batchIndex: Number(idx), withdrawals: plan.result.withdrawals.length });
      }

      case "claim": {
        const { client: tx } = await connect();
        const bi = String(input.batchIndex ?? "");
        const ws = s.withdrawals[bi];
        if (!ws?.length) throw new Error(`Batch ${bi} has no withdrawals recorded by this node.`);
        const b = await rest.getBatch(id, Number(bi));
        if (!String(b.status).toUpperCase().includes("FINAL")) {
          throw new Error(`Batch ${bi} is ${b.status}; withdrawals are paid after the challenge window.`);
        }
        const i = input.withdrawalIndex ?? ws.findIndex((w) => !w.claimedTx);
        if (i < 0 || !ws[i]) throw new Error("Nothing left to claim in this batch.");
        const all = ws.map((w) => ({ index: BigInt(w.index), recipient: w.recipient, amount: BigInt(w.amount) }));
        const proof = qledgerWithdrawalProof(CHAIN_ID, id, all, i);
        const res = await tx.executeWithdrawal(
          {
            rollupId: id,
            batchIndex: Number(bi),
            withdrawalIndex: all[i].index,
            recipient: all[i].recipient,
            denom: "uqor",
            amount: all[i].amount,
            proof,
          },
          { fee: "auto" }
        );
        const rec = record(s, "claim", `Withdrawal #${ws[i].index} of batch ${bi}: ${uqorToQor(all[i].amount)} QOR paid on L1`, res, {
          proofHashes: proof.length,
          batchIndex: bi,
        });
        ws[i].claimedTx = rec.hash;
        saveState(s);
        out.push(rec);
        return done();
      }

      // ------------------------------------------------ drill: fault injection
      case "cheat": {
        const { client: tx } = await connect();
        const outstanding = s.drill?.bad;
        if (outstanding && !outstanding.resolved) {
          const b = await rest.getBatch(id, Number(outstanding.batchIndex)).catch(() => null);
          if (b && norm(b.stateRoot) === outstanding.stateRoot) {
            throw new Error(`Drill batch ${outstanding.batchIndex} is still on chain with its wrong root: challenge it first.`);
          }
        }
        // Safety: never strand a wrong root. If nobody challenges within the window it
        // finalizes, and this rollup could never replay again. So the watchtower must be
        // configured and funded before the fault is injected.
        const watcher = await watcherAddress();
        if (!watcher) throw new Error("Refusing the drill: configure and fund the watchtower (QORVA_WATCHER_MNEMONIC) first.");
        const wBal = BigInt(await rest.getBalance(watcher));
        if (wBal < WATCHER_MIN_UQOR) {
          throw new Error(
            `Refusing the drill: the watchtower ${watcher} holds ${uqorToQor(wBal)} QOR; fund it with at least ${uqorToQor(WATCHER_MIN_UQOR)} QOR first.`
          );
        }

        // 1. One honest L2 transfer, from whichever account can pay it.
        const { ledger } = await replayOwnLedger(id);
        const balOf = (label: string) =>
          ledger.accounts().find((a) => bytesToHex(a.id) === bytesToHex(keyOf(s, label).accountId))?.balance ?? 0n;
        const from = balOf("B") >= 100_000n ? "B" : "A";
        const to = from === "A" ? "B" : "A";
        const nonce = nextNonce(s, from, ledger);
        const l2tx = signQledgerTx({
          chainId: CHAIN_ID,
          rollupId: id,
          ...keyOf(s, from),
          nonce,
          amount: 100_000n,
          to: keyOf(s, to).accountId,
        });
        const t = await tx.postRollupData({ rollupId: id, data: encodeQledgerTx(l2tx) }, { fee: "auto" });
        const trec = record(s, "transfer", `Drill: L2 ${from} → ${to}: 0.1 QOR (ML-DSA-44, nonce ${nonce})`, t, { nonce });
        out.push(trec);
        s.pending.push({ accountLabel: from, nonce, kind: "transfer", hash: t.transactionHash });
        saveState(s);
        report.push(`Posted an honest L2 transfer ${from} → ${to} (0.1 QOR): ${trec.hash}`);

        // 2. Plan the next batch on the replayed ledger, then flip one byte of its root.
        await waitBlocks(2);
        const inbox = await rest.getInbox(id);
        const plan = await planQledgerBatch(rest, { chainId: CHAIN_ID, rollupId: id, submitter: tx.address, ledger });
        const wrong = flipLastByte(plan.input.stateRoot);
        const res = await tx.submitBatch({ ...plan.input, stateRoot: wrong }, { fee: "auto", anchor: "off" });
        const idx = String(plan.input.batchIndex);
        const rec = record(
          s,
          "cheat",
          `FAULT-INJECTION DRILL — batch ${idx} submitted with a deliberately WRONG state root (1 byte flipped, unanchored)`,
          res,
          {
            batchIndex: idx,
            wrongStateRoot: `0x${bytesToHex(wrong)}`,
            honestStateRoot: `0x${bytesToHex(plan.input.stateRoot)}`,
            entries: plan.entries.length,
            drill: "deliberate fault injection; challenge with the watchtower",
          }
        );
        out.push(rec);
        const bad: DrillBatch = {
          batchIndex: idx,
          inboxStart: String(inbox.consumedSequence),
          consumedAcc: norm(String(inbox.consumedAcc)),
          inboxEnd: String(plan.input.inboxEnd),
          dataHash: bytesToHex(plan.input.dataHash),
          prevStateRoot: bytesToHex(plan.input.prevStateRoot),
          stateRoot: bytesToHex(wrong),
          honestStateRoot: bytesToHex(plan.input.stateRoot),
          withdrawalsRoot: bytesToHex(plan.input.withdrawalsRoot),
          cheatTx: rec.hash,
          transferTx: trec.hash,
          at: rec.at,
        };
        s.drill ??= { history: [], challenges: [] };
        s.drill.bad = bad;
        saveState(s);
        report.push(
          `Batch ${idx} is on chain with root 0x${bad.stateRoot.slice(0, 16)}…, the honest root is 0x${bad.honestStateRoot.slice(0, 16)}…`,
          "The operator's bond is now at stake: anyone has the challenge window (1 h) to prove the root wrong. Run the watchtower challenge now."
        );
        return done({ bad });
      }

      // ------------------------------------------------ drill: watchtower
      case "challenge": {
        const bad = s.drill?.bad;
        const idx = input.batchIndex ?? (bad ? Number(bad.batchIndex) : undefined);
        if (idx === undefined || !Number.isInteger(idx) || idx < 0) {
          throw new Error("Nothing to challenge: run the fault-injection drill (cheat) first, or pass a batchIndex.");
        }
        const isDrill = Boolean(bad && Number(bad.batchIndex) === idx && !bad.resolved);
        const { client: w } = await connectWatcher();
        s.addresses = { ...s.addresses, watcher: w.address };
        saveState(s);
        report.push(`Watchtower ${w.address} (a separate account from the operator).`);

        const markResolved = (how: string, extra: Partial<NonNullable<DrillBatch["resolved"]>> = {}) => {
          if (!isDrill || !s.drill?.bad) return;
          s.drill.bad.resolved = { how, at: new Date().toISOString(), ...extra };
          s.drill.history = [s.drill.bad, ...(s.drill.history ?? [])].slice(0, 20);
          s.drill.bad = undefined;
          saveState(s);
        };

        // Already handled by the chain? (A rejected batch is removed; the index is then free or reused.)
        const onChain = await rest.getBatch(id, idx).catch((e) => (isRestNotFound(e) ? null : Promise.reject(e)));
        const replaced = isDrill && onChain && norm(onChain.stateRoot) !== bad!.stateRoot;
        if (!onChain || replaced || String(onChain.status).toUpperCase().includes("REJECT")) {
          const upheld = (await fraudUpheldEvents(rest, id).catch(() => [])).filter((e) => Number(e.batchIndex) === idx).pop();
          const msg = upheld
            ? `Batch ${idx} is already rejected: fraud upheld in ${upheld.tx} (challenger ${upheld.challenger}, slashed ${upheld.slashed}).`
            : `Batch ${idx} with the drill root is no longer on chain: it was already rejected.`;
          report.push(msg);
          markResolved("already rejected", upheld ? { tx: upheld.tx, challenger: upheld.challenger } : {});
          return done({ alreadyRejected: true, upheld });
        }
        if (String(onChain.status).toUpperCase().includes("FINAL")) {
          throw new Error(`Batch ${idx} is already final: its challenge window closed, so the chain will not accept a fraud proof.`);
        }

        // 1. Rebuild the batch independently from chain (never from the operator's saved accounts).
        const ctx = await rebuildBatchContext(rest, id, idx);
        report.push(
          `Read batch ${idx} from chain: root 0x${normHex(onChain.stateRoot).slice(0, 16)}…, status ${onChain.status}.`,
          `Rebuilt its parent from ${ctx.parentBatches} earlier batch(es) and re-executed its ${ctx.entries.length} inbox entr${ctx.entries.length === 1 ? "y" : "ies"}: honest root 0x${bytesToHex(ctx.honest.stateRoot).slice(0, 16)}….`
        );
        if (isDrill && bytesToHex(ctx.accFrom) !== bad!.consumedAcc && bad!.consumedAcc) {
          report.push("Note: the inbox accumulator rebuilt from chain differs from the operator's saved one; using the chain's.");
        }

        // 2. Verify the proof locally, exactly as the chain will, BEFORE sending anything.
        const fraud = isFraud(id, ctx.claim, ctx.proof);
        report.push(`Local check of the fraud proof (${ctx.proof.length} bytes) with checkQledgerFraud: ${fraud ? "FRAUD" : "batch is honest"}.`);
        if (!fraud) throw new Error(`Batch ${idx} re-executes to the root it published: there is no fraud to prove, nothing sent.`);

        // 3. Challenge.
        const creator = (await rest.getRollup(id)).creator;
        const [before, bondBefore] = await Promise.all([
          rest.getBalance(w.address),
          rest.getSubmitterBond(id, creator).then((b) => b.amount).catch(() => "0"),
        ]);
        const res = await w.challengeBatch({ rollupId: id, batchIndex: BigInt(idx), proof: ctx.proof }, { fee: "auto" });
        const upheld = eventAttrs(res.events, "rdk_fraud_upheld");
        const rolled = eventAttrs(res.events, "rdk_inbox_rolled_back");
        const rec = record(s, "challenge", `Watchtower challenge of batch ${idx}: fraud proof re-executed by the chain`, res, {
          batchIndex: String(idx),
          proofBytes: ctx.proof.length,
          ...(upheld?.slashed ? { slashed: upheld.slashed } : {}),
          ...(upheld?.challenger_reward ? { challengerReward: upheld.challenger_reward } : {}),
          ...(upheld?.burned ? { burned: upheld.burned } : {}),
          watcher: w.address,
        });
        out.push(rec);

        const [after, bondAfter, batchAfter] = await Promise.all([
          rest.getBalance(w.address),
          rest.getSubmitterBond(id, creator).then((b) => b.amount).catch(() => "0"),
          rest
            .getBatch(id, idx)
            .then((b) => (norm(b.stateRoot) === bytesToHex(ctx.claim.stateRoot as Uint8Array) ? String(b.status) : "replaced"))
            .catch((e) => (isRestNotFound(e) ? "removed (rejected)" : "unknown")),
        ]);
        const result: ChallengeResult = {
          batchIndex: String(idx),
          tx: rec.hash,
          height: rec.height,
          watcher: w.address,
          proofBytes: ctx.proof.length,
          watcherBeforeUqor: before,
          watcherAfterUqor: after,
          operatorBondBeforeUqor: bondBefore,
          operatorBondAfterUqor: bondAfter,
          slashed: upheld?.slashed,
          challengerReward: upheld?.challenger_reward,
          burned: upheld?.burned,
          inboxRolledBackTo: rolled?.consumed_sequence,
          batchAfter,
          at: rec.at,
        };
        s.drill ??= { history: [], challenges: [] };
        s.drill.challenges = [result, ...(s.drill.challenges ?? [])].slice(0, 20);
        saveState(s);
        markResolved("challenged by Qorva's watchtower", { tx: rec.hash, challenger: w.address });

        report.push(
          `Challenge accepted: ${rec.hash}`,
          `Batch ${idx} is now ${batchAfter}${rolled?.consumed_sequence ? `; inbox rolled back to ${rolled.consumed_sequence}` : ""}.`,
          upheld
            ? `Operator bond slashed ${upheld.slashed}: ${upheld.burned} burned (${QLEDGER_SLASH_BURN_PERCENT}%), ${upheld.challenger_reward} to the watchtower.`
            : `Operator bond ${uqorToQor(bondBefore)} → ${uqorToQor(bondAfter)} QOR.`,
          `Watchtower balance ${uqorToQor(before)} → ${uqorToQor(after)} QOR.`,
          "The rolled-back entries will be settled by the next honest batch; top the submitter bond up (setup) before batching again."
        );
        return done({ challenge: result });
      }

      // ------------------------------------------------ drill: ML-KEM-1024
      case "kem-register": {
        const kem = ensureKem(s);
        const { client: tx } = await connect();
        s.addresses = { ...s.addresses, operator: tx.address };
        saveState(s);
        const targets: Array<{ who: string; seed: string; client: () => Promise<RdkTxClient> }> = [
          { who: "operator", seed: kem.operatorSeedHex, client: async () => (await connect()).client },
        ];
        if (isWatcherConfigured()) {
          targets.push({ who: "watchtower", seed: kem.watcherSeedHex, client: async () => (await connectWatcher()).client });
        } else {
          report.push("Watchtower not configured: registering the operator's key only (the manifest will have one recipient).");
        }
        for (const t of targets) {
          try {
            const c = await t.client();
            const { publicKey } = kemKeypairFromSeed(t.seed);
            const fp = kemFingerprintHex(publicKey);
            const existing = await rest.getKemKey(c.address).catch(() => undefined);
            if (existing && normHex(existing.publicKey) === bytesToHex(publicKey)) {
              report.push(`${t.who} ${c.address}: ML-KEM-1024 key ${fp.slice(0, 16)}… already registered at block ${existing.registeredHeight}.`);
              continue;
            }
            const res = await c.registerKemKey({ publicKey }, { fee: "auto" });
            out.push(
              record(s, "kem-register", `Register ${t.who}'s ML-KEM-1024 encapsulation key (fingerprint ${fp.slice(0, 16)}…)`, res, {
                address: c.address,
                fingerprint: fp,
                keyBytes: publicKey.length,
              })
            );
            report.push(`${t.who} ${c.address}: ML-KEM-1024 key ${fp.slice(0, 16)}… registered in ${res.transactionHash}.`);
          } catch (e) {
            // The operator's key is required; the watchtower's is a second recipient and may follow later.
            if (t.who === "operator") throw e;
            report.push(`watchtower key not registered (${e instanceof Error ? e.message : String(e)}); re-run kem-register once it is funded.`);
          }
        }
        if (!out.length && !report.some((l) => l.includes("already registered"))) {
          throw new Error(report.join(" ") || "No ML-KEM key was registered.");
        }
        return done();
      }

      case "sealed-post": {
        const kem = ensureKem(s);
        const { client: tx } = await connect();
        const rollup = await rest.getRollup(id);
        // Recipients come from the chain's KEM registry, not from local files.
        const candidates: Array<{ member: string; seed: string }> = [{ member: tx.address, seed: kem.operatorSeedHex }];
        const watcher = await watcherAddress();
        if (watcher) candidates.push({ member: watcher, seed: kem.watcherSeedHex });
        const recipients: Array<{ member: string; encapsulationKey: string }> = [];
        for (const c of candidates) {
          const k = await rest.getKemKey(c.member).catch(() => undefined);
          if (!k) {
            if (c.member === tx.address) throw new Error("The operator has no ML-KEM key on chain yet: run kem-register first.");
            report.push(`Watchtower ${c.member} has no ML-KEM key on chain; sealing to the operator only.`);
            continue;
          }
          if (normHex(k.publicKey) !== bytesToHex(kemKeypairFromSeed(c.seed).publicKey)) {
            throw new Error(`The ML-KEM key registered for ${c.member} is not the one in this node's state: re-run kem-register.`);
          }
          recipients.push({ member: c.member, encapsulationKey: normHex(k.publicKey) });
        }

        // The manifest: what this rollup settled, sealed so only the registered recipients can read it.
        const batches = [...(await rest.listBatches(id))].sort((a, b) => b.batchIndex - a.batchIndex);
        const manifest = {
          schema: "qorva.sealed-manifest/v1",
          chainId: CHAIN_ID,
          rollupId: id,
          sealedAt: new Date().toISOString(),
          sealedBy: tx.address,
          recipients: recipients.map((r) => ({ member: r.member, kemFingerprint: kemFingerprintHex(r.encapsulationKey) })),
          latestBatch: batches[0]
            ? {
                index: batches[0].batchIndex,
                stateRoot: `0x${normHex(batches[0].stateRoot)}`,
                status: batches[0].status,
                txCount: batches[0].txCount,
                inboxEnd: batches[0].inboxEnd,
              }
            : null,
          batches: batches.slice(0, 5).map((b) => ({ index: b.batchIndex, stateRoot: `0x${normHex(b.stateRoot)}`, status: b.status })),
          l1Txs: s.log
            .filter((r) => r.ok)
            .slice(0, 12)
            .map((r) => ({ action: r.action, hash: r.hash, height: r.height })),
        };
        // NB: sealEnvelope reads a string plaintext as hex, so the JSON goes in as UTF-8 bytes.
        let plaintext = new TextEncoder().encode(JSON.stringify(manifest));
        let envelope = sealEnvelope({ chainId: CHAIN_ID, rollupId: id, epoch: rollup.membersEpoch ?? 0, recipients, plaintext });
        while (envelope.length > QLEDGER_MAX_POST_BYTES && manifest.l1Txs.length > 0) {
          manifest.l1Txs.pop();
          plaintext = new TextEncoder().encode(JSON.stringify(manifest));
          envelope = sealEnvelope({ chainId: CHAIN_ID, rollupId: id, epoch: rollup.membersEpoch ?? 0, recipients, plaintext });
        }
        if (envelope.length > QLEDGER_MAX_POST_BYTES) throw new Error(`Envelope is ${envelope.length} bytes, over the ${QLEDGER_MAX_POST_BYTES}-byte post limit.`);
        // Self-test before paying for it: the operator's key opens it.
        const check = openEnvelope({ envelope, chainId: CHAIN_ID, rollupId: id, member: tx.address, decapsulationKey: kem.operatorSeedHex });
        if (sha256Hex(check) !== sha256Hex(plaintext)) throw new Error("Envelope self-test failed; not posting.");

        /*
         * Safe on a qledger-v1 rollup: the post goes into the same based inbox as L2
         * transactions, but executeQledger (SDK src/qledger/exec.ts, the same rules the
         * chain re-executes in a fraud proof) treats any entry that is not a deposit and
         * does not decode + verify as an ML-DSA-44 qledger tx as a no-op (`continue`).
         * An envelope starts with the magic "QPRV", never the qledger tx header (version 1,
         * scheme ML-DSA-44), so it changes no balance, nonce or withdrawal: the next
         * batch simply consumes it (txCount + 1) with an unchanged state root. Covered by
         * tests/watchtower-drills.test.ts ("is a no-op entry for qledger-v1 execution").
         * It is ≤ QLEDGER_MAX_POST_BYTES (6 KiB) and pays posted_data_fee_per_byte.
         */
        const res = await tx.postRollupData({ rollupId: id, data: envelope }, { fee: "auto" });
        const posted = eventAttrs(res.events, "rdk_data_posted");
        const rec = record(
          s,
          "sealed-post",
          `ML-KEM-1024 sealed batch manifest posted to ${id} (${recipients.length} recipient${recipients.length === 1 ? "" : "s"}, ${envelope.length} bytes)`,
          res,
          {
            bytes: envelope.length,
            recipients: recipients.length,
            plaintextSha256: sha256Hex(plaintext),
            ...(posted?.sequence ? { sequence: posted.sequence } : {}),
          }
        );
        out.push(rec);
        const post: SealedPost = {
          tx: rec.hash,
          height: rec.height,
          sequence: posted?.sequence ?? null,
          bytes: envelope.length,
          plaintextSha256: sha256Hex(plaintext),
          envelopeSha256: sha256Hex(envelope),
          members: recipients.map((r) => r.member),
          epoch: Number(rollup.membersEpoch ?? 0),
          at: rec.at,
          summary: manifest.latestBatch
            ? `manifest of batch ${manifest.latestBatch.index} (root ${manifest.latestBatch.stateRoot.slice(0, 18)}…), ${manifest.l1Txs.length} tx hashes`
            : `manifest (no batch yet), ${manifest.l1Txs.length} tx hashes`,
        };
        s.kem!.posts = [post, ...(s.kem!.posts ?? [])].slice(0, 20);
        saveState(s);
        report.push(
          `Sealed ${plaintext.length} bytes of manifest to ${recipients.map((r) => r.member).join(", ")} and posted it: ${rec.hash}.`,
          "qledger-v1 executes it as a no-op entry; the next batch consumes it with an unchanged root."
        );
        return done({ post });
      }

      case "kem-open": {
        // Read-only: fetch the envelope back from the chain and open it as a recipient.
        const kem = s.kem;
        const post = input.postTx ? kem?.posts.find((p) => p.tx === input.postTx) : kem?.posts[0];
        if (!post || !kem?.operatorSeedHex) throw new Error("No sealed post yet: run sealed-post first.");
        const got = await fetchPostedPayload(rest, post.tx, id);
        report.push(`Fetched ${got.payload.length} bytes posted in ${post.tx} (block ${got.height}); the chain's data hash matches.`);
        const env = parseEnvelope(got.payload);
        report.push(
          `Envelope: epoch ${env.epoch}, ${env.entries.length} recipient entr${env.entries.length === 1 ? "y" : "ies"}: ` +
            env.entries.map((e) => `${e.member} (key ${bytesToHex(e.fingerprint).slice(0, 12)}…)`).join(", ")
        );
        const seeds: Record<string, string | undefined> = {
          [post.members[0]]: kem.operatorSeedHex,
          ...(post.members[1] ? { [post.members[1]]: kem.watcherSeedHex } : {}),
        };
        const opened: Array<{ member: string; ok: boolean }> = [];
        let plaintext: Uint8Array | null = null;
        for (const m of post.members) {
          const seed = seeds[m];
          if (!seed) continue;
          const pt = openEnvelope({ envelope: got.payload, chainId: CHAIN_ID, rollupId: id, member: m, decapsulationKey: seed });
          const ok = sha256Hex(pt) === post.plaintextSha256;
          opened.push({ member: m, ok });
          plaintext ??= pt;
          report.push(`Opened as ${m} with its ML-KEM-1024 secret: plaintext SHA-256 ${ok ? "matches" : "DOES NOT match"} the one sealed.`);
        }
        // Negative controls: a key that is not a recipient's opens nothing.
        let strangerRefused = false;
        try {
          openEnvelope({ envelope: got.payload, chainId: CHAIN_ID, rollupId: id, member: post.members[0], decapsulationKey: randomBytes(64) });
        } catch {
          strangerRefused = true;
        }
        report.push(`Opened with a fresh, unregistered ML-KEM key: ${strangerRefused ? "refused (as it must be)" : "OPENED — this should never happen"}.`);
        const allOk = opened.length > 0 && opened.every((o) => o.ok) && strangerRefused;
        post.opened = { at: new Date().toISOString(), ok: allOk, note: `${opened.length} recipient(s) opened; stranger refused: ${strangerRefused}` };
        saveState(s);
        let manifest: unknown = null;
        try {
          manifest = plaintext ? JSON.parse(new TextDecoder().decode(plaintext)) : null;
        } catch {
          manifest = null;
        }
        return done({ ok: allOk, opened, strangerRefused, manifest, post });
      }
    }
    throw new Error(`Unknown action ${String(input.action)}.`);
  });
}

/**
 * Write the public copy of the state: every seed replaced by the public value derived from it.
 * This is the only state file a public deployment should hold (npm run qorva:public-state).
 */
export function writePublicState(): { file: string; removed: string[] } {
  const s = loadState();
  if (s.publicCopy) throw new Error("Only the public copy is present; run this where the full state lives.");
  const removed: string[] = [];
  const pub: State = {
    ...s,
    l2: s.l2.map((k) => {
      if (k.seedHex) removed.push(`l2.${k.label}.seedHex`);
      return { label: k.label, accountIdHex: `0x${accountIdOf(k)}` };
    }),
    kem: s.kem && {
      posts: s.kem.posts,
      operatorFingerprint: s.kem.operatorSeedHex ? kemFingerprintHex(kemKeypairFromSeed(s.kem.operatorSeedHex).publicKey) : s.kem.operatorFingerprint,
      watcherFingerprint: s.kem.watcherSeedHex ? kemFingerprintHex(kemKeypairFromSeed(s.kem.watcherSeedHex).publicKey) : s.kem.watcherFingerprint,
    },
  };
  if (s.kem?.operatorSeedHex) removed.push("kem.operatorSeedHex");
  if (s.kem?.watcherSeedHex) removed.push("kem.watcherSeedHex");
  const text = JSON.stringify(pub, null, 2);
  if (/seedHex|mnemonic|privateKey/i.test(text)) throw new Error("Refusing to write: secret-looking field left in the public copy.");
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(publicStateFile(s.rollupId), text, { mode: 0o644 });
  return { file: publicStateFile(s.rollupId), removed };
}
