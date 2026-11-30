import {
  createRdkClient,
  createRdkRegistry,
  registerKemKeyMsg,
  challengeBatchMsg,
  bech32ToHex,
  bytesToHex,
  isCanonicalQorAddress,
  kemKeyFingerprint,
  uqorToQor,
} from "@qorechain/rdk";
import type { Hex } from "viem";
import { decodePqcKeyStatus, encodePqcKeyStatusCall, HYGIENE_ENDPOINTS } from "./pqc-hygiene";
import { REPLAY_CHAIN_ID } from "./replay-engine";
import { BatchGoneError, isFraud, rebuildBatchContext } from "./watchtower";

/**
 * Server half of "connect a QoreX wallet". Qorva never signs for a visitor and never sees a key:
 * it reads an address's post-quantum status, and it builds unsigned messages that the browser
 * hands to QoreX (`qorexSignAndBroadcast`), which adds the hybrid secp256k1 + ML-DSA-87
 * signature, shows the message to the user and broadcasts it.
 */

export const CHAIN_ID = REPLAY_CHAIN_ID;
const PQC_KEY_STATUS_PRECOMPILE = "0x0000000000000000000000000000000000000A02" as Hex;
const ML_KEM_1024_ENCAPSULATION_KEY_BYTES = 1568;

const rdk = createRdkClient({ network: "testnet" });
const registry = createRdkRegistry();

export function assertAddress(address: unknown): string {
  if (typeof address !== "string" || !isCanonicalQorAddress(address)) throw new Error("Not a canonical qor1 address.");
  return address;
}

async function ethCall(to: Hex, data: Hex): Promise<Hex> {
  const r = await fetch(HYGIENE_ENDPOINTS.evmRpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json()) as { result?: Hex; error?: { message?: string } };
  if (j.error || !j.result) throw new Error(`eth_call ${to}: ${j.error?.message ?? `HTTP ${r.status}`}`);
  return j.result;
}

export interface AccountCheck {
  address: string;
  evmAddress: string;
  balanceQor: string | null;
  mldsa: { registered: boolean | null; algorithm: string | null; error?: string };
  possession: { proven: boolean | null; source: "0x0A02"; error?: string };
  kem: { registered: boolean | null; fingerprint: string | null; registeredHeight: number | null; error?: string };
  measuredAt: string;
}

const isNotFound = (e: unknown) => /\b404\b|not found/i.test(e instanceof Error ? e.message : String(e));

/** Live post-quantum status of one address. Every field is read from the chain; a failed read is null with the error. */
export async function checkAccount(address: string): Promise<AccountCheck> {
  const evmAddress = bech32ToHex(address) as Hex;
  const [bal, pqc, status, kem] = await Promise.allSettled([
    rdk.rest.getBalance(address),
    rdk.rest.getPqcAccount(address),
    ethCall(PQC_KEY_STATUS_PRECOMPILE, encodePqcKeyStatusCall(evmAddress)),
    rdk.rest.getKemKey(address),
  ]);
  const err = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? String(r.reason instanceof Error ? r.reason.message : r.reason) : undefined);

  const mldsa: AccountCheck["mldsa"] =
    pqc.status === "fulfilled"
      ? { registered: Boolean(pqc.value.publicKey), algorithm: pqc.value.algorithmName || null }
      : isNotFound(pqc.reason)
        ? { registered: false, algorithm: null }
        : { registered: null, algorithm: null, error: err(pqc) };

  let possession: AccountCheck["possession"] = { proven: null, source: "0x0A02", error: err(status) };
  if (status.status === "fulfilled") {
    try {
      const d = decodePqcKeyStatus(status.value);
      possession = { proven: d.registered ? (d.possessionProven ?? null) : false, source: "0x0A02" };
    } catch (e) {
      possession = { proven: null, source: "0x0A02", error: e instanceof Error ? e.message : String(e) };
    }
  }

  let kemOut: AccountCheck["kem"];
  if (kem.status === "fulfilled") {
    kemOut = kem.value
      ? { registered: true, fingerprint: `0x${bytesToHex(kemKeyFingerprint(kem.value.publicKey)).slice(0, 16)}`, registeredHeight: kem.value.registeredHeight }
      : { registered: false, fingerprint: null, registeredHeight: null };
  } else {
    kemOut = isNotFound(kem.reason)
      ? { registered: false, fingerprint: null, registeredHeight: null }
      : { registered: null, fingerprint: null, registeredHeight: null, error: err(kem) };
  }

  return {
    address,
    evmAddress,
    balanceQor: bal.status === "fulfilled" ? uqorToQor(bal.value) : null,
    mldsa,
    possession,
    kem: kemOut,
    measuredAt: new Date().toISOString(),
  };
}

