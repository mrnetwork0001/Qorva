import { describe, it, expect } from "vitest";
import {
  QledgerLedger,
  qledgerKeypairFromSeed,
  signQledgerTx,
  encodeQledgerTx,
  encodeQledgerDeposit,
  executeQledger,
  hexToBech32,
  bytesToHex,
  QLEDGER_WITHDRAWAL_COUNTER_ID,
  type QledgerEntry,
} from "@qorechain/rdk";
import { stepEntries } from "../src/lib/batch-debugger";

const chainId = "qorechain-diana";
const rollupId = "debugger-test-1";
const env = { chainId, rollupId };

const seed = (n: number) => new Uint8Array(32).fill(n);
const alice = qledgerKeypairFromSeed(seed(1));
const bob = qledgerKeypairFromSeed(seed(2));
const carol = qledgerKeypairFromSeed(seed(3)); // never funded
const qorAddr = hexToBech32("11".repeat(20), "qor");

const dep = (account: Uint8Array, amount: bigint): QledgerEntry => ({
  height: 1,
  poster: "deposit:qor1depositor",
  payload: encodeQledgerDeposit(account, amount),
});
const post = (payload: Uint8Array): QledgerEntry => ({ height: 2, poster: "qor1poster", payload });
const transfer = (
  kp: typeof alice,
  nonce: number,
  amount: bigint,
  to: Uint8Array,
  bind: { chainId: string; rollupId: string } = env
) => post(encodeQledgerTx(signQledgerTx({ ...bind, secretKey: kp.secretKey, publicKey: kp.publicKey, nonce, amount, to })));
const withdraw = (kp: typeof alice, nonce: number, amount: bigint, recipient: string) =>
  post(encodeQledgerTx(signQledgerTx({ ...env, secretKey: kp.secretKey, publicKey: kp.publicKey, nonce, amount, recipient })));

