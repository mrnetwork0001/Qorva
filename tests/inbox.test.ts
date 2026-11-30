import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  bytesToHex,
  createRdkRegistry,
  kemKeyFingerprint,
  kemKeypairFromSeed as sdkKeypair,
  openEnvelope as sdkOpen,
  parseEnvelope as sdkParse,
  postRollupDataMsg,
  postedDataHash,
  sealEnvelope as sdkSeal,
  QLEDGER_MAX_POST_BYTES,
} from "@qorechain/rdk";
import {
  envelopeSize,
  encodeMessage,
  decodePlaintext,
  kemFingerprint,
  openEnvelope as webOpen,
  parseEnvelope as webParse,
  readKeyFile,
  sealEnvelope as webSeal,
  toBase64,
  toHex,
  verifyUnsignedPost,
  KEY_FILE_KIND,
} from "../src/components/inbox/envelope";
import { InboxInputError, costOf, decodeEnvelopeInput, envelopesInTx, inboxFor } from "../src/lib/inbox";

/**
 * The browser seals with @noble/post-quantum + WebCrypto (src/components/inbox/envelope.ts); the
 * chain's tooling uses @qorechain/rdk. These tests prove the two are the same format, byte for
 * byte, in both directions, and that the inbox finds a message's recipients from its header.
 */

const chainId = "qorechain-diana";
const rollupId = "qorva-l2";
const alice = "qor1svla8sel903wmht50367j4m6w8xxuy693ys9k5";
const bob = "qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg";

function person(member: string) {
  const seed = new Uint8Array(randomBytes(64));
  const { publicKey, secretKey } = sdkKeypair(seed);
  return { member, seed, publicKey, secretKey };
}

/** A deterministic random source, so both implementations can be fed the same coins. */
function coins(seedByte: number) {
  let ctr = 0;
  return (n: number) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = (seedByte * 31 + ctr++ * 7 + i) & 0xff;
    return out;
  };
}

