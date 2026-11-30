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
  type QledgerEntry,
} from "@qorechain/rdk";
import {
  simulate,
  simulateOnLedger,
  simKey,
  parseScenario,
  encodeScenario,
  decodeScenario,
  ScenarioError,
  type WhatIfOp,
} from "../src/lib/whatif";

const chainId = "qorechain-diana";
const rollupId = "whatif-test-1";
const env = { chainId, rollupId };
const seed = "0123456789abcdef0123456789abcdef";
const qorAddr = hexToBech32("22".repeat(20), "qor");
const hx = (b: Uint8Array) => `0x${bytesToHex(b)}`;

/** A small parent state standing in for a fork: one real (non-simulation) account with funds. */
function parent() {
  const real = qledgerKeypairFromSeed(new Uint8Array(32).fill(9));
  const l = new QledgerLedger();
  executeQledger(env, l, [{ height: 1, poster: "deposit:qor1someone", payload: encodeQledgerDeposit(real.accountId, 50_000_000n) }]);
  return { ledger: l, real };
}

describe("What-if — simulation on a fork", () => {
  it("predicts exactly the root executeQledger computes for the same entries, built independently", () => {
    const { ledger, real } = parent();
    const a = simKey(seed, 0);
    const b = simKey(seed, 1);
    const ops: WhatIfOp[] = [
      { type: "deposit", to: "sim:0", amount: "10000000" },
      { type: "deposit", to: hx(real.accountId), amount: "1000000" },
      { type: "transfer", from: 0, to: "sim:1", amount: "4000000" },
      { type: "withdraw", from: 0, recipient: qorAddr, amount: "1500000" },
      { type: "transfer", from: 1, to: hx(real.accountId), amount: "1000000" },
    ];
    const out = simulateOnLedger({ rollupId, chainId, base: ledger, seed, ops });

    // The same sequence, constructed by hand from the documented key derivation.
    const dep = (acct: Uint8Array, amt: bigint): QledgerEntry => ({ height: 0, poster: "deposit:x", payload: encodeQledgerDeposit(acct, amt) });
    const tx = (k: typeof a, nonce: number, amount: bigint, x: { to?: Uint8Array; recipient?: string }): QledgerEntry => ({
      height: 0,
      poster: "p",
      payload: encodeQledgerTx(signQledgerTx({ ...env, secretKey: k.secretKey, publicKey: k.publicKey, nonce, amount, ...x })),
    });
    const manual = [
      dep(a.accountId, 10_000_000n),
      dep(real.accountId, 1_000_000n),
      tx(a, 0, 4_000_000n, { to: b.accountId }),
      tx(a, 1, 1_500_000n, { recipient: qorAddr }),
      tx(b, 0, 1_000_000n, { to: real.accountId }),
    ];
    const ref = executeQledger(env, ledger.clone(), manual);

    expect(out.finalRoot).toBe(hx(ref.stateRoot));
    expect(out.wholeRoot).toBe(out.finalRoot);
    expect(out.withdrawalsRoot).toBe(hx(ref.withdrawalsRoot));
    expect(out.withdrawals).toEqual([{ index: "0", recipient: qorAddr, amount: "1500000", amountQor: "1.5" }]);
    expect(out.steps.every((s) => s.effect === "applied")).toBe(true);
    // The parent ledger is never modified.
    expect(hx(ledger.root())).toBe(hx(parent().ledger.root()));

    const sim0 = out.accounts.find((x) => x.sim === 0)!;
    expect(sim0.before).toBeNull();
    expect(sim0.after).toEqual({ balance: String(10_000_000 - 4_000_000 - 1_500_000), nonce: "2" });
    const realRow = out.accounts.find((x) => x.accountIdHex === hx(real.accountId))!;
    expect(realRow.before).toEqual({ balance: "50000000", nonce: "0" });
    expect(realRow.after).toEqual({ balance: "52000000", nonce: "0" });
  });

  it("turns insufficient balance and a bad nonce into no-ops with the right reason", () => {
    const { ledger } = parent();
    const ops: WhatIfOp[] = [
      { type: "transfer", from: 2, to: "sim:0", amount: "1" }, //                     unfunded sender
      { type: "deposit", to: "sim:2", amount: "3000000" },
      { type: "transfer", from: 2, to: "sim:0", amount: "3000001" }, //               more than it holds
      { type: "transfer", from: 2, to: "sim:0", amount: "1000000", nonce: "5" }, //   nonce 5, account at 0
      { type: "transfer", from: 2, to: "sim:0", amount: "0" }, //                     zero amount
      { type: "withdraw", from: 2, recipient: qorAddr.toUpperCase(), amount: "1" }, // not canonical
      { type: "transfer", from: 2, to: "sim:0", amount: "1000000" }, //               applies (auto nonce 0)
    ];
    const out = simulateOnLedger({ rollupId, chainId, base: ledger, seed, ops });
    expect(out.steps.map((s) => s.reason ?? s.effect)).toEqual([
      "insufficient-balance",
      "applied",
      "insufficient-balance",
      "nonce-mismatch",
      "zero-amount",
      "invalid-recipient",
      "applied",
    ]);
    expect(out.steps[2].reasonDetail).toContain("3000000 uqor");
    expect(out.steps[3].reasonDetail).toBe("Tx nonce is 5; the sender's account nonce is 0.");
    expect(out.steps[3].diff).toEqual([]);
    expect(out.steps[6].nonce).toBe("0");
    expect(out.finalRoot).toBe(hx(executeQledger(env, ledger.clone(), out.entries).stateRoot));
  });

  it("replays real inbox payloads in another order and shows the root depends on it", () => {
    const { ledger, real } = parent();
    const target = qledgerKeypairFromSeed(new Uint8Array(32).fill(7)).accountId;
    const t = (nonce: number): QledgerEntry => ({
      height: 5,
      poster: "qor1poster",
      payload: encodeQledgerTx(signQledgerTx({ ...env, secretKey: real.secretKey, publicKey: real.publicKey, nonce, amount: 1_000_000n, to: target })),
    });
    const realEntries = new Map<number, QledgerEntry>([
      [11, t(0)],
      [12, t(1)],
    ]);
    const inOrder = simulateOnLedger({ rollupId, chainId, base: ledger, seed, realEntries, ops: [{ type: "real", seq: 11 }, { type: "real", seq: 12 }] });
    const reversed = simulateOnLedger({ rollupId, chainId, base: ledger, seed, realEntries, ops: [{ type: "real", seq: 12 }, { type: "real", seq: 11 }] });
    expect(inOrder.finalRoot).toBe(hx(executeQledger(env, ledger.clone(), [t(0), t(1)]).stateRoot));
    expect(reversed.steps.map((s) => s.reason ?? s.effect)).toEqual(["nonce-mismatch", "applied"]);
    expect(reversed.finalRoot).not.toBe(inOrder.finalRoot);
    expect(() => simulateOnLedger({ rollupId, chainId, base: ledger, seed, realEntries, ops: [{ type: "real", seq: 99 }] })).toThrow(ScenarioError);
  });

  it("derives the same simulation keys from the same seed (reproducible scenarios)", () => {
    expect(hx(simKey(seed, 3).accountId)).toBe(hx(simKey(seed, 3).accountId));
    expect(hx(simKey(seed, 3).accountId)).not.toBe(hx(simKey(seed, 4).accountId));
    expect(hx(simKey(seed, 0).accountId)).not.toBe(hx(simKey("f".repeat(32), 0).accountId));
  });
});