describe("Batch debugger — per-entry reasons mirror executeQledger", () => {
  it("classifies every entry, explains each no-op, and chains per-step roots to the whole-batch root", () => {
    const parent = new QledgerLedger();
    executeQledger(env, parent, [dep(alice.accountId, 1_000n)]);

    const goodTransfer = transfer(alice, 0, 100n, bob.accountId);
    const badSig = (() => {
      const e = transfer(alice, 1, 5n, bob.accountId);
      const p = e.payload.slice();
      p[p.length - 10] ^= 0xff; // corrupt the ML-DSA-44 signature
      return post(p);
    })();
    const entries: QledgerEntry[] = [
      dep(bob.accountId, 50n), //                                          0 deposit, applied (creates bob)
      goodTransfer, //                                                        1 transfer, applied (alice n0 -> n1)
      goodTransfer, //                                                        2 replay of the same tx -> nonce-mismatch
      post(new TextEncoder().encode('{"hello":"rollup"}')), //               3 garbage -> undecodable
      badSig, //                                                              4 bad-signature
      transfer(alice, 1, 5n, bob.accountId, { chainId, rollupId: "other-rollup" }), // 5 wrong-binding
      transfer(carol, 0, 1n, alice.accountId), //                             6 insufficient-balance (carol has 0)
      transfer(alice, 1, 0n, bob.accountId), //                               7 zero-amount
      transfer(alice, 1, 10n, QLEDGER_WITHDRAWAL_COUNTER_ID), //              8 transfer-to-reserved-slot
      transfer(alice, 1, 7n, alice.accountId), //                             9 self-transfer: applied, nonce only
      withdraw(alice, 2, 25n, qorAddr), //                                    10 withdrawal, applied
      withdraw(alice, 3, 25n, qorAddr.toUpperCase()), //                      11 invalid-recipient (not canonical)
      dep(QLEDGER_WITHDRAWAL_COUNTER_ID, 9n), //                              12 deposit-to-reserved-slot
      { height: 3, poster: "deposit:qor1x", payload: new Uint8Array([1, 2, 3]) }, // 13 deposit-undecodable
      transfer(bob, 0, 151n, alice.accountId), //                             14 insufficient-balance (bob holds 150)
    ];

    const out = stepEntries(env, parent, entries, [{ chainId, rollupId: "other-rollup" }]);
    const s = out.steps;

    expect(s.map((x) => x.kind)).toEqual([
      "deposit", "transfer", "transfer", "garbage", "transfer", "transfer", "transfer", "transfer",
      "transfer", "transfer", "withdrawal", "withdrawal", "deposit", "garbage", "transfer",
    ]);
    expect(s.map((x) => x.reason ?? x.effect)).toEqual([
      "applied",
      "applied",
      "nonce-mismatch",
      "undecodable",
      "bad-signature",
      "wrong-binding",
      "insufficient-balance",
      "zero-amount",
      "transfer-to-reserved-slot",
      "applied",
      "applied",
      "invalid-recipient",
      "deposit-to-reserved-slot",
      "deposit-undecodable",
      "insufficient-balance",
    ]);
    expect(s.some((x) => x.reason === "not-determined")).toBe(false);

    // Deposit creates bob.
    expect(s[0].diff).toHaveLength(1);
    expect(s[0].diff[0]).toMatchObject({ accountIdHex: `0x${bytesToHex(bob.accountId)}`, before: null, created: true, after: { balance: "50", nonce: "0" } });

    // Transfer: alice 1000/0 -> 900/1, bob 50/0 -> 150/0.
    const t = Object.fromEntries(s[1].diff.map((d) => [d.accountIdHex, d]));
    expect(t[`0x${bytesToHex(alice.accountId)}`]).toMatchObject({ before: { balance: "1000", nonce: "0" }, after: { balance: "900", nonce: "1" } });
    expect(t[`0x${bytesToHex(bob.accountId)}`]).toMatchObject({ before: { balance: "50", nonce: "0" }, after: { balance: "150", nonce: "0" } });

    // No-ops write nothing and keep the root.
    for (const i of [2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14]) {
      expect(s[i].diff).toHaveLength(0);
      expect(s[i].rootAfter).toBe(s[i - 1].rootAfter);
    }

    // Self-transfer only advances the nonce.
    expect(s[9].note).toMatch(/Self-transfer/);
    expect(s[9].diff[0]).toMatchObject({ before: { balance: "900", nonce: "1" }, after: { balance: "900", nonce: "2" } });

    // Withdrawal: index 0, counter slot created, alice debited.
    expect(s[10].withdrawals).toEqual([{ index: 0n, recipient: qorAddr, amount: 25n }]);
    const counter = s[10].diff.find((d) => d.reserved);
    expect(counter).toMatchObject({ before: null, after: { balance: "1", nonce: "0" }, created: true });

    // Per-step roots chain to the whole-batch root.
    expect(s[s.length - 1].rootAfter).toBe(out.finalRoot);
    expect(out.finalRoot).toBe(out.wholeBatchRoot);
    expect(out.whole.withdrawals).toHaveLength(1);
  }, 60_000);

  it("reports an undecodable payload with the decoder's failing check", async () => {
    const { explainEntry } = await import("../src/lib/batch-debugger");
    const parent = new QledgerLedger();
    const x = explainEntry(env, (id) => parent.get(id), post(new Uint8Array([1, 1, 0, 0])));
    expect(x.kind).toBe("garbage");
    expect(x.verdict.applies).toBe(false);
    if (!x.verdict.applies) {
      expect(x.verdict.reason).toBe("undecodable");
      expect(x.verdict.detail).toMatch(/too short for the header/);
    }
    const y = explainEntry(env, (id) => parent.get(id), post(new Uint8Array([2, 1])));
    if (!y.verdict.applies) expect(y.verdict.detail).toMatch(/version byte/);
  });
});