/** What the browser passes to `qorexSignAndBroadcast`, plus a plain description to show first. */
export interface UnsignedTx {
  chainId: string;
  messages: { typeUrl: string; value: string }[]; // value: base64 protobuf bytes
  memo: string;
  gasLimit: number;
  summary: string;
  details: Record<string, string | number>;
}

function encode(msg: { typeUrl: string; value: unknown }) {
  return { typeUrl: msg.typeUrl, value: Buffer.from(registry.encode(msg as never)).toString("base64") };
}

/** Register an ML-KEM-1024 encapsulation key made in the visitor's browser (only the public half reaches us). */
export function buildKemRegister(address: string, publicKeyHex: string): UnsignedTx {
  const hex = publicKeyHex.replace(/^0x/, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(hex) || hex.length !== ML_KEM_1024_ENCAPSULATION_KEY_BYTES * 2) {
    throw new Error(`An ML-KEM-1024 encapsulation key is ${ML_KEM_1024_ENCAPSULATION_KEY_BYTES} bytes.`);
  }
  const msg = registerKemKeyMsg({ sender: address, publicKey: hex });
  return {
    chainId: CHAIN_ID,
    messages: [encode(msg)],
    memo: "Qorva: register ML-KEM-1024 key",
    gasLimit: 300_000,
    summary: "Register your ML-KEM-1024 encapsulation key in QoreChain's KEM registry.",
    details: { message: msg.typeUrl, keyBytes: ML_KEM_1024_ENCAPSULATION_KEY_BYTES, fingerprint: `0x${bytesToHex(kemKeyFingerprint(hex)).slice(0, 16)}` },
  };
}

/**
 * Challenge a batch whose settled state root is wrong. The proof is rebuilt here from the chain only,
 * and checked exactly as the chain will check it; an honest batch is refused before anyone pays a fee.
 */
export async function buildChallenge(address: string, rollupId: string, batchIndex: number): Promise<UnsignedTx> {
  const rollup = await rdk.rest.getRollup(rollupId);
  if (rollup.executionVm !== "qledger-v1") throw new Error(`${rollupId} is not a qledger-v1 rollup; it cannot be challenged with a qledger fraud proof.`);
  let ctx;
  try {
    ctx = await rebuildBatchContext(rdk.rest, rollupId, batchIndex);
  } catch (e) {
    if (e instanceof BatchGoneError) throw new Error(e.message);
    throw e;
  }
  const status = String(ctx.batch.status).toUpperCase();
  if (!status.includes("SUBMITTED")) {
    throw new Error(`Batch ${batchIndex} is ${ctx.batch.status.replace("BATCH_STATUS_", "").toLowerCase()}; only a batch still inside its challenge window can be challenged.`);
  }
  if (!isFraud(rollupId, ctx.claim, ctx.proof)) {
    throw new Error(`Batch ${batchIndex} of ${rollupId} re-executes to the root it settled. The chain would dismiss a challenge, so Qorva will not build one.`);
  }
  const msg = challengeBatchMsg({ challenger: address, rollupId, batchIndex, proof: ctx.proof });
  return {
    chainId: CHAIN_ID,
    messages: [encode(msg)],
    memo: `Qorva watchtower: challenge ${rollupId} #${batchIndex}`,
    gasLimit: 3_000_000,
    summary: `Challenge ${rollupId} batch #${batchIndex}: it settled a state root that its own inbox does not produce.`,
    details: {
      message: msg.typeUrl,
      settledRoot: `0x${typeof ctx.claim.stateRoot === "string" ? ctx.claim.stateRoot.replace(/^0x/, "") : bytesToHex(ctx.claim.stateRoot)}`,
      honestRoot: `0x${bytesToHex(ctx.honest.stateRoot)}`,
      proofBytes: ctx.proof.length,
      parentBatchesReplayed: ctx.parentBatches,
    },
  };
}
