/**
 * PQC hygiene score — an evidence-backed grade of a QoreChain rollup's post-quantum posture.
 *
 * Every point is earned by an on-chain fact read live from qorechain-diana (REST, `eth_call`, or a
 * settlement receipt re-verified against chain state). Each check returns
 *   pass     full weight
 *   partial  weight × measured ratio (ratio-type checks only: coverage, share of hybrid-signed txs, …)
 *   fail     0
 *   unknown  0 — the fact could not be read (error shown); never scored as a fail, never guessed
 *
 * Weights (sum 100) and why:
 *
 *   IDENTITY — FIPS 204 (ML-DSA)
 *   15  mldsa87-key        Creator has an ML-DSA-87 (Dilithium-5, NIST cat. 5) key in x/pqc, 2,592-byte public key.
 *                          QoreChain requires the layer creator's registered PQC key to sign every state anchor.
 *   10  possession         0x0A02 pqcKeyStatus says possessionProven: the key was registered with
 *                          MsgRegisterPQCKeyV2's proof of possession (rogue-key defence; FIPS 204 gives no
 *                          binding between a public key and an account on its own).
 *   10  hybrid-settlement  The rollup's latest settlement txs carry the PQCHybridSignature extension and the
 *                          chain emitted pqc_hybrid_verify=verified (secp256k1 + ML-DSA-87; a quantum attacker
 *                          who breaks ECDSA still cannot forge them).
 *
 *   SETTLEMENT — QoreChain x/multilayer anchoring
 *   20  anchor-coverage    Share of settled batches whose state root has an x/multilayer anchor at
 *                          layer_height = batch index with the same root. An unanchored batch has no
 *                          post-quantum signature binding its root to the Main Chain.
 *   15  receipt            Settlement receipts for sampled anchored batches re-verify against live chain state
 *                          (SDK verifySettlementReceipt, mode "chain": layer binding, batch root, anchor on chain,
 *                          creator key from chain, ML-DSA-87 signature). The latest one is also checked by the
 *                          chain's own 0x0A01 pqcVerify precompile.
 *    5  sign-bytes-v2      Anchors were signed over the v2 canonical message (length-prefixed, chain-id bound),
 *                          not v1 (which is valid on every chain → cross-chain replay).
 *
 *   CONFIDENTIALITY — FIPS 203 (ML-KEM)
 *    5  mlkem-key          Creator published an ML-KEM-1024 encapsulation key (algorithm id 2, 1,568 bytes) in
 *                          x/pqc's KEM registry — what encapsulated (private) rollups and QoreSeal require.
 *
 *   SOUNDNESS — does settlement security rest on quantum-breakable crypto?
 *   12  pq-settlement      qledger-v1 + based sequencing + fraud proofs: anyone re-executes the L1 inbox and the
 *                          proof is hash-based (SHAKE-256), so only Grover applies. A Groth16 (BLS12-381 pairing)
 *                          snark is broken by Shor; an opaque custom VM cannot be re-executed at all.
 *    8  replay             Qorva Replay re-executes the rollup from its L1 inbox and reproduces the settled
 *                          state roots (src/lib/replay-engine.ts). A Network Health replay younger than 30 min
 *                          (.qorva/health.json) is reused; otherwise the first 200 batches are replayed here.
 *
 * Grade: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, F below.
 *
 * Candidate checks considered and dropped: none dropped outright. Notes:
 * - 0x0A02's 4th return word (possessionProven) is not in @qorechain/evm 0.14's IQORE_PQC_ABI (3 outputs),
 *   so the call is encoded/decoded here with an extended ABI. The repo's sentinel engine uses
 *   @qorechain/evm's `pqcKeyStatus`, which drops that word, so it cannot be reused for this check.
 * - Layers whose full anchor list exceeds the node's 10 MiB gRPC limit (e.g. sealed-scouts-1) cannot be read
 *   through RestClient.getAnchors; coverage then falls back to the tx index count of state_anchored events and
 *   the receipt check to the SDK's own algorithm on the latest anchor (both labelled in evidence).
 */
import {
  createRdkClient,
  buildSettlementReceipt,
  verifySettlementReceipt,
  anchorSignBytesVersionFor,
  anchorSignBytesV2,
  pqcVerify,
  bech32ToHex,
  bytesToHex,
  hexToBytes,
  decodeWireBytes,
  ENCAPSULATION_KEY_SIZE,
  ML_KEM_1024_ALGORITHM_ID,
  NETWORKS,
  type AnchorView,
  type BatchView,
  type FetchLike,
  type RdkClient,
  type RollupView,
} from "@qorechain/rdk";
import { PRECOMPILE_ADDRESSES, IQORE_PQC_ABI } from "@qorechain/evm";
import { decodeAbiParameters, encodeFunctionData, type Hex } from "viem";
import { promises as fs } from "node:fs";
import path from "node:path";

/* ------------------------------------------------------------------------ */
/* Types                                                                    */
/* ------------------------------------------------------------------------ */

export type CheckStatus = "pass" | "partial" | "fail" | "unknown";

export interface Evidence {
  kind: "rest" | "eth_call" | "receipt";
  /** Short caption for the UI. */
  label: string;
  /** REST: the exact URL that was read. Receipt: the REST URLs the verifier re-read. */
  url?: string;
  urls?: string[];
  /** eth_call: exactly what was sent. */
  call?: { rpc: string; to: string; data: Hex };
  /** eth_call: the raw return data. */
  raw?: Hex;
  /** The decoded / relevant part of the response. */
  value: unknown;
}

export interface HygieneCheck {
  id: CheckId;
  label: string;
  group: "identity" | "settlement" | "confidentiality" | "soundness";
  weight: number;
  earned: number;
  status: CheckStatus;
  /** For ratio checks: measured share in [0, 1]. */
  ratio?: number;
  evidence: Evidence;
  extra?: Evidence[];
  why: string;
  error?: string;
}

export interface HygieneResult {
  rollupId: string;
  creator: string;
  executionVm: string;
  status: string;
  score: number;
  grade: Grade;
  /** Points that could not be measured (sum of unknown checks' weights). */
  unmeasured: number;
  checks: HygieneCheck[];
  measuredAt: string;
  ms: number;
  /** True when served from a cache entry older than the TTL while a refresh runs. */
  stale?: boolean;
}

export type Grade = "A" | "B" | "C" | "D" | "F";

export const CHECKS = [
  { id: "mldsa87-key", label: "Creator ML-DSA-87 key registered", group: "identity", weight: 15 },
  { id: "possession", label: "Key possession proven (0x0A02)", group: "identity", weight: 10 },
  { id: "hybrid-settlement", label: "Settlement txs hybrid-signed", group: "identity", weight: 10 },
  { id: "anchor-coverage", label: "Batches anchored to Main Chain", group: "settlement", weight: 20 },
  { id: "receipt", label: "Settlement receipts verify", group: "settlement", weight: 15 },
  { id: "sign-bytes-v2", label: "Anchors use v2 sign bytes", group: "settlement", weight: 5 },
  { id: "mlkem-key", label: "Creator ML-KEM-1024 key", group: "confidentiality", weight: 5 },
  { id: "pq-settlement", label: "Settlement is PQ-sound & re-executable", group: "soundness", weight: 12 },
  { id: "replay", label: "Replay reproduces state roots", group: "soundness", weight: 8 },
] as const;

