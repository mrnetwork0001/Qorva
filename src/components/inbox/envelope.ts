import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";

/**
 * The QoreChain RDK private-post envelope ("QPRV" v1), sealed and opened in the browser.
 *
 * Byte-for-byte the format of `sealEnvelope` / `openEnvelope` / `parseEnvelope` in
 * @qorechain/rdk 0.9 (dist/index.js, "privpost"), re-implemented on @noble/post-quantum
 * (ML-KEM-1024, FIPS 203) and WebCrypto (SHA-256, HKDF-SHA-256, AES-256-GCM) so the page
 * does not ship cosmjs and the RDK. tests/inbox.test.ts proves both directions against the SDK.
 *
 *   "QPRV" | 0x01 | epoch u64 BE | keyCommit[32] | n u16 BE
 *   n × ( len u16 BE | member (UTF-8 qor1…) | sha256(ek)[32] | ML-KEM ct[1568] | wrapped content key[48] )
 *   AES-256-GCM(contentKey, nonce 0^12, aad = everything above)(plaintext) (+16-byte tag)
 *
 *   keyCommit = SHA-256("qorechain/rdk/private/v1/key" || contentKey)
 *   wrapKey   = HKDF-SHA-256(ikm = ML-KEM shared secret, salt = none,
 *                 info = "qorechain/rdk/private/v1/wrap" || u32 len chainId || chainId
 *                        || u32 len rollupId || rollupId || u64 epoch || u32 len member || member)
 *   wrapped   = AES-256-GCM(wrapKey, nonce 0^12)(contentKey)
 *
 * Every member address sits in the header in clear: that is how an inbox finds "messages to me"
 * without any key. A zero nonce is safe because each key encrypts exactly one message.
 */

export const MAGIC = new Uint8Array([0x51, 0x50, 0x52, 0x56]); // "QPRV"
export const VERSION = 1;
export const KEM_CIPHERTEXT_SIZE = 1568;
export const ENCAPSULATION_KEY_SIZE = 1568;
export const WRAPPED_KEY_SIZE = 48;
export const MIN_PAYLOAD_SIZE = 16;
export const MAX_ENVELOPE_MEMBERS = 32;
export const MAX_ADDRESS_LEN = 128;
/** The file "My account" saves when you register a key. */
export const KEY_FILE_KIND = "qorva-ml-kem-1024-key";

const enc = new TextEncoder();
const ZERO_NONCE = new Uint8Array(12);

export interface EnvelopeEntry {
  member: string;
  fingerprint: Uint8Array;
  kemCiphertext: Uint8Array;
  wrappedKey: Uint8Array;
}
export interface ParsedEnvelope {
  epoch: bigint;
  keyCommit: Uint8Array;
  entries: EnvelopeEntry[];
  ciphertext: Uint8Array;
  header: Uint8Array;
}
export interface Recipient {
  member: string;
  /** ML-KEM-1024 encapsulation key, bytes or hex. */
  encapsulationKey: Uint8Array | string;
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export function fromHex(h: string): Uint8Array {
  const s = h.trim().replace(/^0x/i, "");
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error("Not a hex string.");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
/** Hex → bytes; any Uint8Array (including a Node Buffer) → a plain Uint8Array copy. */
const bytes = (x: Uint8Array | string) => (typeof x === "string" ? fromHex(x) : Uint8Array.from(x));
export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const u16 = (v: number) => new Uint8Array([(v >>> 8) & 255, v & 255]);
function u32(v: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, false);
  return b;
}
function u64(v: bigint) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, false);
  return b;
}
function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This browser has no WebCrypto (it needs a secure https:// page).");
  return s;
}
/**
 * A fresh ArrayBuffer holding exactly `b`. WebCrypto takes an ArrayBuffer; `.slice().buffer` is not
 * enough because a Node Buffer's slice is a view into a shared pool.
 */
function buf(b: Uint8Array): ArrayBuffer {
  const c = new Uint8Array(new ArrayBuffer(b.length));
  c.set(b);
  return c.buffer;
}

export async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest("SHA-256", buf(b)));
}
/** The fingerprint QoreChain matches against a registered key: SHA-256 of the encapsulation key. */
export const kemFingerprint = (ek: Uint8Array | string) => sha256(bytes(ek));

async function wrapKey(sharedSecret: Uint8Array, chainId: string, rollupId: string, epoch: bigint, member: string) {
  const c = enc.encode(chainId);
  const r = enc.encode(rollupId);
  const m = enc.encode(member);
  const info = concat([enc.encode("qorechain/rdk/private/v1/wrap"), u32(c.length), c, u32(r.length), r, u64(epoch), u32(m.length), m]);
  const ikm = await subtle().importKey("raw", buf(sharedSecret), "HKDF", false, ["deriveBits"]);
  // An empty salt is the RFC 5869 default (HashLen zero bytes), which is what the SDK's hkdf(…, undefined, …) uses.
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: buf(info) }, ikm, 256);
  return new Uint8Array(bits);
}
const keyCommit = (contentKey: Uint8Array) => sha256(concat([enc.encode("qorechain/rdk/private/v1/key"), contentKey]));

