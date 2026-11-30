import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  QledgerLedger,
  bytesToHex,
  createRdkClient,
  encodeQledgerDeposit,
  executeQledger,
  kemKeyFingerprint,
  kemKeypairFromSeed,
  openEnvelope,
  parseEnvelope,
  QLEDGER_MAX_POST_BYTES,
  sealEnvelope,
  type QledgerEntry,
} from "@qorechain/rdk";
import { fetchWholeInbox, REPLAY_CHAIN_ID } from "../src/lib/replay-engine";
import { claimOf, fetchPostedPayload, flipLastByte, isFraud, rebuildBatchContext } from "../src/lib/watchtower";

/**
 * Proves Qorva's two drills without spending anything:
 *  1. the watchtower path on a REAL finalized batch of a live testnet qledger-v1
 *     rollup: the honest claim is not provable as fraud, the same claim with one
 *     state-root byte flipped is;
 *  2. ML-KEM-1024 envelopes: only a recipient's key opens them, and qledger-v1
 *     executes an envelope post as a no-op (it cannot break the next batch).
 *
 * Override the live rollup with QORVA_TEST_ROLLUP=<id> (default vigil-pay-1).
 */

const ROLLUP = process.env.QORVA_TEST_ROLLUP || "vigil-pay-1";
const rest = createRdkClient({ network: "testnet" }).rest;
const NET_TIMEOUT = 240_000;

describe("watchtower fraud proof on a real testnet batch", () => {
  it(
    `rebuilds a finalized ${ROLLUP} batch from chain; honest claim is not fraud, a forged root is`,
    async () => {
      const batches = await rest.listBatches(ROLLUP);
      const final = batches
        .filter((b) => String(b.status).toLowerCase().includes("final") && b.txCount > 0 && b.batchIndex > 0)
        .sort((a, b) => b.batchIndex - a.batchIndex);
      expect(final.length).toBeGreaterThan(0);
      const target = final[0];

      const inbox = await fetchWholeInbox(rest, ROLLUP);
      const ctx = await rebuildBatchContext(rest, ROLLUP, target.batchIndex, { inbox });

      // The independent rebuild reproduces exactly what the chain settled.
      expect(ctx.parentBatches).toBe(target.batchIndex);
      expect(ctx.entries.length).toBe(target.inboxEnd - target.inboxStart);
      expect(`${bytesToHex(ctx.honest.stateRoot)}`).toBe(target.stateRoot.replace(/^0x/, "").toLowerCase());

      // Honest claim: the proof decides "no fraud".
      expect(isFraud(ROLLUP, ctx.claim, ctx.proof)).toBe(false);

      // Forged claim: same batch, one byte of the state root flipped (the workshop's cheat).
      const forged = { ...claimOf(ctx.batch), stateRoot: flipLastByte(ctx.claim.stateRoot as Uint8Array) };
      expect(isFraud(ROLLUP, forged, ctx.proof)).toBe(true);

      // A forged withdrawals root is fraud too.
      const forgedW = { ...claimOf(ctx.batch), withdrawalsRoot: new Uint8Array(32).fill(7) };
      expect(isFraud(ROLLUP, forgedW, ctx.proof)).toBe(true);

      // A proof about a different inbox range is refused (the chain refuses such a challenge).
      const shifted = { ...ctx.claim, inboxEnd: BigInt(target.inboxEnd) + 1n };
      expect(() => isFraud(ROLLUP, shifted, ctx.proof)).toThrow();
    },
    NET_TIMEOUT
  );

  it(
    "reads a posted payload back from its transaction and matches the chain's data hash",
    async () => {
      const txs = (await rest.searchTxs(`rdk_data_posted.rollup_id='${ROLLUP}'`, { maxPages: 1 })) as Array<{ txhash?: string }>;
      expect(txs.length).toBeGreaterThan(0);
      const got = await fetchPostedPayload(rest, String(txs[0].txhash), ROLLUP);
      expect(got.payload.length).toBeGreaterThan(0);
      expect(got.dataHash).toMatch(/^[0-9a-f]{64}$/);
      expect(got.sequence).not.toBeNull();
    },
    NET_TIMEOUT
  );
});

