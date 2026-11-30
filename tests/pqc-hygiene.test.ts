import { describe, expect, it } from "vitest";
import type { Hex } from "viem";
import {
  CHECKS,
  aggregate,
  decodePqcKeyStatus,
  earnedFor,
  encodePqcKeyStatusCall,
  gradeFor,
  sampleIndices,
  statusForRatio,
  type CheckStatus,
} from "../src/lib/pqc-hygiene";
import fixture from "./fixtures/pqc-key-status-0x0a02.json";

describe("0x0A02 pqcKeyStatus encoding/decoding (captured from evm-testnet.qore.host)", () => {
  it("encodes the exact calldata that was sent", () => {
    expect(encodePqcKeyStatusCall(fixture.registered.account as Hex)).toBe(fixture.registered.data);
    expect(encodePqcKeyStatusCall(fixture.unregistered.account as Hex)).toBe(fixture.unregistered.data);
  });

  it("decodes a registered ML-DSA-87 key with possessionProven as the 4th word", () => {
    const d = decodePqcKeyStatus(fixture.registered.result as Hex);
    expect(d.registered).toBe(true);
    expect(d.algorithmId).toBe(1);
    expect(d.pubkeyBytes).toBe(2592);
    expect(d.possessionProven).toBe(true);
    expect(d.pubkeyPrefix).toBe("0x93bc83493b57ccae");
  });

  it("decodes an unregistered account as all-false with an empty key", () => {
    const d = decodePqcKeyStatus(fixture.unregistered.result as Hex);
    expect(d).toMatchObject({ registered: false, algorithmId: 0, pubkeyBytes: 0, possessionProven: false });
  });

  it("still decodes the legacy 3-word form, reporting possessionProven as undefined", () => {
    const word = (n: number) => n.toString(16).padStart(64, "0");
    const legacy = `0x${word(1)}${word(1)}${word(0x60)}${word(2)}${"abcd".padEnd(64, "0")}` as Hex;
    const d = decodePqcKeyStatus(legacy);
    expect(d).toMatchObject({ registered: true, algorithmId: 1, pubkeyBytes: 2, possessionProven: undefined });
  });

  it("rejects empty or truncated return data", () => {
    expect(() => decodePqcKeyStatus("0x")).toThrow();
    expect(() => decodePqcKeyStatus(`0x${"0".repeat(64)}` as Hex)).toThrow();
  });
});

describe("score aggregation", () => {
  const full = () =>
    CHECKS.map((c) => ({ weight: c.weight as number, status: "pass" as CheckStatus, earned: c.weight as number }));

  it("weights sum to 100", () => {
    expect(CHECKS.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });

  it("all pass → 100 / A", () => {
    expect(aggregate(full())).toEqual({ score: 100, grade: "A", unmeasured: 0 });
  });

  it("partial credit is proportional and floored so 100 means flawless", () => {
    expect(earnedFor(20, "partial", 113 / 114)).toBe(19.8);
    const checks = full();
    checks[3] = { weight: 20, status: "partial", earned: earnedFor(20, "partial", 113 / 114) };
    expect(aggregate(checks).score).toBe(99);
  });

  it("unknown earns nothing but is reported as unmeasured, not as a fail", () => {
    const checks = full();
    checks[8] = { weight: 8, status: "unknown", earned: earnedFor(8, "unknown") };
    checks[6] = { weight: 5, status: "fail", earned: earnedFor(5, "fail") };
    expect(aggregate(checks)).toEqual({ score: 87, grade: "B", unmeasured: 8 });
  });

  it("fail and unknown earn zero regardless of ratio", () => {
    expect(earnedFor(10, "fail", 0.9)).toBe(0);
    expect(earnedFor(10, "unknown", 1)).toBe(0);
    expect(earnedFor(10, "pass")).toBe(10);
  });

  it("maps ratios to statuses", () => {
    expect(statusForRatio(1)).toBe("pass");
    expect(statusForRatio(0.5)).toBe("partial");
    expect(statusForRatio(0)).toBe("fail");
  });

  it("grades on 90/80/70/60 boundaries", () => {
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(gradeFor)).toEqual(["A", "A", "B", "B", "C", "C", "D", "D", "F", "F"]);
  });

  it("samples newest, oldest and middle anchored batches without duplicates", () => {
    expect(sampleIndices([])).toEqual([]);
    expect(sampleIndices([4])).toEqual([4]);
    expect(sampleIndices([0, 1])).toEqual([1, 0]);
    expect(sampleIndices([0, 1, 2, 3, 5, 6])).toEqual([6, 0, 3]);
  });
});