export type CheckId = (typeof CHECKS)[number]["id"];
const META = Object.fromEntries(CHECKS.map((c) => [c.id, c])) as Record<CheckId, (typeof CHECKS)[number]>;

/* ------------------------------------------------------------------------ */
/* Constants                                                                */
/* ------------------------------------------------------------------------ */

export const HYGIENE_ENDPOINTS = {
  rest: NETWORKS.testnet.endpoints.rest,
  evmRpc: NETWORKS.testnet.endpoints.evmRpc ?? "https://evm-testnet.qore.host",
  chainId: NETWORKS.testnet.chainId,
} as const;

/** FIPS 204 ML-DSA-87 public key size in bytes. */
export const ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
const HYBRID_EXT_TYPE = "/qorechain.pqc.v1.PQCHybridSignature";
const TTL_MS = 10 * 60_000;
const CONCURRENCY = 3;
const REPLAY_TIMEOUT_MS = 60_000;
const REPLAY_MAX_BATCHES = 200;
const TX_SAMPLE = 10;
const CACHE_FILE = path.join(process.cwd(), ".qorva", "pqc-hygiene.json");
/** Network Health's persisted replay board (src/lib/network-health.ts), read-only, if present. */
const HEALTH_FILE = path.join(process.cwd(), ".qorva", "health.json");
const HEALTH_MAX_AGE_MS = 30 * 60_000;

/**
 * IQorePQC.pqcKeyStatus as the chain serves it: four return words. @qorechain/evm 0.14's
 * IQORE_PQC_ABI declares only the first three, so the 4th (possessionProven) is added here.
 */
export const PQC_KEY_STATUS_ABI = [
  {
    type: "function",
    name: "pqcKeyStatus",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "registered", type: "bool" },
      { name: "algorithmId", type: "uint8" },
      { name: "pubkey", type: "bytes" },
      { name: "possessionProven", type: "bool" },
    ],
  },
] as const;

/* ------------------------------------------------------------------------ */
/* Pure helpers (unit-tested)                                               */
/* ------------------------------------------------------------------------ */

export function encodePqcKeyStatusCall(evmAddress: Hex): Hex {
  return encodeFunctionData({ abi: PQC_KEY_STATUS_ABI, functionName: "pqcKeyStatus", args: [evmAddress] });
}

export interface DecodedKeyStatus {
  registered: boolean;
  algorithmId: number;
  pubkeyBytes: number;
  pubkeyPrefix: string;
  /** `undefined` when the node returned only three words (older ABI). */
  possessionProven: boolean | undefined;
}

/** Decode a raw 0x0A02 pqcKeyStatus return. Accepts the 4-word form, and the legacy 3-word form. */
export function decodePqcKeyStatus(raw: Hex): DecodedKeyStatus {
  const words = (raw.length - 2) / 64;
  if (raw === "0x" || words < 3) throw new Error(`0x0A02 returned ${raw === "0x" ? "no data" : `${words} words`}`);
  // A 4-word head has the bytes offset at 0x80; the legacy 3-word head at 0x60.
  const offset = Number.parseInt(raw.slice(2 + 64 * 2, 2 + 64 * 3), 16);
  if (offset === 0x80) {
    const [registered, algorithmId, pubkey, possessionProven] = decodeAbiParameters(
      PQC_KEY_STATUS_ABI[0].outputs,
      raw
    );
    return {
      registered,
      algorithmId,
      pubkeyBytes: (pubkey.length - 2) / 2,
      pubkeyPrefix: pubkey.slice(0, 18),
      possessionProven,
    };
  }
  const [registered, algorithmId, pubkey] = decodeAbiParameters(IQORE_PQC_ABI[1].outputs, raw);
  return {
    registered,
    algorithmId,
    pubkeyBytes: (pubkey.length - 2) / 2,
    pubkeyPrefix: pubkey.slice(0, 18),
    possessionProven: undefined,
  };
}