describe("What-if — scenario validation and links", () => {
  const ok = { rollupId: "setoff-1", seed, ops: [{ type: "deposit", to: "sim:0", amount: "1000000" }] };
  it("round-trips a scenario through its URL-safe code", () => {
    const s = parseScenario({ ...ok, atBatch: 3 });
    const code = encodeScenario(s);
    expect(code).toMatch(/^w1\.[A-Za-z0-9_-]+$/);
    expect(decodeScenario(code)).toEqual(s);
  });
  it.each([
    [{ ...ok, rollupId: "Bad Id" }, /rollup id/],
    [{ ...ok, ops: [{ type: "deposit", to: "sim:0", amount: "1.5" }] }, /decimal string/],
    [{ ...ok, ops: [{ type: "deposit", to: "sim:0", amount: "999999" }] }, /under 1000000 uqor/],
    [{ ...ok, ops: [{ type: "deposit", to: "sim:0", amount: "18446744073709551616" }] }, /u64/],
    [{ ...ok, ops: [{ type: "deposit", to: "0x1234", amount: "1000000" }] }, /account id/],
    [{ ...ok, ops: [{ type: "transfer", from: 8, to: "sim:0", amount: "1" }] }, /simulation account/],
    [{ ...ok, ops: [{ type: "withdraw", from: 0, recipient: "", amount: "1" }] }, /recipient/],
    [{ ...ok, ops: Array.from({ length: 65 }, () => ok.ops[0]) }, /At most 64/],
    [{ ...ok, seed: "xyz" }, /seed/],
  ])("rejects %#", (input, msg) => {
    expect(() => parseScenario(input)).toThrow(msg);
  });
});

describe("What-if — live fork (qorechain-diana)", () => {
  it(
    "rebuilds vigil-pay-1 to a root equal to the chain's, and an in-order replay of the next batch reproduces its root",
    async () => {
      const latest = await simulate({ rollupId: "vigil-pay-1", seed, ops: [] });
      expect(latest.baseVerified).toBe(true);
      expect(latest.baseRoot).toBe(latest.chainRootAtBase);
      expect(latest.finalRoot).toBe(latest.baseRoot);
      expect(latest.posted).toBe(false);

      const at = latest.fork.batchIndex - 1;
      const prev = await simulate({ rollupId: "vigil-pay-1", atBatch: at, seed, ops: [] });
      expect(prev.baseVerified).toBe(true);
      expect(prev.nextRange.source).toBe("next-batch");
      const ops = prev.nextRange.entries.map((e) => ({ type: "real" as const, seq: e.seq }));
      const replay = await simulate({ rollupId: "vigil-pay-1", atBatch: at, seed, ops });
      expect(replay.compare).toMatchObject({ sameInbox: true, matchesChain: true });
      expect(replay.finalRoot).toBe(latest.chainRootAtBase);
    },
    240_000
  );
});
