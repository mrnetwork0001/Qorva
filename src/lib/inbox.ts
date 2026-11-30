import {
  createRdkClient,
  createRdkRegistry,
  bytesToHex,
  isCanonicalQorAddress,
  kemKeyFingerprint,
  parseEnvelope,
  postRollupDataMsg,
  postedDataHash,
  uqorToQor,
  QLEDGER_MAX_POST_BYTES,
  type Envelope,
} from "@qorechain/rdk";
import { CHAIN_ID, assertAddress, type UnsignedTx } from "./wallet-actions";
import { GAS_PRICE_UQOR, MIN_BILLABLE_BYTES, estimatePostCost } from "../components/inbox/envelope";

/**
 * Server half of Qorva's post-quantum inbox.
 *
 * A message is an RDK private-post envelope ("QPRV" v1, ML-KEM-1024 + AES-256-GCM) sealed in the
 * SENDER'S BROWSER (src/components/inbox/envelope.ts) and posted with MsgPostRollupData to the
 * based-sequenced qledger-v1 rollup `qorva-l2`, where it is a no-op inbox entry. This file never
 * sees a plaintext or a secret key. It only:
 *  - looks up a recipient's ML-KEM-1024 key in QoreChain's KEM registry (public data);
 *  - lists the envelopes posted to the rollup, with the recipients their headers name in clear;
 *  - builds an UNSIGNED MsgPostRollupData for an envelope that is already sealed, after checking
 *    it is a well-formed envelope, fits a qledger-v1 post, and names only registered keys.
 */

export const INBOX_ROLLUP_ID = (process.env.QORVA_ROLLUP_ID || "qorva-l2").trim();
export { MIN_BILLABLE_BYTES, GAS_PRICE_UQOR };

const rdk = createRdkClient({ network: "testnet" });
const registry = createRdkRegistry();

export class InboxInputError extends Error {}

const isNotFound = (e: unknown) => /\b404\b|not found/i.test(e instanceof Error ? e.message : String(e));
const fp = (ek: string | Uint8Array) => bytesToHex(kemKeyFingerprint(ek));

/** What a post of `bytes` costs: the posted-data fee (exact, chain rule) and an estimate of the gas fee. */
export function costOf(bytes: number, feePerByte: number) {
  const c = estimatePostCost(bytes, feePerByte);
  return { ...c, totalQor: uqorToQor(String(c.totalUqor)) };
}

/* ------------------------------------------------------------------------ */
/* Rollup facts (cached briefly)                                             */
/* ------------------------------------------------------------------------ */

export interface InboxRollup {
  rollupId: string;
  chainId: string;
  epoch: number;
  executionVm: string;
  sequencing: string;
  privacy: string;
  status: string;
  feePerByte: number;
  minBillableBytes: number;
  maxPostBytes: number;
  gasPriceUqor: number;
}

let rollupCache: { at: number; value: InboxRollup } | null = null;

export async function inboxRollup(): Promise<InboxRollup> {
  if (rollupCache && Date.now() - rollupCache.at < 60_000) return rollupCache.value;
  const [rollup, params] = await Promise.all([rdk.rest.getRollup(INBOX_ROLLUP_ID), rdk.rest.getParams()]);
  const value: InboxRollup = {
    rollupId: INBOX_ROLLUP_ID,
    chainId: CHAIN_ID,
    epoch: Number(rollup.membersEpoch ?? 0),
    executionVm: rollup.executionVm,
    sequencing: rollup.sequencing,
    privacy: rollup.privacy ?? "",
    status: rollup.status,
    feePerByte: params.postedDataFeePerByte ?? 10,
    minBillableBytes: MIN_BILLABLE_BYTES,
    maxPostBytes: Math.min(QLEDGER_MAX_POST_BYTES, params.maxPostedDataBytes ?? QLEDGER_MAX_POST_BYTES),
    gasPriceUqor: GAS_PRICE_UQOR,
  };
  rollupCache = { at: Date.now(), value };
  return value;
}

/* ------------------------------------------------------------------------ */
/* Recipient lookup                                                          */
/* ------------------------------------------------------------------------ */