export function gradeFor(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

/** Points a check earns: full weight on pass, weight × ratio on partial, nothing otherwise. */
export function earnedFor(weight: number, status: CheckStatus, ratio?: number): number {
  if (status === "pass") return weight;
  if (status === "partial") return Math.round(weight * Math.min(1, Math.max(0, ratio ?? 0)) * 10) / 10;
  return 0;
}

/** Status for a measured share: 1 → pass, (0,1) → partial, 0 → fail. */
export function statusForRatio(ratio: number): CheckStatus {
  if (ratio >= 1) return "pass";
  if (ratio > 0) return "partial";
  return "fail";
}

export function aggregate(checks: Pick<HygieneCheck, "weight" | "earned" | "status">[]) {
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const earned = checks.reduce((s, c) => s + c.earned, 0);
  const unmeasured = checks.filter((c) => c.status === "unknown").reduce((s, c) => s + c.weight, 0);
  // Floor, so 100 means every check passed in full (99.8 from one unanchored batch stays 99).
  const score = total > 0 ? Math.floor((earned / total) * 100 + 1e-9) : 0;
  return { score, grade: gradeFor(score), unmeasured };
}

function check(
  id: CheckId,
  status: CheckStatus,
  evidence: Evidence,
  why: string,
  more: { ratio?: number; extra?: Evidence[]; error?: string } = {}
): HygieneCheck {
  const m = META[id];
  return {
    id,
    label: m.label,
    group: m.group,
    weight: m.weight,
    earned: earnedFor(m.weight, status, more.ratio),
    status,
    ...(more.ratio !== undefined ? { ratio: more.ratio } : {}),
    evidence,
    ...(more.extra?.length ? { extra: more.extra } : {}),
    why,
    ...(more.error ? { error: more.error } : {}),
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 400);
const hexOf = (wire: string) => (wire ? bytesToHex(decodeWireBytes(wire)) : "");
const pct = (r: number) => `${(r * 100).toFixed(r === 1 || r === 0 ? 0 : 1)}%`;

/* ------------------------------------------------------------------------ */
/* I/O: a per-run memoising fetch, raw REST, raw eth_call                   */
/* ------------------------------------------------------------------------ */

type Cached = { ok: boolean; status: number; statusText: string; body: unknown };

/** One scoring run shares every GET (the SDK re-reads anchors on each receipt build/verify). */
function memoFetch(): FetchLike {
  const memo = new Map<string, Promise<Cached>>();
  return (url, init) => {
    const method = init?.method ?? "GET";
    const key = method === "GET" ? url : "";
    let p = key ? memo.get(key) : undefined;
    if (!p) {
      p = fetch(url, {
        method,
        headers: init?.headers,
        body: init?.body,
        signal: AbortSignal.timeout(30_000),
      }).then(async (r) => ({
        ok: r.ok,
        status: r.status,
        statusText: r.statusText,
        body: await r.json().catch(() => null),
      }));
      if (key) memo.set(key, p);
    }
    return p.then((c) => ({ ok: c.ok, status: c.status, statusText: c.statusText, json: async () => c.body }));
  };
}

async function restJson<T = Record<string, unknown>>(f: FetchLike, pathAndQuery: string) {
  const url = `${HYGIENE_ENDPOINTS.rest}${pathAndQuery}`;
  const r = await f(url);
  const body = (await r.json()) as T & { message?: string };
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} from ${url}: ${body?.message ?? r.statusText}`), { url });
  return { url, body };
}

async function ethCall(to: Hex, data: Hex): Promise<Hex> {
  const r = await fetch(HYGIENE_ENDPOINTS.evmRpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    signal: AbortSignal.timeout(30_000),
  });
  const j = (await r.json()) as { result?: Hex; error?: { message?: string } };
  if (j.error || !j.result) throw new Error(`eth_call ${to}: ${j.error?.message ?? `HTTP ${r.status}`}`);
  return j.result;
}

const txSearchPath = (query: string, limit: number) =>
  `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(query)}&limit=${limit}&order_by=ORDER_BY_DESC`;

type TxResp = {
  txhash: string;
  height: string;
  code: number;
  tx?: { body?: { messages?: Array<{ "@type"?: string }>; extension_options?: Array<{ "@type"?: string; algorithm_id?: number }> } };
  events?: Array<{ type: string; attributes?: Array<{ key: string; value?: string }> }>;
};

/* ------------------------------------------------------------------------ */
/* Checks                                                                   */
/* ------------------------------------------------------------------------ */

type PqcAccountRaw = {
  found?: boolean;
  account?: {
    address: string;
    public_key?: string | null;
    algorithm_id?: number;
    algorithm_name?: string;
    key_type?: string;
    created_at_height?: string;
    possession_proven?: boolean;
  } | null;
};

async function checkMldsaKey(f: FetchLike, creator: string) {
  const path_ = `/qorechain/pqc/v1/account/${encodeURIComponent(creator)}`;
  try {
    const { url, body } = await restJson<PqcAccountRaw>(f, path_);
    const a = body.account;
    const pkBytes = a?.public_key ? Buffer.from(a.public_key, "base64").length : 0;
    const value = {
      found: body.found ?? false,
      algorithmName: a?.algorithm_name ?? null,
      algorithmId: a?.algorithm_id ?? null,
      publicKeyBytes: pkBytes,
      keyType: a?.key_type ?? null,
      createdAtHeight: a?.created_at_height ?? null,
      possessionProven: a?.possession_proven ?? null,
    };
    const ev: Evidence = { kind: "rest", label: "x/pqc account", url, value };
    const isMldsa87 = /^(dilithium5|ml-?dsa-?87)$/i.test(a?.algorithm_name ?? "");
    if (!body.found || !a) {
      return { c: check("mldsa87-key", "fail", ev, `No post-quantum key is registered for ${creator}: its anchors cannot be PQC-signed.`), account: body };
    }
    if (isMldsa87 && pkBytes === ML_DSA_87_PUBLIC_KEY_BYTES) {
      return {
        c: check("mldsa87-key", "pass", ev, `${a.algorithm_name} (ML-DSA-87, FIPS 204 category 5) key of ${pkBytes} bytes, registered at height ${a.created_at_height ?? "?"}${a.key_type ? `, key type ${a.key_type}` : ""}.`),
        account: body,
      };
    }
    return {
      c: check("mldsa87-key", "fail", ev, `Registered key is ${a.algorithm_name ?? "unknown"} with a ${pkBytes}-byte public key, not ML-DSA-87 (${ML_DSA_87_PUBLIC_KEY_BYTES} bytes).`),
      account: body,
    };
  } catch (e) {
    const url = `${HYGIENE_ENDPOINTS.rest}${path_}`;
    return { c: check("mldsa87-key", "unknown", { kind: "rest", label: "x/pqc account", url, value: null }, "The x/pqc account could not be read.", { error: errMsg(e) }), account: null };
  }
}

async function checkPossession(creator: string, account: PqcAccountRaw | null) {
  const to = PRECOMPILE_ADDRESSES.pqcKeyStatus as Hex;
  let evm: Hex;
  try {
    evm = bech32ToHex(creator) as Hex;
  } catch (e) {
    return check("possession", "unknown", { kind: "eth_call", label: "0x0A02 pqcKeyStatus", value: null }, "Creator address could not be converted to an EVM address.", { error: errMsg(e) });
  }
  const data = encodePqcKeyStatusCall(evm);
  const call = { rpc: HYGIENE_ENDPOINTS.evmRpc, to, data };
  const restCross: Evidence | undefined =
    account?.account != null
      ? {
          kind: "rest",
          label: "cross-check: x/pqc account possession_proven",
          url: `${HYGIENE_ENDPOINTS.rest}/qorechain/pqc/v1/account/${creator}`,
          value: { possession_proven: account.account.possession_proven ?? null },
        }
      : undefined;
  try {
    const raw = await ethCall(to, data);
    const d = decodePqcKeyStatus(raw);
    const ev: Evidence = {
      kind: "eth_call",
      label: "0x0A02 pqcKeyStatus(address)",
      call,
      raw,
      value: { account: evm, ...d },
    };
    const extra = restCross ? [restCross] : [];
    const restSays = account?.account?.possession_proven;
    const disagree = restSays !== undefined && d.possessionProven !== undefined && restSays !== d.possessionProven;
    const note = disagree ? ` Note: x/pqc REST reports possession_proven=${restSays}, which disagrees.` : "";
    if (d.possessionProven === undefined) {
      return check("possession", "unknown", ev, "0x0A02 returned the legacy 3-word form without possessionProven." + note, { extra });
    }
    if (!d.registered) return check("possession", "fail", ev, "0x0A02 reports no registered key for the creator." + note, { extra });
    if (d.possessionProven) {
      return check("possession", "pass", ev, `0x0A02 returns registered=true, algorithmId=${d.algorithmId}, a ${d.pubkeyBytes}-byte key and possessionProven=true: the key was bound to the account with a proof of possession.${note}`, { extra });
    }
    return check("possession", "fail", ev, "Key is registered without a proof of possession (legacy MsgRegisterPQCKey). Re-register with MsgRegisterPQCKeyV2." + note, { extra });
  } catch (e) {
    return check("possession", "unknown", { kind: "eth_call", label: "0x0A02 pqcKeyStatus(address)", call, value: null }, "The 0x0A02 precompile call failed.", { error: errMsg(e), extra: restCross ? [restCross] : [] });
  }
}

function summariseTx(t: TxResp) {
  const ext = t.tx?.body?.extension_options ?? [];
  const hybridExt = ext.find((e) => e["@type"] === HYBRID_EXT_TYPE);
  const hv = (t.events ?? []).find((e) => e.type === "pqc_hybrid_verify");
  const attr = (k: string) => hv?.attributes?.find((a) => a.key === k)?.value;
  return {
    txhash: t.txhash,
    height: Number(t.height),
    hybridExtension: !!hybridExt,
    pqcAlgorithmId: hybridExt?.algorithm_id ?? null,
    hybridVerify: attr("status") ?? null,
    signer: attr("address") ?? null,
    ok: !!hybridExt && attr("status") === "verified",
  };
}

async function checkHybrid(f: FetchLike, rollupId: string, creator: string) {
  const isEvm = (t: TxResp) => (t.tx?.body?.messages ?? []).some((m) => m["@type"] === "/ethermint.evm.v1.MsgEthereumTx" || (m["@type"] ?? "").endsWith(".MsgEthereumTx"));
  const isSubmit = (t: TxResp) => (t.tx?.body?.messages ?? []).some((m) => m["@type"] === "/qorechain.rdk.v1.MsgSubmitBatch");
  // Optimistic batches emit batch_submitted; zk batches finalize in the same tx and emit batch_finalized.
  const queries = [
    { q: `batch_submitted.rollup_id='${rollupId}'`, scope: "settlement (MsgSubmitBatch) txs", keep: isSubmit },
    { q: `batch_finalized.rollup_id='${rollupId}'`, scope: "settlement (MsgSubmitBatch) txs", keep: isSubmit },
    // EVM txs (MsgEthereumTx) cannot carry Cosmos tx extensions; they run inside a window opened by a
    // hybrid-signed MsgOpenEVMWindow, so they are left out rather than counted as secp256k1-only.
    { q: `message.sender='${creator}'`, scope: "creator-signed Cosmos txs (rollup has no settlement txs yet; EVM txs excluded)", keep: (t: TxResp) => !isEvm(t) },
  ];
  let lastErr: unknown;
  for (const { q, scope, keep } of queries) {
    try {
      const { url, body } = await restJson<{ tx_responses?: TxResp[]; total?: string }>(f, txSearchPath(q, TX_SAMPLE * 3));
      const txs = (body.tx_responses ?? []).filter((t) => t.code === 0 && keep(t)).slice(0, TX_SAMPLE).map(summariseTx);
      if (!txs.length) continue;
      const good = txs.filter((t) => t.ok).length;
      const ratio = good / txs.length;
      const ev: Evidence = {
        kind: "rest",
        label: `latest ${txs.length} ${scope}`,
        url,
        value: { total: Number(body.total ?? txs.length), sampled: txs.length, hybridVerified: good, txs },
      };
      const why =
        ratio === 1
          ? `All ${txs.length} latest ${scope} carry ${HYBRID_EXT_TYPE} and the chain emitted pqc_hybrid_verify status=verified.`
          : `${good} of ${txs.length} latest ${scope} are hybrid-signed and verified; the rest rely on secp256k1 alone.`;
      return check("hybrid-settlement", statusForRatio(ratio), ev, why, { ratio });
    } catch (e) {
      lastErr = e;
    }
  }
  return check(
    "hybrid-settlement",
    "unknown",
    { kind: "rest", label: "tx index", url: `${HYGIENE_ENDPOINTS.rest}${txSearchPath(queries[0].q, TX_SAMPLE)}`, value: null },
    lastErr ? "The tx index could not be searched." : "No settlement or creator transactions found in the tx index.",
    lastErr ? { error: errMsg(lastErr) } : {}
  );
}

async function checkKem(f: FetchLike, creator: string, rollup: RollupView) {
  const path_ = `/qorechain/pqc/v1/kem/${encodeURIComponent(creator)}`;
  const priv = rollup.privacy === "encapsulated";
  try {
    const { url, body } = await restJson<{ found?: boolean; key?: { algorithm_id?: number; algorithm_name?: string; public_key?: string; registered_height?: string } | null }>(f, path_);
    const k = body.key;
    const bytes = k?.public_key ? Buffer.from(k.public_key, "base64").length : 0;
    const ev: Evidence = {
      kind: "rest",
      label: "x/pqc KEM registry",
      url,
      value: { found: body.found ?? false, algorithmName: k?.algorithm_name ?? null, algorithmId: k?.algorithm_id ?? null, encapsulationKeyBytes: bytes, registeredHeight: k?.registered_height ?? null },
    };
    if (!body.found || !k) {
      return check("mlkem-key", "fail", ev, `No ML-KEM-1024 encapsulation key is published, so nobody can seal data to the creator${priv ? " — and this is a private (encapsulated) rollup" : ""}.`);
    }
    if (k.algorithm_id === ML_KEM_1024_ALGORITHM_ID && bytes === ENCAPSULATION_KEY_SIZE) {
      return check("mlkem-key", "pass", ev, `${k.algorithm_name} (ML-KEM-1024, FIPS 203) encapsulation key of ${bytes} bytes, registered at height ${k.registered_height}.`);
    }
    return check("mlkem-key", "fail", ev, `Published KEM key is algorithm ${k.algorithm_id} with ${bytes} bytes, not ML-KEM-1024 (id ${ML_KEM_1024_ALGORITHM_ID}, ${ENCAPSULATION_KEY_SIZE} bytes).`);
  } catch (e) {
    return check("mlkem-key", "unknown", { kind: "rest", label: "x/pqc KEM registry", url: `${HYGIENE_ENDPOINTS.rest}${path_}`, value: null }, "The KEM registry could not be read.", { error: errMsg(e) });
  }
}

function checkPqSettlement(rollup: RollupView) {
  const url = `${HYGIENE_ENDPOINTS.rest}/qorechain/rdk/v1/rollup/${encodeURIComponent(rollup.rollupId)}`;
  const value = {
    executionVm: rollup.executionVm || null,
    sequencing: rollup.sequencing || null,
    proofSystem: rollup.proofSystem ?? null,
    settlementMode: rollup.settlementMode,
    vmType: rollup.vmType,
    privacy: rollup.privacy || null,
  };
  const ev: Evidence = { kind: "rest", label: "x/rdk rollup config", url, value };
  if (rollup.executionVm === "qledger-v1" && rollup.sequencing === "based" && rollup.proofSystem === "fraud") {
    return check("pq-settlement", "pass", ev, "qledger-v1 with based sequencing and fraud proofs: anyone can re-execute the L1 inbox, and a fraud proof needs only hashes (SHAKE-256), which Shor does not break.");
  }
  if (rollup.proofSystem === "snark") {
    return check("pq-settlement", "fail", ev, "Batches settle on a Groth16 snark over BLS12-381. Pairing-based proofs are forgeable by a quantum adversary (Shor), so settlement security is not post-quantum.");
  }
  if (rollup.proofSystem === "stark") {
    return check("pq-settlement", "fail", ev, "stark proofs are paused on QoreChain (v3.2.8); batches cannot settle with them.");
  }
  return check("pq-settlement", "fail", ev, `Execution VM is ${rollup.executionVm || `custom (${rollup.vmType})`} with ${rollup.sequencing || "the rollup's own"} sequencing and proof system ${rollup.proofSystem ?? "none"}: no one but the sequencer can re-execute it.`);
}

type AnchorRead =
  | { ok: true; anchors: AnchorView[]; url: string }
  | { ok: false; url: string; error: string };

async function readAnchors(client: RdkClient, layerId: string): Promise<AnchorRead> {
  const url = `${HYGIENE_ENDPOINTS.rest}/qorechain/multilayer/v1/anchors/${encodeURIComponent(layerId)}`;
  try {
    return { ok: true, anchors: await client.rest.getAnchors(layerId), url };
  } catch (e) {
    return { ok: false, url, error: errMsg(e) };
  }
}

interface Coverage {
  check: HygieneCheck;
  /** Batch indices whose anchor matches the batch root, ascending. */
  anchoredIdx: number[];
  denominator: number;
  /** Highest settled batch index, -1 when none. */
  latestIdx: number;
}

async function checkCoverage(
  f: FetchLike,
  rollup: RollupView,
  batches: BatchView[] | null,
  batchesUrl: string,
  batchErr: string | undefined,
  anchors: AnchorRead
): Promise<Coverage> {
  const none: Coverage["anchoredIdx"] = [];
  if (!batches) {
    return { check: check("anchor-coverage", "unknown", { kind: "rest", label: "x/rdk batches", url: batchesUrl, value: null }, "The rollup's batches could not be read.", { error: batchErr }), anchoredIdx: none, denominator: 0, latestIdx: -1 };
  }
  const counted = batches.filter((b) => b.status !== "rejected");
  if (!counted.length) {
    return { check: check("anchor-coverage", "unknown", { kind: "rest", label: "x/rdk batches", url: batchesUrl, value: { batches: 0 } }, "No settled batches yet: nothing to anchor."), anchoredIdx: none, denominator: 0, latestIdx: -1 };
  }
  const latestIdx = Math.max(...counted.map((b) => b.batchIndex));
  const batchesEv: Evidence = { kind: "rest", label: "x/rdk batches (all pages)", url: batchesUrl, value: { batches: counted.length, rejectedExcluded: batches.length - counted.length } };

  if (anchors.ok) {
    const byHeight = new Map<number, AnchorView>();
    for (const a of anchors.anchors) byHeight.set(a.layerHeight, a);
    const anchoredIdx: number[] = [];
    const missing: number[] = [];
    const rootMismatch: number[] = [];
    for (const b of counted) {
      const a = byHeight.get(b.batchIndex);
      if (!a) missing.push(b.batchIndex);
      else if (a.stateRoot !== hexOf(b.stateRoot)) rootMismatch.push(b.batchIndex);
      else anchoredIdx.push(b.batchIndex);
    }
    anchoredIdx.sort((x, y) => x - y);
    const ratio = anchoredIdx.length / counted.length;
    const ev: Evidence = {
      kind: "rest",
      label: "x/multilayer anchors",
      url: anchors.url,
      value: {
        anchors: anchors.anchors.length,
        settledBatches: counted.length,
        anchoredWithMatchingRoot: anchoredIdx.length,
        missing: missing.slice(0, 40),
        missingCount: missing.length,
        rootMismatch: rootMismatch.slice(0, 40),
      },
    };
    let why = `${anchoredIdx.length} of ${counted.length} settled batches (${pct(ratio)}) have an anchor at layer_height = batch index carrying the same state root.`;
    if (missing.length) why += ` Unanchored: ${missing.slice(0, 8).map((i) => `#${i}`).join(", ")}${missing.length > 8 ? ` +${missing.length - 8} more` : ""}.`;
    if (rootMismatch.length) why += ` Anchor root differs from batch root at ${rootMismatch.slice(0, 8).map((i) => `#${i}`).join(", ")}.`;
    return { check: check("anchor-coverage", statusForRatio(ratio), ev, why, { ratio, extra: [batchesEv] }), anchoredIdx, denominator: counted.length, latestIdx };
  }

  // Fallback: the anchor list is too large for the node to serve. Count state_anchored events in the tx index.
  try {
    const { url, body } = await restJson<{ total?: string }>(f, txSearchPath(`state_anchored.layer_id='${rollup.layerId}'`, 1));
    const total = Number(body.total ?? 0);
    const ratio = Math.min(1, total / counted.length);
    const ev: Evidence = {
      kind: "rest",
      label: "tx index: state_anchored events (fallback)",
      url,
      value: { stateAnchoredEvents: total, settledBatches: counted.length, anchorListError: anchors.error },
    };
    return {
      check: check(
        "anchor-coverage",
        statusForRatio(ratio),
        ev,
        `The node cannot serve this layer's anchor list (${anchors.error.slice(0, 90)}). The tx index holds ${total} state_anchored events for ${counted.length} settled batches (${pct(ratio)}); per-batch gaps cannot be listed this way.`,
        { ratio, extra: [batchesEv] }
      ),
      anchoredIdx: none,
      denominator: counted.length,
      latestIdx,
    };
  } catch (e) {
    return { check: check("anchor-coverage", "unknown", { kind: "rest", label: "x/multilayer anchors", url: anchors.url, value: null }, "Neither the anchor list nor the tx index could be read.", { error: `${anchors.error}; ${errMsg(e)}` }), anchoredIdx: none, denominator: counted.length, latestIdx };
  }
}