async function gcm(mode: "encrypt" | "decrypt", key: Uint8Array, data: Uint8Array, aad?: Uint8Array) {
  const k = await subtle().importKey("raw", buf(key), "AES-GCM", false, [mode]);
  const params: AesGcmParams = { name: "AES-GCM", iv: buf(ZERO_NONCE), tagLength: 128, ...(aad ? { additionalData: buf(aad) } : {}) };
  const out = mode === "encrypt" ? await subtle().encrypt(params, k, buf(data)) : await subtle().decrypt(params, k, buf(data));
  return new Uint8Array(out);
}

/** Parse and size-check an envelope (same rules and messages as the SDK's `parseEnvelope`). */
export function parseEnvelope(input: Uint8Array | string): ParsedEnvelope {
  const b = bytes(input);
  const malformed = (why: string) => new Error(`privpost: malformed envelope: ${why}`);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 5 + 8 + 32 + 2 || !equal(b.subarray(0, 4), MAGIC) || b[4] !== VERSION) throw malformed("bad header");
  let p = 5;
  const epoch = dv.getBigUint64(p, false);
  p += 8;
  const kc = b.slice(p, p + 32);
  p += 32;
  const n = dv.getUint16(p, false);
  p += 2;
  if (n === 0 || n > MAX_ENVELOPE_MEMBERS) throw malformed(`${n} entries`);
  const entries: EnvelopeEntry[] = [];
  for (let i = 0; i < n; i++) {
    if (b.length - p < 2) throw malformed("truncated entry");
    const al = dv.getUint16(p, false);
    p += 2;
    if (al === 0 || al > MAX_ADDRESS_LEN || b.length - p < al + 32 + KEM_CIPHERTEXT_SIZE + WRAPPED_KEY_SIZE) throw malformed("truncated entry");
    const member = new TextDecoder().decode(b.subarray(p, p + al));
    p += al;
    const fingerprint = b.slice(p, p + 32);
    p += 32;
    const kemCiphertext = b.slice(p, p + KEM_CIPHERTEXT_SIZE);
    p += KEM_CIPHERTEXT_SIZE;
    const wrappedKey = b.slice(p, p + WRAPPED_KEY_SIZE);
    p += WRAPPED_KEY_SIZE;
    entries.push({ member, fingerprint, kemCiphertext, wrappedKey });
  }
  if (b.length - p < MIN_PAYLOAD_SIZE) throw malformed("payload shorter than its tag");
  return { epoch, keyCommit: kc, entries, ciphertext: b.slice(p), header: b.slice(0, p) };
}

/** Bytes an envelope will take: header + one entry per recipient + plaintext + 16-byte GCM tag. */
export function envelopeSize(members: string[], plaintextBytes: number) {
  return 5 + 8 + 32 + 2 + members.reduce((n, m) => n + 2 + enc.encode(m).length + 32 + KEM_CIPHERTEXT_SIZE + WRAPPED_KEY_SIZE, 0) + plaintextBytes + 16;
}

/** Seal `plaintext` to `recipients`. Same output format as the SDK's `sealEnvelope` (randomness aside). */
export async function sealEnvelope(input: {
  chainId: string;
  rollupId: string;
  epoch: bigint | number;
  recipients: Recipient[];
  plaintext: Uint8Array;
  random?: (n: number) => Uint8Array;
}): Promise<Uint8Array> {
  const { recipients } = input;
  if (recipients.length === 0 || recipients.length > MAX_ENVELOPE_MEMBERS) {
    throw new Error(`privpost: ${recipients.length} recipients (1 to ${MAX_ENVELOPE_MEMBERS})`);
  }
  const random = input.random ?? ((n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n)));
  const epoch = BigInt(input.epoch);
  const contentKey = random(32);
  const parts: Uint8Array[] = [MAGIC, new Uint8Array([VERSION]), u64(epoch), await keyCommit(contentKey), u16(recipients.length)];
  for (const r of recipients) {
    const member = enc.encode(r.member);
    if (member.length === 0 || member.length > MAX_ADDRESS_LEN) throw new Error(`privpost: member "${r.member}"`);
    const ek = bytes(r.encapsulationKey);
    if (ek.length !== ENCAPSULATION_KEY_SIZE) throw new Error(`privpost: key of ${r.member} is ${ek.length} bytes, want ${ENCAPSULATION_KEY_SIZE}`);
    const { cipherText, sharedSecret } = ml_kem1024.encapsulate(ek, random(32));
    const wrapped = await gcm("encrypt", await wrapKey(sharedSecret, input.chainId, input.rollupId, epoch, r.member), contentKey);
    parts.push(u16(member.length), member, await sha256(ek), cipherText, wrapped);
  }
  const header = concat(parts);
  const body = await gcm("encrypt", contentKey, input.plaintext, header);
  return concat([header, body]);
}