export interface RecipientLookup {
  address: string;
  registered: boolean;
  /** ML-KEM-1024 encapsulation key, lowercase hex (public). */
  publicKeyHex: string | null;
  /** SHA-256 of the key, hex: what an envelope entry carries. */
  fingerprint: string | null;
  registeredHeight: number | null;
  rollup: InboxRollup;
}

export async function lookupRecipient(address: string): Promise<RecipientLookup> {
  assertAddress(address);
  const [key, rollup] = await Promise.all([
    rdk.rest.getKemKey(address).catch((e) => {
      if (isNotFound(e)) return undefined;
      throw e;
    }),
    inboxRollup(),
  ]);
  if (!key) return { address, registered: false, publicKeyHex: null, fingerprint: null, registeredHeight: null, rollup };
  const hex = key.publicKey.replace(/^0x/, "").toLowerCase();
  return { address, registered: true, publicKeyHex: hex, fingerprint: fp(hex), registeredHeight: key.registeredHeight, rollup };
}

/* ------------------------------------------------------------------------ */
/* Listing envelopes posted to the rollup                                    */
/* ------------------------------------------------------------------------ */

export interface PostedEnvelope {
  tx: string;
  height: number;
  time: string | null;
  sequence: number | null;
  poster: string;
  bytes: number;
  dataHash: string;
  epoch: number;
  recipients: Array<{ member: string; fingerprint: string }>;
  /** The envelope itself, base64 (it is public on chain); the browser opens it. */
  envelope: string;
}

type RawEvent = { type: string; attributes?: Array<{ key: string; value?: string }> };
type RawTxResponse = {
  txhash?: string;
  height?: string | number;
  timestamp?: string;
  code?: number;
  tx?: { body?: { messages?: Array<Record<string, unknown>> } };
  events?: RawEvent[];
};

const attrs = (ev: RawEvent) => Object.fromEntries((ev.attributes ?? []).map((a) => [String(a.key), String(a.value ?? "")]));
const isEnvelopeBytes = (b: Uint8Array) => b.length > 5 && b[0] === 0x51 && b[1] === 0x50 && b[2] === 0x52 && b[3] === 0x56;

function flatten(list: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return list.flatMap((m) =>
    m["@type"] === "/cosmos.authz.v1beta1.MsgExec" && Array.isArray(m.msgs) ? flatten(m.msgs as Array<Record<string, unknown>>) : [m]
  );
}

/** Envelopes in one indexed tx response (exported for tests: it takes a raw `tx_response`). */
export function envelopesInTx(tx: RawTxResponse, rollupId: string): PostedEnvelope[] {
  if (Number(tx.code ?? 0) !== 0) return [];
  const msgs = flatten(tx.tx?.body?.messages ?? []).filter(
    (m) => m["@type"] === "/qorechain.rdk.v1.MsgPostRollupData" && m.rollup_id === rollupId
  );
  const events = (tx.events ?? []).filter((e) => e.type === "rdk_data_posted").map(attrs).filter((a) => a.rollup_id === rollupId);
  const out: PostedEnvelope[] = [];
  const used = new Set<number>();
  for (const m of msgs) {
    const payload = new Uint8Array(Buffer.from(String(m.data ?? ""), "base64"));
    if (!isEnvelopeBytes(payload)) continue;
    let env: Envelope;
    try {
      env = parseEnvelope(payload);
    } catch {
      continue; // starts like an envelope but is not one: not a message
    }
    const dataHash = bytesToHex(postedDataHash(payload));
    // Pair the message with its own rdk_data_posted event (sequence) by data hash and poster.
    const evIdx = events.findIndex((a, j) => !used.has(j) && a.data_hash === dataHash && a.poster === String(m.poster));
    if (evIdx >= 0) used.add(evIdx);
    const ev = evIdx >= 0 ? events[evIdx] : undefined;
    out.push({
      tx: String(tx.txhash ?? ""),
      height: Number(tx.height ?? 0),
      time: tx.timestamp ?? null,
      sequence: ev?.sequence ? Number(ev.sequence) : null,
      poster: String(m.poster ?? ""),
      bytes: payload.length,
      dataHash,
      epoch: Number(env.epoch),
      recipients: env.entries.map((e) => ({ member: e.member, fingerprint: bytesToHex(e.fingerprint) })),
      envelope: Buffer.from(payload).toString("base64"),
    });
  }
  return out;
}