describe("browser envelope ↔ @qorechain/rdk", () => {
  const A = person(alice);
  const B = person(bob);
  const text = "Meet at block 11,050,000. Bring the ML-KEM seed, not the mnemonic. ✓ ünïcode";

  it("is byte-identical to the SDK for the same randomness (1 and 2 recipients)", async () => {
    for (const recips of [[A], [A, B]]) {
      const recipients = recips.map((p) => ({ member: p.member, encapsulationKey: p.publicKey }));
      const plaintext = new TextEncoder().encode(text);
      const fromSdk = sdkSeal({ chainId, rollupId, epoch: 0, recipients, plaintext, random: coins(7) });
      const fromWeb = await webSeal({ chainId, rollupId, epoch: 0, recipients, plaintext, random: coins(7) });
      expect(toHex(fromWeb)).toBe(bytesToHex(fromSdk));
      expect(fromWeb.length).toBe(envelopeSize(recips.map((p) => p.member), plaintext.length));
    }
  });

  it("SDK opens what the browser sealed (seed and expanded secret key)", async () => {
    const pt = encodeMessage({ from: bob, sentAt: "2026-11-30T00:00:00.000Z", text });
    const env = await webSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: toHex(A.publicKey) }], plaintext: pt });
    expect(sdkParse(env).entries.map((e) => e.member)).toEqual([alice]);
    expect(bytesToHex(sdkParse(env).entries[0].fingerprint)).toBe(bytesToHex(kemKeyFingerprint(A.publicKey)));
    const out = sdkOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: A.seed });
    expect(new TextDecoder().decode(out)).toBe(new TextDecoder().decode(pt));
    const out2 = sdkOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: A.secretKey });
    expect(bytesToHex(out2)).toBe(bytesToHex(pt));
    const d = decodePlaintext(out);
    expect(d.kind).toBe("message");
    if (d.kind === "message") expect(d.message.text).toBe(text);
  });

  it("the browser opens what the SDK sealed (as every recipient)", async () => {
    const pt = new TextEncoder().encode(text);
    const env = sdkSeal({
      chainId,
      rollupId,
      epoch: 0,
      recipients: [A, B].map((p) => ({ member: p.member, encapsulationKey: bytesToHex(p.publicKey) })),
      plaintext: pt,
    });
    for (const who of [A, B]) {
      const out = await webOpen({ envelope: env, chainId, rollupId, member: who.member, decapsulationKey: who.seed });
      expect(new TextDecoder().decode(out)).toBe(text);
    }
    const out3 = await webOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: A.secretKey });
    expect(new TextDecoder().decode(out3)).toBe(text);
    // Both parsers agree on every field.
    const w = webParse(env);
    const s = sdkParse(env);
    expect(w.epoch).toBe(s.epoch);
    expect(toHex(w.header)).toBe(bytesToHex(s.header));
    expect(toHex(w.ciphertext)).toBe(bytesToHex(s.ciphertext));
    expect(w.entries.map((e) => [e.member, toHex(e.fingerprint)])).toEqual(s.entries.map((e) => [e.member, bytesToHex(e.fingerprint)]));
    expect(toHex(await kemFingerprint(A.publicKey))).toBe(bytesToHex(kemKeyFingerprint(A.publicKey)));
  });

  it("a wrong key, a non-recipient, another rollup or a flipped byte does not open", async () => {
    const env = await webSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: A.publicKey }], plaintext: new TextEncoder().encode(text) });
    const stranger = new Uint8Array(randomBytes(64));
    await expect(webOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: B.seed })).rejects.toThrow(/does not open/);
    await expect(webOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: stranger })).rejects.toThrow();
    expect(() => sdkOpen({ envelope: env, chainId, rollupId, member: alice, decapsulationKey: B.seed })).toThrow();
    await expect(webOpen({ envelope: env, chainId, rollupId, member: bob, decapsulationKey: B.seed })).rejects.toThrow(/no entry/);
    await expect(webOpen({ envelope: env, chainId, rollupId: "other-rollup", member: alice, decapsulationKey: A.seed })).rejects.toThrow();
    const bad = env.slice();
    bad[bad.length - 1] ^= 1;
    await expect(webOpen({ envelope: bad, chainId, rollupId, member: alice, decapsulationKey: A.seed })).rejects.toThrow();
    // SDK-sealed, wrong key, browser opener.
    const env2 = sdkSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: A.publicKey }], plaintext: new Uint8Array([1, 2, 3]) });
    await expect(webOpen({ envelope: env2, chainId, rollupId, member: alice, decapsulationKey: B.seed })).rejects.toThrow();
  });

  it("reads the key file My account saves, and refuses a damaged one", async () => {
    const file = JSON.stringify({ kind: KEY_FILE_KIND, address: alice, seedHex: toHex(A.seed), publicKeyHex: toHex(A.publicKey) });
    const k = await readKeyFile(file);
    expect(toHex(k.publicKey)).toBe(toHex(A.publicKey));
    expect(k.fingerprintHex).toBe(bytesToHex(kemKeyFingerprint(A.publicKey)));
    expect(k.address).toBe(alice);
    await expect(readKeyFile(JSON.stringify({ kind: KEY_FILE_KIND, seedHex: toHex(A.seed), publicKeyHex: toHex(B.publicKey) }))).rejects.toThrow(/damaged/);
    await expect(readKeyFile(JSON.stringify({ kind: "something-else", seedHex: toHex(A.seed) }))).rejects.toThrow(/Not a Qorva/);
  });
});