/** Deterministic sample: newest anchored batch, oldest, and one in the middle. */
export function sampleIndices(sorted: number[], n = 3): number[] {
  if (!sorted.length) return [];
  const picks = [sorted[sorted.length - 1], sorted[0], sorted[Math.floor(sorted.length / 2)]];
  return [...new Set(picks)].slice(0, n);
}

async function onChainVerify(pubkeyHex: string, a: AnchorView): Promise<Evidence> {
  const message = anchorSignBytesV2({
    chainId: HYGIENE_ENDPOINTS.chainId,
    layerId: a.layerId,
    layerHeight: a.layerHeight,
    stateRoot: a.stateRoot,
    validatorSetHash: a.validatorSetHash,
    transactionCount: a.transactionCount,
    compressedStateProof: a.compressedStateProof,
  });
  const to = PRECOMPILE_ADDRESSES.pqcVerify as Hex;
  const data = encodeFunctionData({
    abi: IQORE_PQC_ABI,
    functionName: "pqcVerify",
    args: [`0x${pubkeyHex}`, `0x${a.pqcSignature}`, `0x${bytesToHex(message)}`],
  });
  const call = { rpc: HYGIENE_ENDPOINTS.evmRpc, to, data };
  try {
    const raw = await ethCall(to, data);
    const [valid] = decodeAbiParameters([{ type: "bool" }], raw);
    return { kind: "eth_call", label: `0x0A01 pqcVerify on anchor #${a.layerHeight} (v2 sign bytes)`, call, raw, value: { valid, layerHeight: a.layerHeight, signatureBytes: a.pqcSignature.length / 2, messageBytes: message.length } };
  } catch (e) {
    return { kind: "eth_call", label: `0x0A01 pqcVerify on anchor #${a.layerHeight}`, call, value: { error: errMsg(e) } };
  }
}

