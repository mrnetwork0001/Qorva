/**
 * Check a settlement receipt's ML-DSA-87 anchor signature in the visitor's browser, with no Qorva
 * server in the loop: the creator's public key is read straight from QoreChain's REST API (it allows
 * any origin), the signed bytes are rebuilt from the receipt exactly as the RDK builds them
 * (`anchorSignBytesV2`, falling back to `v1` for anchors before the v2 upgrade), and the signature is
 * verified with QoreChain's own FIPS-204 library, `@qorechain/pqc`.
 *
 * tests/receipt-browser-verify.test.ts asserts these bytes equal the RDK's, byte for byte, so the two
 * can never drift apart.
 */
import { mldsa87 } from "@qorechain/pqc";

export const ANCHOR_SIGN_DOMAIN_V2 = "qorechain-multilayer-anchor-v2";
export const TESTNET_REST = "https://api-testnet.qore.host";

export interface ReceiptForSignature {
  chainId?: string;
  layerId: string;
  layerHeight: number | string;
  stateRoot: string;
  validatorSetHash: string;
  transactionCount?: number | string;
  compressedStateProof?: string;
  pqcSignature: string;
  creator: string;
}

const enc = new TextEncoder();

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.replace(/^0x/i, "");
  if (h.length % 2 || /[^0-9a-f]/i.test(h)) throw new Error("not hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function u64be(value: number | string | bigint): Uint8Array {
  let v = BigInt(value);
  const out = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The bytes the creator signs for an anchor, before the v2 upgrade (RDK `anchorSignBytesV1`). */
export function anchorSignBytesV1(r: Pick<ReceiptForSignature, "layerId" | "layerHeight" | "stateRoot" | "validatorSetHash">): Uint8Array {
  return concat([enc.encode(r.layerId), u64be(r.layerHeight), hexToBytes(r.stateRoot), hexToBytes(r.validatorSetHash)]);
}

/** The bytes the creator signs for an anchor: domain, chain id and every anchored field (RDK `anchorSignBytesV2`). */
export function anchorSignBytesV2(r: ReceiptForSignature & { chainId: string }): Uint8Array {
  const parts: Uint8Array[] = [enc.encode(ANCHOR_SIGN_DOMAIN_V2)];
  const lp = (b: Uint8Array) => parts.push(u64be(b.length), b);
  lp(enc.encode(r.chainId));
  lp(enc.encode(r.layerId));
  parts.push(u64be(r.layerHeight));
  lp(hexToBytes(r.stateRoot));
  lp(hexToBytes(r.validatorSetHash));
  parts.push(u64be(r.transactionCount ?? 0));
  lp(hexToBytes(r.compressedStateProof ?? ""));
  return concat(parts);
}

/** Verify the anchor signature against a public key: v2 sign bytes first, then v1, as the RDK does. */
export function verifyAnchorSignature(r: ReceiptForSignature, publicKey: Uint8Array): { ok: boolean; version: "v2" | "v1" | null } {
  let sig: Uint8Array;
  try {
    sig = hexToBytes(r.pqcSignature);
  } catch {
    return { ok: false, version: null };
  }
  if (r.chainId && mldsa87.verify(publicKey, anchorSignBytesV2({ ...r, chainId: r.chainId }), sig)) return { ok: true, version: "v2" };
  try {
    if (mldsa87.verify(publicKey, anchorSignBytesV1(r), sig)) return { ok: true, version: "v1" };
  } catch {
    /* malformed fields */
  }
  return { ok: false, version: null };
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface CreatorKey {
  publicKey: Uint8Array;
  algorithm: string;
  possessionProven: boolean;
  url: string;
}

/** The creator's ML-DSA-87 public key, read from QoreChain (not from Qorva). */
export async function fetchCreatorKey(creator: string, rest = TESTNET_REST): Promise<CreatorKey> {
  const url = `${rest}/qorechain/pqc/v1/account/${encodeURIComponent(creator)}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`QoreChain answered ${r.status} for the creator's key`);
  const j = (await r.json()) as { account?: { public_key?: string; algorithm_name?: string; possession_proven?: boolean } };
  if (!j.account?.public_key) throw new Error("The creator has no post-quantum key registered on QoreChain.");
  return {
    publicKey: b64ToBytes(j.account.public_key),
    algorithm: j.account.algorithm_name ?? "unknown",
    possessionProven: Boolean(j.account.possession_proven),
    url,
  };
}

export interface BrowserVerification {
  ok: boolean;
  version: "v2" | "v1" | null;
  tamperedRejected: boolean;
  key: Omit<CreatorKey, "publicKey"> & { bytes: number };
  ms: number;
}

/** The whole check: key from chain, signature over the receipt, and the same receipt with one root digit changed. */
export async function verifyReceiptInBrowser(r: ReceiptForSignature, rest = TESTNET_REST): Promise<BrowserVerification> {
  const t = performance.now();
  const key = await fetchCreatorKey(r.creator, rest);
  const result = verifyAnchorSignature(r, key.publicKey);
  const flipped = r.stateRoot.slice(0, -1) + (r.stateRoot.endsWith("0") ? "1" : "0");
  const tampered = verifyAnchorSignature({ ...r, stateRoot: flipped }, key.publicKey);
  return {
    ...result,
    tamperedRejected: !tampered.ok,
    key: { algorithm: key.algorithm, possessionProven: key.possessionProven, url: key.url, bytes: key.publicKey.length },
    ms: Math.round(performance.now() - t),
  };
}
