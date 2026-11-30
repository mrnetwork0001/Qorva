import { describe, expect, it } from "vitest";
import {
  QledgerLedger,
  bytesToHex,
  createRdkClient,
  createRdkRegistry,
  encodeQledgerDeposit,
  encodeQledgerTx,
  executeQledger,
  hexToBytes,
  qledgerKeypairFromSeed,
  qledgerWithdrawalLeaf,
  qledgerWithdrawalProof,
  qledgerWithdrawalsRoot,
  qorehash,
  signQledgerTx,
  verifyBinaryMerkleProof,
  type BatchView,
  type QledgerEntry,
  type QledgerWithdrawal,
} from "@qorechain/rdk";
import {
  EXITS_CHAIN_ID,
  applyBatches,
  buildClaim,
  ensureIndexed,
  executedWithdrawals,
  findExits,
  indexedWithdrawals,
  verifyWithdrawalProof,
} from "../src/lib/exits";

/**
 * The exit assistant, without spending anything:
 *  - unit: Merkle proofs for a crafted withdrawal set verify (and tampered ones do not), and a
 *    crafted qledger-v1 ledger's withdrawals are found for their recipient;
 *  - live: real testnet withdrawals are found for a real recipient, claimed ones match the chain's
 *    `rdk_withdrawal_executed` events, every replayed proof verifies against the root the chain
 *    stored, and a built claim decodes to the right MsgExecuteWithdrawal.
 *
 * Override the live address/rollup with QORVA_EXITS_ADDRESS / QORVA_EXITS_ROLLUP.
 */

const R = "exits-unit-1";
const A1 = "qor1jud6h285leqqpy282c5l7su96xrcveuuvutpue";
const A2 = "qor1dhwz3857y8tqn0thymm58nx0r2a6n8vw9vkgfm";
const NET = 300_000;

/** The SDK's generic Merkle verifier, configured as the chain's tree: no leaf re-hash, SHAKE-256 nodes. */
const sdkVerify = (rollupId: string, w: QledgerWithdrawal, proof: Uint8Array[], root: Uint8Array) =>
  verifyBinaryMerkleProof(
    qledgerWithdrawalLeaf(EXITS_CHAIN_ID, rollupId, w.index, w.recipient, w.amount),
    Number(w.index % (1n << BigInt(proof.length))),
    proof,
    root,
    { hashLeaves: false, hash: (d) => qorehash(d) }
  );