describe("ML-KEM-1024 sealed posts", () => {
  const chainId = REPLAY_CHAIN_ID;
  const rollupId = "qorva-l2";
  const alice = { member: "qor1aliceexamplexxxxxxxxxxxxxxxxxxxxxxxxx", seed: randomBytes(64) };
  const bob = { member: "qor1bobexamplexxxxxxxxxxxxxxxxxxxxxxxxxxx", seed: randomBytes(64) };
  const kA = kemKeypairFromSeed(alice.seed);
  const kB = kemKeypairFromSeed(bob.seed);
  const manifest = JSON.stringify({ schema: "qorva.sealed-manifest/v1", batch: 3, stateRoot: "ab".repeat(32) });
  // NB: sealEnvelope reads a *string* plaintext as hex, so text must be passed as bytes.
  const plaintext = new TextEncoder().encode(manifest);

  it("round-trips for the recipient and fails for any other key", () => {
    const env = sealEnvelope({
      chainId,
      rollupId,
      epoch: 0,
      recipients: [{ member: alice.member, encapsulationKey: kA.publicKey }],
      plaintext,
    });
    expect(env.length).toBeLessThanOrEqual(QLEDGER_MAX_POST_BYTES);
    const parsed = parseEnvelope(env);
    expect(parsed.entries).toHaveLength(1);
    expect(bytesToHex(parsed.entries[0].fingerprint)).toBe(bytesToHex(kemKeyFingerprint(kA.publicKey)));

    const out = openEnvelope({ envelope: env, chainId, rollupId, member: alice.member, decapsulationKey: alice.seed });
    expect(new TextDecoder().decode(out)).toBe(manifest);
    // Expanded secret key works as well as the seed.
    const out2 = openEnvelope({ envelope: env, chainId, rollupId, member: alice.member, decapsulationKey: kA.secretKey });
    expect(new TextDecoder().decode(out2)).toBe(manifest);

    // Bob's key, claiming Alice's entry: refused.
    expect(() => openEnvelope({ envelope: env, chainId, rollupId, member: alice.member, decapsulationKey: bob.seed })).toThrow();
    // Bob is not a recipient at all: refused.
    expect(() => openEnvelope({ envelope: env, chainId, rollupId, member: bob.member, decapsulationKey: bob.seed })).toThrow();
    // Bound to the rollup: the same envelope does not open under another rollup id.
    expect(() =>
      openEnvelope({ envelope: env, chainId, rollupId: "other-rollup", member: alice.member, decapsulationKey: alice.seed })
    ).toThrow();
    // Tampering with the ciphertext is detected (AES-GCM).
    const bad = env.slice();
    bad[bad.length - 1] ^= 1;
    expect(() => openEnvelope({ envelope: bad, chainId, rollupId, member: alice.member, decapsulationKey: alice.seed })).toThrow();
  });

  it("seals to two registered keys; each opens it, and it fits one qledger post", () => {
    const env = sealEnvelope({
      chainId,
      rollupId,
      epoch: 0,
      recipients: [
        { member: alice.member, encapsulationKey: kA.publicKey },
        { member: bob.member, encapsulationKey: kB.publicKey },
      ],
      plaintext,
    });
    expect(env.length).toBeLessThanOrEqual(QLEDGER_MAX_POST_BYTES);
    for (const who of [alice, bob]) {
      const out = openEnvelope({ envelope: env, chainId, rollupId, member: who.member, decapsulationKey: who.seed });
      expect(new TextDecoder().decode(out)).toBe(manifest);
    }
  });

  it("is a no-op entry for qledger-v1 execution (does not change the state root)", () => {
    const env = sealEnvelope({
      chainId,
      rollupId,
      epoch: 0,
      recipients: [{ member: alice.member, encapsulationKey: kA.publicKey }],
      plaintext,
    });
    const account = new Uint8Array(32).fill(9);
    const deposit: QledgerEntry = { height: 1n, poster: "deposit:qor1x", payload: encodeQledgerDeposit(account, 5_000_000n) };
    const post: QledgerEntry = { height: 2n, poster: "qor1poster", payload: env };

    const a = new QledgerLedger();
    const withEnvelope = executeQledger({ chainId, rollupId }, a, [deposit, post]);
    const b = new QledgerLedger();
    const without = executeQledger({ chainId, rollupId }, b, [deposit]);
    expect(bytesToHex(withEnvelope.stateRoot)).toBe(bytesToHex(without.stateRoot));
    expect(withEnvelope.withdrawals).toHaveLength(0);
  });
});