describe("inbox server", () => {
  const A = person(alice);
  const B = person(bob);

  it("finds recipients on a crafted envelope posted in an indexed tx (also inside authz MsgExec)", async () => {
    const env = await webSeal({
      chainId,
      rollupId,
      epoch: 0,
      recipients: [{ member: alice, encapsulationKey: A.publicKey }, { member: bob, encapsulationKey: B.publicKey }],
      plaintext: encodeMessage({ from: bob, sentAt: "2026-11-30T00:00:00Z", text: "hi" }),
    });
    const dataHash = bytesToHex(postedDataHash(env));
    const plain = Buffer.from("qledger-ish payload").toString("base64");
    const tx = {
      txhash: "ABC",
      height: "11040400",
      timestamp: "2026-11-30T18:00:00Z",
      code: 0,
      tx: {
        body: {
          messages: [
            { "@type": "/qorechain.rdk.v1.MsgPostRollupData", poster: bob, rollup_id: rollupId, data: plain },
            {
              "@type": "/cosmos.authz.v1beta1.MsgExec",
              msgs: [{ "@type": "/qorechain.rdk.v1.MsgPostRollupData", poster: bob, rollup_id: rollupId, data: Buffer.from(env).toString("base64") }],
            },
          ],
        },
      },
      events: [
        { type: "rdk_data_posted", attributes: [{ key: "rollup_id", value: rollupId }, { key: "sequence", value: "6" }, { key: "data_hash", value: bytesToHex(postedDataHash(Buffer.from(plain, "base64"))) }, { key: "poster", value: bob }] },
        { type: "rdk_data_posted", attributes: [{ key: "rollup_id", value: rollupId }, { key: "sequence", value: "7" }, { key: "data_hash", value: dataHash }, { key: "poster", value: bob }] },
      ],
    };
    const found = envelopesInTx(tx, rollupId);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ tx: "ABC", height: 11040400, sequence: 7, poster: bob, bytes: env.length, dataHash });
    expect(found[0].recipients.map((r) => r.member)).toEqual([alice, bob]);
    expect(envelopesInTx(tx, "another-rollup")).toHaveLength(0);
    expect(envelopesInTx({ ...tx, code: 5 }, rollupId)).toHaveLength(0);

    const forAlice = inboxFor(alice, found, bytesToHex(kemKeyFingerprint(A.publicKey)), { scannedTxs: 1, at: 0 });
    expect(forAlice.received).toHaveLength(1);
    expect(forAlice.received[0].sealedToCurrentKey).toBe(true);
    expect(forAlice.sent).toHaveLength(0);
    const forBob = inboxFor(bob, found, bytesToHex(kemKeyFingerprint(A.publicKey)), { scannedTxs: 1, at: 0 });
    expect(forBob.received[0].sealedToCurrentKey).toBe(false); // bob's entry is for B's key, not A's
    expect(forBob.sent).toHaveLength(1);
    expect(inboxFor("qor1someoneelse", found, null, { scannedTxs: 1, at: 0 }).received).toHaveLength(0);

    // The listed envelope opens in the browser for the recipient.
    const out = await webOpen({ envelope: Buffer.from(found[0].envelope, "base64"), chainId, rollupId, member: alice, decapsulationKey: A.seed });
    const d = decodePlaintext(out);
    expect(d.kind === "message" && d.message.text).toBe("hi");
  });

  it("refuses oversize and non-envelope payloads before building anything", async () => {
    const ok = await webSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: A.publicKey }], plaintext: new Uint8Array(10) });
    expect(decodeEnvelopeInput(toBase64(ok)).bytes.length).toBe(ok.length);
    expect(() => decodeEnvelopeInput(Buffer.from("not an envelope at all").toString("base64"))).toThrow(InboxInputError);
    const truncated = ok.slice(0, 200);
    expect(() => decodeEnvelopeInput(toBase64(truncated))).toThrow(/Not a valid ML-KEM envelope/);
    const big = await webSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: A.publicKey }], plaintext: new Uint8Array(QLEDGER_MAX_POST_BYTES) });
    expect(() => decodeEnvelopeInput(toBase64(big))).toThrow(/limit/);
    expect(() => decodeEnvelopeInput("@@@@")).toThrow(/base64/);
    expect(() => decodeEnvelopeInput(42)).toThrow(/required/);
  });

  it("the unsigned message carries exactly the sealed bytes (and the browser check catches a swap)", async () => {
    const env = await webSeal({ chainId, rollupId, epoch: 0, recipients: [{ member: alice, encapsulationKey: A.publicKey }], plaintext: new Uint8Array(5) });
    const msg = postRollupDataMsg({ poster: bob, rollupId, data: env });
    const tx = { messages: [{ typeUrl: msg.typeUrl, value: Buffer.from(createRdkRegistry().encode(msg as never)).toString("base64") }] };
    expect(verifyUnsignedPost(tx, { poster: bob, rollupId, envelope: env })).toBeUndefined();
    const other = env.slice();
    other[100] ^= 1;
    expect(verifyUnsignedPost(tx, { poster: bob, rollupId, envelope: other })).toMatch(/differ/);
    expect(verifyUnsignedPost(tx, { poster: alice, rollupId, envelope: env })).toMatch(/poster/);
  });

  it("prices a post with the chain's rule (10 uqor per billable byte, at least 1 KiB)", () => {
    expect(costOf(37, 10).dataFeeUqor).toBe(10_240); // matches rdk_data_posted fee=10240uqor for a 37-byte post
    expect(costOf(3783, 10).dataFeeUqor).toBe(37_830); // matches fee=37830uqor on qorva-l2 seq 3
    expect(costOf(1772, 10).dataFeeUqor).toBe(17_720);
  });
});