describe("withdrawal proofs (unit)", () => {
  // Global indices that do not start at 0, as on a rollup with earlier batches: leaves sit at index mod 8.
  const ws: QledgerWithdrawal[] = [
    { index: 12n, recipient: A1, amount: 1_000_000n },
    { index: 13n, recipient: A2, amount: 250_000n },
    { index: 14n, recipient: A1, amount: 3n },
    { index: 15n, recipient: A2, amount: 99_999_999n },
    { index: 16n, recipient: A1, amount: 500_000n },
  ];
  const root = qledgerWithdrawalsRoot(EXITS_CHAIN_ID, R, ws);

  it("every withdrawal's proof verifies against the set's root, by Qorva's and the SDK's verifier", () => {
    expect(root.length).toBe(32);
    ws.forEach((w, i) => {
      const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, R, ws, i);
      expect(proof.length).toBe(3);
      expect(verifyWithdrawalProof(R, w, proof, root)).toBe(true);
      expect(verifyWithdrawalProof(R, w, proof, `0x${bytesToHex(root)}`)).toBe(true);
      expect(sdkVerify(R, w, proof, root)).toBe(true);
    });
  });

  it("a tampered amount, recipient, index, rollup, chain or sibling does not verify", () => {
    const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, R, ws, 1);
    const w = ws[1];
    expect(verifyWithdrawalProof(R, { ...w, amount: w.amount + 1n }, proof, root)).toBe(false);
    expect(verifyWithdrawalProof(R, { ...w, recipient: A1 }, proof, root)).toBe(false);
    expect(verifyWithdrawalProof(R, { ...w, index: 14n }, proof, root)).toBe(false);
    expect(verifyWithdrawalProof("other-rollup", w, proof, root)).toBe(false);
    expect(verifyWithdrawalProof(R, w, proof, root, false, "qorechain-mainnet")).toBe(false);
    const bad = proof.map((p) => p.slice());
    bad[2][0] ^= 1;
    expect(verifyWithdrawalProof(R, w, bad, root)).toBe(false);
    expect(verifyWithdrawalProof(R, w, proof, "")).toBe(false);
  });

  it("a batch with one withdrawal has an empty proof whose leaf is the root (as the chain's real claims carry)", () => {
    const one = [{ index: 107n, recipient: A2, amount: 500_000n }];
    const r = qledgerWithdrawalsRoot(EXITS_CHAIN_ID, R, one);
    const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, R, one, 0);
    expect(proof).toEqual([]);
    expect(verifyWithdrawalProof(R, one[0], proof, r)).toBe(true);
  });

  it("finds a crafted ledger's withdrawals for their recipient, with proofs against each batch's root", () => {
    const env = { chainId: EXITS_CHAIN_ID, rollupId: R };
    const alice = qledgerKeypairFromSeed(new Uint8Array(32).fill(7));
    const sign = (nonce: number, amount: bigint, recipient: string) =>
      encodeQledgerTx(signQledgerTx({ ...env, secretKey: alice.secretKey, publicKey: alice.publicKey, nonce, amount, recipient }));
    const inbox: QledgerEntry[] = [
      { height: 1, poster: "deposit:qor1x", payload: encodeQledgerDeposit(alice.accountId, 10_000_000n) },
      { height: 2, poster: "qor1poster", payload: sign(0, 1_000_000n, A1) },
      { height: 3, poster: "qor1poster", payload: sign(1, 2_000_000n, A2) },
      { height: 4, poster: "qor1poster", payload: sign(2, 99_000_000n, A1) }, // overdraws: a no-op, no withdrawal
      { height: 5, poster: "qor1poster", payload: sign(2, 3_000_000n, A1) },
    ];
    // What an honest sequencer settles: batch 0 = entries 1..3, batch 1 = entries 4..5.
    const ranges = [
      [0, 3],
      [3, 5],
    ];
    const truth = new QledgerLedger();
    const batches: BatchView[] = ranges.map(([from, to], i) => {
      const prev = bytesToHex(truth.root());
      const res = executeQledger(env, truth, inbox.slice(from, to));
      return {
        rollupId: R, batchIndex: i, stateRoot: bytesToHex(res.stateRoot), prevStateRoot: prev, txCount: to - from, dataHash: "",
        proofType: "fraud", status: "finalized", submittedAt: 100 + i, finalizedAt: 200 + i, withdrawalsRoot: bytesToHex(res.withdrawalsRoot),
        submittedTime: 0, inboxStart: from, inboxEnd: to, withdrawalsRootReduced: false,
      };
    });

    const idx = {
      rollupId: R, ledger: new QledgerLedger(), seq: 0, lastBatch: -1,
      pending: new Map(inbox.map((e, i) => [i + 1, e])),
      batches: new Map(), open: new Set<number>(), byRecipient: new Map(), withdrawalsTotal: 0, divergedBatches: [] as number[],
    };
    expect(applyBatches(idx, batches)).toEqual({ applied: 2 });
    expect(idx.divergedBatches).toEqual([]);
    expect(idx.withdrawalsTotal).toBe(3);
    expect(idx.pending.size).toBe(0);

    const mine = idx.byRecipient.get(A1)!;
    expect(mine.map((m: { batchIndex: number }) => m.batchIndex)).toEqual([0, 1]);
    const found = mine.map(({ batchIndex, pos }: { batchIndex: number; pos: number }) => {
      const rec = idx.batches.get(batchIndex);
      const w = rec.withdrawals[pos] as QledgerWithdrawal;
      const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, R, rec.withdrawals, pos);
      expect(verifyWithdrawalProof(R, w, proof, batches[batchIndex].withdrawalsRoot)).toBe(true);
      return [w.index, w.amount];
    });
    // Global indices: 0 (batch 0, A1), 1 (batch 0, A2), 2 (batch 1, A1). The overdraw took no index.
    expect(found).toEqual([
      [0n, 1_000_000n],
      [2n, 3_000_000n],
    ]);
    expect(idx.byRecipient.get(A2)!.length).toBe(1);

    // A batch whose inbox entry is missing stops the replay instead of guessing.
    const gap = { ...idx, ledger: new QledgerLedger(), seq: 0, lastBatch: -1, pending: new Map([[1, inbox[0]]]), batches: new Map(), byRecipient: new Map(), withdrawalsTotal: 0, divergedBatches: [] };
    expect(applyBatches(gap, batches).stopped).toMatch(/Inbox entry 2/);
  });
});