/** ML-KEM-1024 key pair from the 64-byte seed (`d || z`) that "My account" saves. */
export function kemKeypairFromSeed(seed: Uint8Array | string) {
  const s = bytes(seed);
  if (s.length !== 64) throw new Error(`An ML-KEM-1024 seed is 64 bytes, got ${s.length}.`);
  return ml_kem1024.keygen(s);
}

/** Open an envelope as `member` with the 64-byte seed or the 3168-byte secret key. Throws if it does not open. */
export async function openEnvelope(input: {
  envelope: Uint8Array | string;
  chainId: string;
  rollupId: string;
  member: string;
  decapsulationKey: Uint8Array | string;
}): Promise<Uint8Array> {
  const e = parseEnvelope(input.envelope);
  const dk = bytes(input.decapsulationKey);
  let secretKey: Uint8Array;
  if (dk.length === 64) secretKey = ml_kem1024.keygen(dk).secretKey;
  else if (dk.length === 3168) secretKey = dk;
  else throw new Error(`privpost: an ML-KEM-1024 key is 64 (seed) or 3168 bytes, got ${dk.length}`);
  const entry = e.entries.find((en) => en.member === input.member);
  if (!entry) throw new Error("privpost: the envelope has no entry for this member");
  const ss = ml_kem1024.decapsulate(entry.kemCiphertext, secretKey);
  let contentKey: Uint8Array;
  try {
    contentKey = await gcm("decrypt", await wrapKey(ss, input.chainId, input.rollupId, e.epoch, input.member), entry.wrappedKey);
  } catch {
    throw new Error("privpost: the envelope does not open with this key");
  }
  if (!equal(await keyCommit(contentKey), e.keyCommit)) throw new Error("privpost: the content key does not match the envelope's commitment");
  try {
    return await gcm("decrypt", contentKey, e.ciphertext, e.header);
  } catch {
    throw new Error("privpost: the envelope does not open with this key");
  }
}

/* ------------------------------------------------------------------------ */
/* What a post costs (shared by the page and the server)                     */
/* ------------------------------------------------------------------------ */

/** The chain bills at least this many bytes per post (`billable_bytes` in rdk_data_posted). */
export const MIN_BILLABLE_BYTES = 1024;
/**
 * Gas, measured on diana (rdk_data_posted transactions, 2026-11-30): ~255k gas for a 37-byte post
 * and ~326k for 3.8 KB, so ≈ 255k + 20 gas per byte, at 0.15 uqor per gas. The limit gets a 30 %
 * margin. QoreX sets the final fee.
 */
export const GAS_BASE = 255_000;
export const GAS_PER_BYTE = 20;
export const GAS_MARGIN = 1.3;
export const GAS_PRICE_UQOR = 0.15;

export function estimatePostCost(bytes: number, feePerByte: number) {
  const billableBytes = Math.max(MIN_BILLABLE_BYTES, bytes);
  const dataFeeUqor = billableBytes * feePerByte;
  const gasLimit = Math.ceil(((GAS_BASE + GAS_PER_BYTE * bytes) * GAS_MARGIN) / 10_000) * 10_000;
  const gasFeeUqor = Math.ceil(gasLimit * GAS_PRICE_UQOR);
  return { bytes, billableBytes, dataFeeUqor, gasLimit, gasFeeUqor, totalUqor: dataFeeUqor + gasFeeUqor };
}