let scanCache: { at: number; items: PostedEnvelope[]; scannedTxs: number } | null = null;
let scanning: Promise<{ items: PostedEnvelope[]; scannedTxs: number }> | null = null;

/** Every envelope ever posted to the inbox rollup, newest first (rescanned at most every 15 s). */
export async function scanEnvelopes(): Promise<{ items: PostedEnvelope[]; scannedTxs: number; at: number }> {
  if (scanCache && Date.now() - scanCache.at < 15_000) return scanCache;
  scanning ??= (async () => {
    const txs = (await rdk.rest.searchTxs(`rdk_data_posted.rollup_id='${INBOX_ROLLUP_ID}'`, { maxPages: 200 })) as unknown as RawTxResponse[];
    const items = txs.flatMap((t) => envelopesInTx(t, INBOX_ROLLUP_ID));
    items.sort((a, b) => b.height - a.height || (b.sequence ?? 0) - (a.sequence ?? 0));
    return { items, scannedTxs: txs.length };
  })().finally(() => {
    scanning = null;
  });
  const r = await scanning;
  scanCache = { at: Date.now(), ...r };
  return scanCache;
}

export interface InboxListing {
  address: string;
  rollupId: string;
  chainId: string;
  /** The address's ML-KEM key now (null fingerprint when it has none). */
  currentKey: { registered: boolean; fingerprint: string | null };
  received: Array<PostedEnvelope & { sealedToCurrentKey: boolean | null }>;
  /** Envelopes this address posted (metadata only: a sender cannot open them unless they sealed a copy to themselves). */
  sent: Array<Omit<PostedEnvelope, "envelope">>;
  scannedTxs: number;
  scannedAt: string;
}

/** Messages to (and from) `address`, found by the recipient addresses each envelope header names in clear. */
export async function listInbox(address: string): Promise<InboxListing> {
  assertAddress(address);
  const [scan, key] = await Promise.all([scanEnvelopes(), lookupRecipient(address)]);
  return inboxFor(address, scan.items, key.fingerprint, { scannedTxs: scan.scannedTxs, at: scan.at });
}

/** Pure part of `listInbox` (exported for tests). */
export function inboxFor(
  address: string,
  items: PostedEnvelope[],
  currentFingerprint: string | null,
  scan: { scannedTxs: number; at: number }
): InboxListing {
  const received = items
    .filter((e) => e.recipients.some((r) => r.member === address))
    .map((e) => {
      const mine = e.recipients.find((r) => r.member === address)!;
      return { ...e, sealedToCurrentKey: currentFingerprint ? mine.fingerprint === currentFingerprint : null };
    });
  const sent = items.filter((e) => e.poster === address).map(({ envelope: _e, ...rest }) => rest);
  return {
    address,
    rollupId: INBOX_ROLLUP_ID,
    chainId: CHAIN_ID,
    currentKey: { registered: Boolean(currentFingerprint), fingerprint: currentFingerprint },
    received,
    sent,
    scannedTxs: scan.scannedTxs,
    scannedAt: new Date(scan.at).toISOString(),
  };
}

/* ------------------------------------------------------------------------ */
/* Building the unsigned post                                                */
/* ------------------------------------------------------------------------ */

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decode the base64 envelope the browser sends, refusing anything that is not a postable envelope. */
export function decodeEnvelopeInput(envelopeB64: unknown, maxBytes = QLEDGER_MAX_POST_BYTES): { bytes: Uint8Array; env: Envelope } {
  if (typeof envelopeB64 !== "string" || !envelopeB64) throw new InboxInputError("envelope (base64) is required.");
  if (envelopeB64.length > Math.ceil(maxBytes / 3) * 4 + 8) throw new InboxInputError(`The envelope is over the ${maxBytes}-byte limit of a qledger-v1 post.`);
  if (envelopeB64.length % 4 !== 0 || !B64_RE.test(envelopeB64)) throw new InboxInputError("envelope is not valid base64.");
  const bytes = new Uint8Array(Buffer.from(envelopeB64, "base64"));
  if (bytes.length > maxBytes) throw new InboxInputError(`The envelope is ${bytes.length} bytes, over the ${maxBytes}-byte limit of a qledger-v1 post.`);
  if (!isEnvelopeBytes(bytes)) throw new InboxInputError("Not an ML-KEM envelope: the inbox posts only sealed envelopes, never plain data.");
  let env: Envelope;
  try {
    env = parseEnvelope(bytes);
  } catch (e) {
    throw new InboxInputError(`Not a valid ML-KEM envelope (${e instanceof Error ? e.message : String(e)}).`);
  }
  return { bytes, env };
}