async function checkReceipts(
  client: RdkClient,
  f: FetchLike,
  rollup: RollupView,
  coverage: Coverage,
  anchors: AnchorRead,
  creatorPubkeyHex: string | null
): Promise<{ receipt: HygieneCheck; v2: HygieneCheck }> {
  const v2Height = client.network.anchorSignV2Height;
  const rid = rollup.rollupId;
  const rurl = (p: string) => `${HYGIENE_ENDPOINTS.rest}${p}`;
  const reread = [
    rurl(`/qorechain/rdk/v1/rollup/${rid}`),
    rurl(`/qorechain/rdk/v1/batch/${rid}/{batchIndex}`),
    rurl(`/qorechain/multilayer/v1/anchors/${rollup.layerId}`),
    rurl(`/qorechain/pqc/v1/account/${rollup.creator}`),
  ];

  const v2Unknown = (why: string, error?: string) =>
    check("sign-bytes-v2", "unknown", { kind: "rest", label: "x/multilayer anchors", url: anchors.url, value: null }, why, error ? { error } : {});

  if (coverage.check.status === "unknown" && coverage.denominator === 0) {
    const why = coverage.check.why;
    return {
      receipt: check("receipt", "unknown", { kind: "receipt", label: "settlement receipts", urls: reread, value: null }, why, coverage.check.error ? { error: coverage.check.error } : {}),
      v2: v2Unknown(why, coverage.check.error),
    };
  }

  // ---- Fallback for layers whose anchor list the node cannot serve ----
  if (!anchors.ok) {
    try {
      const a = await client.rest.getLatestAnchor(rollup.layerId);
      const batch = await client.rest.getBatch(rid, a.layerHeight);
      const version = anchorSignBytesVersionFor(a.mainChainHeight, v2Height);
      const rootOk = a.stateRoot !== "" && a.stateRoot === hexOf(batch.stateRoot);
      const msg = anchorSignBytesV2({ chainId: HYGIENE_ENDPOINTS.chainId, layerId: a.layerId, layerHeight: a.layerHeight, stateRoot: a.stateRoot, validatorSetHash: a.validatorSetHash, transactionCount: a.transactionCount, compressedStateProof: a.compressedStateProof });
      const sigOk = !!creatorPubkeyHex && version === "v2" && pqcVerify(hexToBytes(creatorPubkeyHex), msg, hexToBytes(a.pqcSignature));
      const onchain = creatorPubkeyHex ? await onChainVerify(creatorPubkeyHex, a) : undefined;
      const url = rurl(`/qorechain/multilayer/v1/anchor/${rollup.layerId}`);
      const ev: Evidence = {
        kind: "receipt",
        label: "latest anchor, verified with the SDK's algorithm (anchor list too large for the node)",
        urls: [url, rurl(`/qorechain/rdk/v1/batch/${rid}/${a.layerHeight}`), rurl(`/qorechain/pqc/v1/account/${rollup.creator}`)],
        value: [{ batchIndex: a.layerHeight, mode: "manual", valid: rootOk && sigOk, checks: { batchStateRoot: rootOk, creatorAuthority: !!creatorPubkeyHex, pqcSignature: sigOk }, signBytesVersion: version, mainChainHeight: a.mainChainHeight }],
      };
      const ok = rootOk && sigOk;
      return {
        receipt: check("receipt", ok ? "pass" : "fail", ev, ok
          ? `getAnchors exceeds the node's gRPC limit, so the SDK verifier cannot run; the latest anchor (#${a.layerHeight}) was checked with the same steps: batch root matches, creator key read from chain, ML-DSA-87 signature over v2 sign bytes verifies.`
          : `Latest anchor #${a.layerHeight}: ${!rootOk ? "anchor root differs from the batch root. " : ""}${!sigOk ? "ML-DSA-87 signature over the v2 sign bytes does not verify against the creator's key." : ""}`,
          { extra: onchain ? [onchain] : [], error: anchors.error }),
        v2: check("sign-bytes-v2", version === "v2" ? "pass" : "fail", { kind: "rest", label: "latest anchor", url, value: { mainChainHeight: a.mainChainHeight, v2Height, version } }, version === "v2"
          ? `Latest anchor was recorded at Main Chain height ${a.mainChainHeight} ≥ ${v2Height}, where the chain-id-bound v2 message is in force (the full list cannot be read).`
          : `Latest anchor predates the v2 height ${v2Height}: its signature carries no chain id.`),
      };
    } catch (e) {
      return {
        receipt: check("receipt", "unknown", { kind: "receipt", label: "settlement receipts", urls: reread, value: null }, "Anchors could not be read.", { error: `${anchors.error}; ${errMsg(e)}` }),
        v2: v2Unknown("Anchors could not be read.", anchors.error),
      };
    }
  }

  // ---- sign-bytes version over every anchor ----
  const versions = anchors.anchors.map((a) => ({ h: a.layerHeight, mch: a.mainChainHeight, v: anchorSignBytesVersionFor(a.mainChainHeight, v2Height) }));
  const v1 = versions.filter((x) => x.v === "v1");

  // ---- receipts on sampled anchored batches ----
  const sample = sampleIndices(coverage.anchoredIdx);
  if (!sample.length) {
    // Batches exist, none anchored: show the SDK's own refusal for the latest batch.
    const latest = coverage.latestIdx;
    let sdkError = "";
    try {
      await buildSettlementReceipt(client, rid, latest);
    } catch (e) {
      sdkError = errMsg(e);
    }
    return {
      receipt: check("receipt", "fail", { kind: "receipt", label: `buildSettlementReceipt(${rid}, ${latest})`, urls: reread, value: { built: false, error: sdkError || null } }, `No batch has an anchor carrying its state root, so no settlement receipt can be built${sdkError ? ` (SDK: “${sdkError.slice(0, 140)}”)` : ""}.`),
      v2: versions.length
        ? check("sign-bytes-v2", v1.length ? "fail" : "pass", { kind: "rest", label: "x/multilayer anchors", url: anchors.url, value: { anchors: versions.length, v1: v1.length, v2Height } }, v1.length ? `${v1.length} anchors predate the v2 height.` : `All ${versions.length} anchors are v2.`)
        : v2Unknown("The layer has no anchors to classify."),
    };
  }

  const results = await Promise.all(
    sample.map(async (idx) => {
      try {
        const r = await buildSettlementReceipt(client, rid, idx);
        const v = await verifySettlementReceipt(r, { client });
        return { batchIndex: idx, valid: v.valid, mode: v.mode, checks: v.checks, signBytesVersion: v.signBytesVersion ?? null, reason: v.reason ?? null, receiptVersion: r.version, anchorMainChainHeight: r.mainChainHeight };
      } catch (e) {
        return { batchIndex: idx, valid: false, mode: "error", checks: null, signBytesVersion: null, reason: errMsg(e), receiptVersion: null, anchorMainChainHeight: null };
      }
    })
  );
  const valid = results.filter((r) => r.valid).length;
  const ratio = valid / results.length;
  const latestAnchor = anchors.anchors.find((a) => a.layerHeight === sample[0]);
  const onchain = creatorPubkeyHex && latestAnchor ? await onChainVerify(creatorPubkeyHex, latestAnchor) : undefined;
  const onchainValid = (onchain?.value as { valid?: boolean } | undefined)?.valid;
  const failed = results.filter((r) => !r.valid);
  let why = `${valid} of ${results.length} sampled receipts (batches ${sample.map((i) => `#${i}`).join(", ")}) verify in "chain" mode: layer binding, batch root, anchor on chain, creator key from chain, ML-DSA-87 signature.`;
  if (failed.length) why += ` Failed: ${failed.map((r) => `#${r.batchIndex} (${(r.reason ?? "").slice(0, 100)})`).join("; ")}.`;
  if (onchainValid === true) why += ` The chain's 0x0A01 precompile also accepts the latest anchor's signature.`;
  if (onchainValid === false) why += ` The 0x0A01 precompile rejects the latest anchor's signature.`;

  const receiptCheck = check("receipt", statusForRatio(ratio), { kind: "receipt", label: "buildSettlementReceipt + verifySettlementReceipt", urls: reread, value: results }, why, { ratio, extra: onchain ? [onchain] : [] });

  const verifiedVersions = results.map((r) => r.signBytesVersion).filter(Boolean);
  const v2ok = v1.length === 0 && verifiedVersions.every((v) => v === "v2");
  const v2Check = check(
    "sign-bytes-v2",
    v2ok ? "pass" : "fail",
    {
      kind: "rest",
      label: "x/multilayer anchors × anchorSignBytesVersionFor",
      url: anchors.url,
      value: { anchors: versions.length, v1Anchors: v1.slice(0, 20).map((x) => x.h), v2Height, oldestMainChainHeight: Math.min(...versions.map((x) => x.mch)), receiptSignBytesVersions: verifiedVersions },
    },
    v2ok
      ? `All ${versions.length} anchors were recorded at Main Chain height ≥ ${v2Height}, so they are signed over the length-prefixed, chain-id-bound v2 message; verified receipts report signBytesVersion "v2".`
      : `${v1.length} anchors were signed over v1 bytes (no chain id: valid on every chain).`
  );
  return { receipt: receiptCheck, v2: v2Check };
}