/** uqor → "0.0778" QOR (6 decimals, trailing zeros trimmed). */
export function formatQor(uqor: number) {
  const s = (uqor / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

/* ------------------------------------------------------------------------ */
/* Qorva's message inside the envelope, and the key file                    */
/* ------------------------------------------------------------------------ */

export const MESSAGE_SCHEMA = "qorva.inbox-message/v1";
export interface InboxMessage {
  schema: typeof MESSAGE_SCHEMA;
  /** The sender as they claim it; the authenticated sender is the transaction's signer (shown next to it). */
  from: string;
  sentAt: string;
  text: string;
}
export const encodeMessage = (m: Omit<InboxMessage, "schema">) => enc.encode(JSON.stringify({ schema: MESSAGE_SCHEMA, ...m }));

/** What an opened plaintext is: a Qorva message, other JSON (e.g. a sealed manifest from the testnet sequencer) or raw text. */
export function decodePlaintext(pt: Uint8Array): { kind: "message"; message: InboxMessage } | { kind: "json"; json: unknown } | { kind: "text"; text: string } {
  const text = new TextDecoder().decode(pt);
  try {
    const j = JSON.parse(text);
    if (j && j.schema === MESSAGE_SCHEMA && typeof j.text === "string") return { kind: "message", message: j as InboxMessage };
    return { kind: "json", json: j };
  } catch {
    return { kind: "text", text };
  }
}

export interface LoadedKey {
  seed: Uint8Array;
  publicKey: Uint8Array;
  fingerprintHex: string;
  address?: string;
}

/**
 * Read the key file "My account" saves (`kind: "qorva-ml-kem-1024-key"`, `seedHex`, `publicKeyHex`),
 * or a bare 64-byte seed in hex. The seed must reproduce the saved public key.
 */
export async function readKeyFile(text: string): Promise<LoadedKey> {
  let seedHex: string;
  let publicKeyHex: string | undefined;
  let address: string | undefined;
  const t = text.trim();
  if (t.startsWith("{")) {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(t);
    } catch {
      throw new Error("The key file is not valid JSON.");
    }
    if (j.kind !== KEY_FILE_KIND || typeof j.seedHex !== "string") throw new Error(`Not a Qorva ML-KEM key file (expected kind "${KEY_FILE_KIND}" with seedHex).`);
    seedHex = j.seedHex;
    publicKeyHex = typeof j.publicKeyHex === "string" ? j.publicKeyHex : undefined;
    address = typeof j.address === "string" ? j.address : undefined;
  } else seedHex = t;
  const seed = fromHex(seedHex);
  const { publicKey } = kemKeypairFromSeed(seed);
  if (publicKeyHex && toHex(publicKey) !== publicKeyHex.replace(/^0x/i, "").toLowerCase()) {
    throw new Error("The key file is damaged: its seed does not produce the public key saved with it.");
  }
  return { seed, publicKey, fingerprintHex: toHex(await sha256(publicKey)), address };
}

/* ------------------------------------------------------------------------ */
/* Checking the unsigned transaction Qorva's server built                    */
/* ------------------------------------------------------------------------ */

function readVarint(b: Uint8Array, p: number): [number, number] {
  let v = 0;
  let shift = 0;
  for (;;) {
    if (p >= b.length || shift > 35) throw new Error("bad varint");
    const x = b[p++];
    v += (x & 0x7f) * 2 ** shift;
    if (!(x & 0x80)) return [v, p];
    shift += 7;
  }
}

/** Decode a MsgPostRollupData (poster = 1, rollup_id = 2, data = 3) from its protobuf bytes. */
export function decodePostRollupData(value: Uint8Array): { poster: string; rollupId: string; data: Uint8Array } {
  const out = { poster: "", rollupId: "", data: new Uint8Array(0) };
  let p = 0;
  while (p < value.length) {
    let tag: number;
    [tag, p] = readVarint(value, p);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 2) {
      let len: number;
      [len, p] = readVarint(value, p);
      if (p + len > value.length) throw new Error("truncated field");
      const v = value.subarray(p, p + len);
      p += len;
      if (field === 1) out.poster = new TextDecoder().decode(v);
      else if (field === 2) out.rollupId = new TextDecoder().decode(v);
      else if (field === 3) out.data = v.slice();
    } else if (wire === 0) [, p] = readVarint(value, p);
    else throw new Error(`unexpected wire type ${wire}`);
  }
  return out;
}

export const POST_ROLLUP_DATA_TYPE = "/qorechain.rdk.v1.MsgPostRollupData";

/**
 * The browser's own check before QoreX sees anything: the transaction holds exactly one
 * MsgPostRollupData, from this address, to this rollup, carrying exactly the bytes sealed here.
 */
export function verifyUnsignedPost(
  tx: { messages: { typeUrl: string; value: string }[] },
  expect: { poster: string; rollupId: string; envelope: Uint8Array }
): string | undefined {
  if (tx.messages.length !== 1) return `expected 1 message, got ${tx.messages.length}`;
  const m = tx.messages[0];
  if (m.typeUrl !== POST_ROLLUP_DATA_TYPE) return `unexpected message ${m.typeUrl}`;
  let d;
  try {
    d = decodePostRollupData(fromBase64(m.value));
  } catch (e) {
    return `message does not decode (${(e as Error).message})`;
  }
  if (d.poster !== expect.poster) return `poster is ${d.poster}, not you`;
  if (d.rollupId !== expect.rollupId) return `rollup is ${d.rollupId}, not ${expect.rollupId}`;
  if (!equal(d.data, expect.envelope)) return "the posted bytes differ from the envelope sealed in this browser";
  return undefined;
}