/**
 * An unsigned MsgPostRollupData that posts an envelope sealed in the browser. Refused unless it is
 * a well-formed envelope within the post limit, at the rollup's epoch, and every recipient entry
 * names a canonical qor1 address and the ML-KEM key that address has registered now.
 */
export async function buildInboxPost(address: string, envelopeB64: unknown): Promise<UnsignedTx & { envelopeSha256: string }> {
  assertAddress(address);
  const rollup = await inboxRollup();
  if (rollup.status !== "active") throw new InboxInputError(`${rollup.rollupId} is ${rollup.status}; it takes no posts now.`);
  if (rollup.executionVm !== "qledger-v1" || rollup.sequencing !== "based") {
    throw new InboxInputError(`${rollup.rollupId} is not a based qledger-v1 rollup, so the inbox cannot post to it.`);
  }
  if (rollup.privacy) throw new InboxInputError(`${rollup.rollupId} is a private rollup; its posts must be sealed to its members, not to any address.`);
  const { bytes, env } = decodeEnvelopeInput(envelopeB64, rollup.maxPostBytes);
  if (Number(env.epoch) !== rollup.epoch) throw new InboxInputError(`The envelope is for epoch ${env.epoch}; ${rollup.rollupId} is at ${rollup.epoch}.`);

  const members = env.entries.map((e) => e.member);
  if (new Set(members).size !== members.length) throw new InboxInputError("The envelope names a recipient twice.");
  for (const m of members) if (!isCanonicalQorAddress(m)) throw new InboxInputError(`Recipient "${m.slice(0, 64)}" is not a canonical qor1 address.`);
  const keys = await Promise.all(members.map((m) => lookupRecipient(m)));
  env.entries.forEach((e, i) => {
    const k = keys[i];
    if (!k.registered) throw new InboxInputError(`${e.member} has no ML-KEM-1024 key on chain; nobody could open this.`);
    if (k.fingerprint !== bytesToHex(e.fingerprint)) {
      throw new InboxInputError(`The envelope's key for ${e.member} is not the key that address has registered now. Look the recipient up again and re-seal.`);
    }
  });

  const msg = postRollupDataMsg({ poster: address, rollupId: rollup.rollupId, data: bytes });
  const cost = costOf(bytes.length, rollup.feePerByte);
  const envelopeSha256 = bytesToHex(postedDataHash(bytes));
  return {
    chainId: CHAIN_ID,
    messages: [{ typeUrl: msg.typeUrl, value: Buffer.from(registry.encode(msg as never)).toString("base64") }],
    memo: "Qorva inbox: ML-KEM-1024 sealed message",
    gasLimit: cost.gasLimit,
    summary: `Post a message sealed with ML-KEM-1024 to ${members.length === 1 ? members[0] : `${members.length} recipients`} on ${rollup.rollupId}. Only the recipient's key can open it.`,
    details: {
      message: msg.typeUrl,
      rollup: rollup.rollupId,
      recipients: members.join(", "),
      "envelope bytes": bytes.length,
      "envelope sha-256": `0x${envelopeSha256.slice(0, 16)}…`,
      "posted-data fee": `${uqorToQor(String(cost.dataFeeUqor))} QOR (${cost.billableBytes} billable bytes × ${rollup.feePerByte} uqor)`,
      "gas fee (estimate)": `≈ ${uqorToQor(String(cost.gasFeeUqor))} QOR (QoreX sets it)`,
    },
    envelopeSha256,
  };
}