/* ------------------------------------------------------------------------ */
/* Replay                                                                   */
/* ------------------------------------------------------------------------ */

/** The fields of a Network Health row this check reads (kept local so it does not depend on that module). */
type HealthRow = {
  rollupId: string;
  batchCount: number | null;
  replayed: number | null;
  matched: number | null;
  diverged: number | null;
  skipped: number | null;
  divergedBatches?: number[];
  skipReason?: string;
  replayedAt: string | null;
  replayMs?: number | null;
};

/** A recent Network Health replay of this rollup, read from its cache file without triggering a sweep. */
async function cachedHealthReplay(rollupId: string): Promise<HealthRow | null> {
  try {
    const board = JSON.parse(await fs.readFile(HEALTH_FILE, "utf8")) as { rollups?: HealthRow[] };
    const row = board.rollups?.find((r) => r.rollupId === rollupId);
    if (!row || !row.replayed || row.matched == null || row.diverged == null || !row.replayedAt) return null;
    return Date.now() - Date.parse(row.replayedAt) < HEALTH_MAX_AGE_MS ? row : null;
  } catch {
    return null;
  }
}

async function checkReplay(rollup: RollupView, enabled: boolean): Promise<HygieneCheck> {
  const label = `Qorva Replay (src/lib/replay-engine.ts), first ${REPLAY_MAX_BATCHES} batches`;
  const urls = [
    `${HYGIENE_ENDPOINTS.rest}/qorechain/rdk/v1/batches/${rollup.rollupId}`,
    `${HYGIENE_ENDPOINTS.rest}${txSearchPath(`rdk_data_posted.rollup_id='${rollup.rollupId}'`, 100)}`,
    `${HYGIENE_ENDPOINTS.rest}${txSearchPath(`rdk_rollup_deposit.rollup_id='${rollup.rollupId}'`, 100)}`,
  ];
  if (rollup.executionVm !== "qledger-v1") {
    return check("replay", "fail", { kind: "receipt", label, urls: urls.slice(0, 1), value: { executionVm: rollup.executionVm || null } }, `Runs ${rollup.executionVm || `a custom VM (vm_type ${rollup.vmType})`}: there is no public execution spec to replay, so its state roots cannot be reproduced independently.`);
  }
  const health = await cachedHealthReplay(rollup.rollupId);
  if (health) {
    const ev: Evidence = {
      kind: "receipt",
      label: `Qorva Network Health replay (.qorva/health.json, replayed ${health.replayedAt})`,
      urls,
      value: { batchCount: health.batchCount, replayed: health.replayed, matched: health.matched, diverged: health.diverged, firstDiverged: health.divergedBatches ?? [], skipped: health.skipped, skipReason: health.skipReason ?? null, replayedAt: health.replayedAt, ms: health.replayMs ?? null },
    };
    if (health.diverged! > 0) {
      return check("replay", "fail", ev, `${health.diverged} of ${health.replayed} replayed batches diverge from the settled root (first: ${(health.divergedBatches ?? []).map((i) => `#${i}`).join(", ")}). Each is challengeable.`);
    }
    return check("replay", "pass", ev, `Re-executed ${health.replayed} of ${health.batchCount ?? "?"} batches from the L1 inbox: every state root matches the one settled on chain.${health.skipReason ? ` Not replayed beyond that: ${health.skipReason}` : ""}`);
  }
  if (!enabled) {
    return check("replay", "unknown", { kind: "receipt", label, urls, value: null }, "Replay was skipped for this run.");
  }
  try {
    const { replayRollup } = await import("./replay-engine");
    type Done = { batchesReplayed: number; matched: number; diverged: number; skipped: number; ms: number };
    const st: { done: Done | null; batchCount: number | null } = { done: null, batchCount: null };
    const skips: string[] = [];
    const firstDiverged: number[] = [];
    const run = replayRollup(
      rollup.rollupId,
      (e) => {
        if (e.type === "start") st.batchCount = e.batchCount;
        else if (e.type === "batch" && !e.match && firstDiverged.length < 10) firstDiverged.push(e.batchIndex);
        else if (e.type === "skip") skips.push(e.reason);
        else if (e.type === "done") st.done = e;
      },
      { maxBatches: REPLAY_MAX_BATCHES }
    );
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), REPLAY_TIMEOUT_MS).unref?.());
    const outcome = await Promise.race([run.then(() => "done" as const), timeout]);
    const d = st.done;
    if (outcome === "timeout" || !d) {
      return check("replay", "unknown", { kind: "receipt", label, urls, value: null }, `Replay did not finish within ${REPLAY_TIMEOUT_MS / 1000}s (the inbox is large).`, { error: "timeout" });
    }
    const total = st.batchCount ?? d.batchesReplayed;
    const value = { batchCount: total, replayed: d.batchesReplayed, matched: d.matched, diverged: d.diverged, firstDiverged, skipped: d.skipped, skipReason: skips[0] ?? null, ms: d.ms };
    const ev: Evidence = { kind: "receipt", label, urls, value };
    if (d.batchesReplayed === 0) {
      return check("replay", "unknown", ev, skips[0] ? `Nothing could be replayed: ${skips[0]}` : "No batches to replay.");
    }
    if (d.diverged > 0) {
      return check("replay", "fail", ev, `${d.diverged} of ${d.batchesReplayed} replayed batches diverge from the settled root (first: ${firstDiverged.map((i) => `#${i}`).join(", ")}). Each is challengeable.`);
    }
    return check("replay", "pass", ev, `Re-executed ${d.batchesReplayed} of ${total} batches from the L1 inbox: every state root matches the one settled on chain.${skips[0] ? ` Stopped early: ${skips[0]}` : ""}`);
  } catch (e) {
    return check("replay", "unknown", { kind: "receipt", label, urls, value: null }, "Replay failed to run.", { error: errMsg(e) });
  }
}