describe("exit assistant on the live testnet", () => {
  const ADDRESS = process.env.QORVA_EXITS_ADDRESS || A1;
  const ROLLUP = process.env.QORVA_EXITS_ROLLUP || "setoff-1";
  const rest = createRdkClient({ network: "testnet" }).rest;

  it(
    `finds every withdrawal ${ADDRESS.slice(0, 12)}… received on ${ROLLUP}, and its paid ones match the chain's events`,
    async () => {
      await ensureIndexed(ROLLUP, { force: true });
      const report = await findExits(ADDRESS, { only: [ROLLUP], waitMs: NET });
      const scan = report.rollups.find((r) => r.rollupId === ROLLUP)!;
      expect(scan.phase).toBe("ready");
      expect(report.claimLookup.ok).toBe(true);

      const items = report.items.filter((i) => i.rollupId === ROLLUP);
      expect(items.length).toBeGreaterThan(0);
      expect(scan.forAddress).toBe(items.length);
      for (const i of items) {
        expect(i.recipient).toBe(ADDRESS);
        expect(i.proof?.verified).toBe(true);
      }

      // Every withdrawal the chain says it paid to this address on this rollup is among them, as "claimed" with that tx.
      const paid = (await executedWithdrawals(ADDRESS)).filter((c) => c.rollupId === ROLLUP);
      expect(paid.length).toBeGreaterThan(0);
      for (const c of paid) {
        const it = items.find((i) => i.withdrawalIndex === c.withdrawalIndex && i.batchIndex === c.batchIndex)!;
        expect(it, `withdrawal #${c.withdrawalIndex}`).toBeTruthy();
        expect(it.status).toBe("claimed");
        expect(it.claimed?.tx).toBe(c.tx);
        expect(it.amountUqor).toBe(c.amount);
      }
    },
    NET
  );

  it(
    "every withdrawal replayed on wicketgate-pay proves against the withdrawals root the chain stored",
    async () => {
      await ensureIndexed("wicketgate-pay", { force: true });
      const x = indexedWithdrawals("wicketgate-pay")!;
      expect(x.phase).toBe("ready");
      expect(x.withdrawals.length).toBeGreaterThan(0);
      const byBatch = new Map<number, QledgerWithdrawal[]>();
      for (const w of x.withdrawals) byBatch.set(w.batchIndex, [...(byBatch.get(w.batchIndex) ?? []), w]);
      const chain = new Map((await rest.listBatches("wicketgate-pay")).map((b) => [b.batchIndex, b]));
      let multi = 0;
      for (const [bi, ws] of byBatch) {
        const stored = chain.get(bi)!.withdrawalsRoot;
        if (ws.length > 1) multi++;
        ws.forEach((w, i) => {
          const proof = qledgerWithdrawalProof(EXITS_CHAIN_ID, "wicketgate-pay", ws, i);
          expect(verifyWithdrawalProof("wicketgate-pay", w, proof, stored), `batch ${bi} withdrawal #${w.index}`).toBe(true);
        });
      }
      expect(multi).toBeGreaterThan(0); // some batches carry several withdrawals, so non-empty paths were checked
    },
    NET
  );

  it(
    "builds an unsigned MsgExecuteWithdrawal that decodes to the withdrawal and refuses a paid one",
    async () => {
      const ID = "wicketgate-pay";
      await ensureIndexed(ID, { force: true });
      const x = indexedWithdrawals(ID)!;
      const registry = createRdkRegistry();

      // A paid withdrawal is refused.
      const paidW = x.withdrawals.find((w) => w.batchStatus === "finalized" && w.index === 107n);
      if (paidW) await expect(buildClaim(paidW.recipient, ID, paidW.batchIndex, paidW.index)).rejects.toThrow(/already paid/);

      // Somebody else's withdrawal is refused.
      const any = x.withdrawals.find((w) => w.batchStatus === "finalized")!;
      const other = any.recipient === A1 ? A2 : A1;
      await expect(buildClaim(other, ID, any.batchIndex, any.index)).rejects.toThrow(/pays/);

      // The first finalized withdrawal nobody has claimed yet.
      let target: (typeof x.withdrawals)[number] | undefined;
      for (const w of x.withdrawals.filter((w) => w.batchStatus === "finalized")) {
        const paid = await executedWithdrawals(w.recipient);
        if (!paid.some((c) => c.rollupId === ID && c.withdrawalIndex === w.index.toString())) {
          target = w;
          break;
        }
      }
      if (!target) return; // every withdrawal on the rollup has been claimed; nothing left to build

      const tx = await buildClaim(target.recipient, ID, target.batchIndex, target.index);
      expect(tx.chainId).toBe("qorechain-diana");
      expect(tx.messages).toHaveLength(1);
      expect(tx.messages[0].typeUrl).toBe("/qorechain.rdk.v1.MsgExecuteWithdrawal");
      const msg = registry.decode({ typeUrl: tx.messages[0].typeUrl, value: Buffer.from(tx.messages[0].value, "base64") }) as {
        submitter: string; rollupId: string; batchIndex: bigint; withdrawalIndex: bigint; recipient: string; denom: string; amount: string; proof: Uint8Array[];
      };
      expect(msg.submitter).toBe(target.recipient);
      expect(msg.recipient).toBe(target.recipient);
      expect(msg.rollupId).toBe(ID);
      expect(BigInt(msg.batchIndex)).toBe(BigInt(target.batchIndex));
      expect(BigInt(msg.withdrawalIndex)).toBe(target.index);
      expect(msg.denom).toBe("uqor");
      expect(BigInt(msg.amount)).toBe(target.amount);

      // The proof inside the message verifies against the root the chain holds for the batch now.
      const live = await rest.getBatch(ID, target.batchIndex);
      expect(verifyWithdrawalProof(ID, target, msg.proof, live.withdrawalsRoot)).toBe(true);
      expect(sdkVerify(ID, target, msg.proof, hexToBytes(live.withdrawalsRoot.replace(/^0x/, "")))).toBe(true);
    },
    NET
  );
});