/* ------------------------------------------------------------------------ */
/* Scoring                                                                  */
/* ------------------------------------------------------------------------ */

export interface ScoreOptions {
  /** Run Qorva Replay (the heaviest check). Default true. */
  replay?: boolean;
}

async function computeRollup(rollupId: string, opts: ScoreOptions = {}): Promise<HygieneResult> {
  const started = Date.now();
  const f = memoFetch();
  const client = createRdkClient({ network: "testnet", fetch: f });
  const rollup = await client.rest.getRollup(rollupId);
  const creator = rollup.creator;
  const layerId = rollup.layerId || rollupId;
  const batchesUrl = `${HYGIENE_ENDPOINTS.rest}/qorechain/rdk/v1/batches/${encodeURIComponent(rollupId)}`;

  const [key, hybrid, kem, batchesRes, anchors, replay] = await Promise.all([
    checkMldsaKey(f, creator),
    checkHybrid(f, rollupId, creator),
    checkKem(f, creator, rollup),
    client.rest.listBatches(rollupId).then(
      (b) => ({ batches: b, error: undefined as string | undefined }),
      (e) => ({ batches: null, error: errMsg(e) })
    ),
    readAnchors(client, layerId),
    checkReplay(rollup, opts.replay !== false),
  ]);
  const possession = await checkPossession(creator, key.account);
  const coverage = await checkCoverage(f, { ...rollup, layerId }, batchesRes.batches, batchesUrl, batchesRes.error, anchors);
  const pkB64 = key.account?.account?.public_key;
  const creatorPubkeyHex = pkB64 ? Buffer.from(pkB64, "base64").toString("hex") : null;
  const { receipt, v2 } = await checkReceipts(client, f, { ...rollup, layerId }, coverage, anchors, creatorPubkeyHex);

  const order: CheckId[] = CHECKS.map((c) => c.id);
  const byId = new Map<CheckId, HygieneCheck>(
    [key.c, possession, hybrid, coverage.check, receipt, v2, kem, checkPqSettlement(rollup), replay].map((c) => [c.id, c])
  );
  const checks = order.map((id) => byId.get(id)!);
  const agg = aggregate(checks);
  return {
    rollupId,
    creator,
    executionVm: rollup.executionVm || rollup.vmType,
    status: rollup.status,
    ...agg,
    checks,
    measuredAt: new Date().toISOString(),
    ms: Date.now() - started,
  };
}

/* ------------------------------------------------------------------------ */
/* Cache: memory (survives HMR via globalThis) + .qorva/pqc-hygiene.json    */
/* ------------------------------------------------------------------------ */

type Store = {
  entries: Map<string, HygieneResult>;
  inflight: Map<string, Promise<HygieneResult>>;
  loaded: Promise<void> | null;
  writeTimer: ReturnType<typeof setTimeout> | null;
};
const g = globalThis as typeof globalThis & { __qorvaPqcHygiene?: Store };
const store: Store = (g.__qorvaPqcHygiene ??= { entries: new Map(), inflight: new Map(), loaded: null, writeTimer: null });

function ensureLoaded() {
  store.loaded ??= fs
    .readFile(CACHE_FILE, "utf8")
    .then((txt) => {
      const j = JSON.parse(txt) as { version?: number; entries?: Record<string, HygieneResult> };
      if (j.version !== 1 || !j.entries) return;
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
      await fs.writeFile(tmp, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), entries }));
      await fs.rename(tmp, CACHE_FILE);
    } catch {
      /* cache is best-effort */
    }
  }, 500);
  store.writeTimer.unref?.();
}

const isFresh = (r: HygieneResult) => Date.now() - Date.parse(r.measuredAt) < TTL_MS;

function refresh(rollupId: string, opts: ScoreOptions): Promise<HygieneResult> {
  const running = store.inflight.get(rollupId);
  if (running) return running;
  const p = computeRollup(rollupId, opts)
    .then((r) => {
      store.entries.set(rollupId, r);
      schedulePersist();
      return r;
    })
    .finally(() => store.inflight.delete(rollupId));
  store.inflight.set(rollupId, p);
  return p;
}

/**
 * Score one rollup. Served from cache when younger than 10 minutes unless `fresh`; concurrent calls for
 * the same rollup share one computation.
 */
export async function scoreRollup(rollupId: string, opts: ScoreOptions & { fresh?: boolean } = {}): Promise<HygieneResult> {
  await ensureLoaded();
  const cached = store.entries.get(rollupId);
  if (!opts.fresh && cached && isFresh(cached)) return cached;
  return refresh(rollupId, opts);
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

export interface HygieneBoard {
  measuredAt: string;
  ms: number;
  weights: typeof CHECKS;
  rollups: HygieneResult[];
  errors: { rollupId: string; error: string }[];
}

/**
 * Score every rollup on the testnet (concurrency 3). Without `fresh`, cached results are returned —
 * stale ones (older than 10 minutes) are served marked `stale` while they refresh in the background,
 * so only never-scored rollups block the response.
 */
export async function scoreAll(opts: ScoreOptions & { fresh?: boolean } = {}): Promise<HygieneBoard> {
  const started = Date.now();
  await ensureLoaded();
  const client = createRdkClient({ network: "testnet" });
  const ids = (await client.rest.listRollups()).map((r) => r.rollupId);
  const errors: HygieneBoard["errors"] = [];
  const background: string[] = [];

  const results = await pool(ids, CONCURRENCY, async (id) => {
    const cached = store.entries.get(id);
    if (!opts.fresh && cached) {
      if (isFresh(cached)) return cached;
      background.push(id);
      return { ...cached, stale: true };
    }
    try {
      return await refresh(id, opts);
    } catch (e) {
      errors.push({ rollupId: id, error: errMsg(e) });
      return null;
    }
  });

  if (background.length) void pool(background, CONCURRENCY, (id) => refresh(id, opts).catch(() => null));

  const rollups = results
    .filter((r): r is HygieneResult => r !== null)
    .sort((a, b) => b.score - a.score || a.rollupId.localeCompare(b.rollupId));
  return { measuredAt: new Date().toISOString(), ms: Date.now() - started, weights: CHECKS, rollups, errors };
}
