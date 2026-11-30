import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { bytesToHex, createRdkClient, type BatchView, type ChainTip, type QledgerEntry, type RollupView } from "@qorechain/rdk";
import { fetchWholeInbox, norm, type RestLike } from "../src/lib/replay-engine";
import { flipLastByte } from "../src/lib/watchtower";
import {
  Detector,
  StateFile,
  actOnPlan,
  batchKey,
  configFromEnv,
  decide,
  newState,
  rateLimited,
  runCycle,
  screen,
  type ChainDeps,
  type ChallengePlan,
  type HunterConfig,
  type HunterState,
  type LogFn,
  type Sender,
} from "../workers/bounty-hunter.mjs";

/**
 * The bounty hunter's decision logic, on a REAL batch of a live testnet qledger-v1 rollup.
 *
 * The chain is read for real; to stage fraud without anyone cheating, the test views the
 * chain through a proxy that shows one real finalized batch as still open (submitted two
 * minutes ago) and, for the forged case, with one bit of its state root flipped, the
 * workshop's cheat. Everything else (the inbox, every earlier batch, the honest
 * re-execution, `rebuildBatchContext`, `isFraud`) is the production path.
 *
 * No transaction is sent: dry-run plans are only logged, and the "live" cases use a mock
 * sender that records calls and never touches the chain.
 *
 * Override the rollup with QORVA_TEST_ROLLUP=<id> (default vigil-pay-1).
 */

const ROLLUP = process.env.QORVA_TEST_ROLLUP || "vigil-pay-1";
const rdk = createRdkClient({ network: "testnet" });
const rest = rdk.rest;
const NET = 300_000;

let rollup: RollupView;
let target: BatchView;
let inbox: Map<number, QledgerEntry>;
let tip: ChainTip;
let params: Awaited<ReturnType<typeof rest.getParams>>;

function cfgOf(over: Partial<HunterConfig> = {}): HunterConfig {
  return {
    live: false,
    dataDir: mkdtempSync(path.join(os.tmpdir(), "qorva-hunter-")),
    pollSec: 60,
    maxPerHour: 3,
    minBalanceUqor: 2_000_000n,
    minSecondsLeft: 30,
    only: [ROLLUP],
    exclude: [],
    gasPrice: "0.15uqor",
    concurrency: 1,
    ...over,
  };
}

/** The real chain, except batch `idx` of ROLLUP is shown with `patch` applied. */
function viewAs(idx: number, patch: Partial<BatchView>): RestLike {
  const fix = (b: BatchView) => (b.rollupId === ROLLUP && b.batchIndex === idx ? { ...b, ...patch } : b);
  return new Proxy(rest, {
    get(t, p, r) {
      if (p === "getBatch") return async (id: string, i: number | bigint) => fix(await t.getBatch(id, i));
      if (p === "listBatches")
        return async (id: string, o?: { startIndex?: number | bigint }) => (await t.listBatches(id, o)).map(fix);
      const v = Reflect.get(t, p, r);
      return typeof v === "function" ? v.bind(t) : v;
    },
  }) as RestLike;
}

const openPatch = () => ({ status: "submitted", submittedTime: tip.timeSecs - 120 });
const forgedRoot = () => bytesToHex(flipLastByte(Buffer.from(norm(target.stateRoot), "hex")));

function depsFor(r: RestLike): ChainDeps {
  return {
    rest: r,
    tip: async () => tip,
    defaultWindowSec: Number(params.defaultChallengeWindow),
    minSubmitterBondUqor: params.minSubmitterBond ?? "1000000000",
  };
}

function mockSender(code = 0): Sender & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    address: "qor1mockhunterxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    balanceUqor: async () => 50_000_000n,
    challenge: async (rollupId, batchIndex, proof) => {
      calls.push({ rollupId, batchIndex, proofBytes: proof.length });
      return {
        code,
        height: 1,
        transactionHash: "MOCK",
        events: [
          {
            type: "rdk_fraud_upheld",
            attributes: [
              { key: "slashed", value: "1000000000uqor" },
              { key: "challenger_reward", value: "500000000uqor" },
            ],
          },
        ],
      };
    },
  };
}

function collect(): LogFn & { lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  const f: LogFn = (event, fields = {}) => {
    lines.push({ event, ...fields });
  };
  return Object.assign(f, { lines });
}

beforeAll(async () => {
  [rollup, params, tip] = await Promise.all([rest.getRollup(ROLLUP), rest.getParams(), rdk.getChainTip()]);
  const batches = await rest.listBatches(ROLLUP);
  const final = batches
    .filter((b) => String(b.status).toLowerCase().includes("final") && b.txCount > 0 && b.batchIndex > 0)
    .sort((a, b) => b.batchIndex - a.batchIndex);
  expect(final.length).toBeGreaterThan(0);
  target = final[0];
  inbox = await fetchWholeInbox(rest, ROLLUP);
}, NET);

describe("bounty hunter decisions on a real testnet batch", () => {
  let plan: ChallengePlan;

  it(
    "a forged state root on a real batch inside its window yields a challenge plan; dry-run sends nothing",
    async () => {
      const forged = { ...target, ...openPatch(), stateRoot: forgedRoot() };
      const state = newState();
      const d = await decide(depsFor(viewAs(target.batchIndex, { ...openPatch(), stateRoot: forgedRoot() })), { rollup, batch: forged, inbox }, state, cfgOf());
      expect(d.action).toBe("plan");
      if (d.action !== "plan") return;
      plan = d.plan;
      expect(plan.rollupId).toBe(ROLLUP);
      expect(plan.batchIndex).toBe(target.batchIndex);
      expect(plan.claimedStateRoot).toBe(forgedRoot());
      // The honest root the hunter rebuilt is the real one the chain settled.
      expect(plan.honestStateRoot).toBe(norm(target.stateRoot));
      expect(plan.parentBatches).toBe(target.batchIndex);
      expect(plan.proofBytes).toBeGreaterThan(0);
      expect(plan.checkedBy).toBe("rebuildBatchContext+isFraud");
      expect(BigInt(plan.expectedRewardUqor)).toBe(BigInt(plan.expectedSlashUqor) / 2n);

      const sender = mockSender();
      const log = collect();
      let saves = 0;
      const out = await actOnPlan(plan, { cfg: cfgOf({ live: false }), state, save: () => saves++, sender, log });
      expect(out.kind).toBe("dry-run");
      expect(sender.calls).toHaveLength(0);
      expect(state.sends).toHaveLength(0);
      expect(state.plans[plan.key]?.count).toBe(1);
      expect(saves).toBe(1);
      const line = log.lines.find((l) => l.action === "dry-run")!;
      expect(line).toBeTruthy();
      // The proof itself is never logged, only its hash.
      expect(line.proof).toBeUndefined();
      expect(String(line.proofSha256)).toMatch(/^[0-9a-f]{64}$/);
    },
    NET
  );

  it(
    "the same batch with its real (honest) root inside its window yields no plan",
    async () => {
      const honest = { ...target, ...openPatch() };
      const d = await decide(depsFor(viewAs(target.batchIndex, openPatch())), { rollup, batch: honest, inbox }, newState(), cfgOf());
      expect(d.action).toBe("skip");
      if (d.action === "skip") expect(d.reason).toBe("honest");
    },
    NET
  );

  it("a finalized batch is skipped before any rebuild, even with a forged root", async () => {
    const forged = { ...target, stateRoot: forgedRoot() };
    const d = await decide(depsFor(rest), { rollup, batch: forged, inbox }, newState(), cfgOf());
    expect(d).toMatchObject({ action: "skip", reason: "finalized" });
  });

  it("a batch whose window has closed (or is about to) is skipped", () => {
    const b = { ...target, status: "submitted" };
    expect(screen(b, { mode: "time", open: false, finalizable: true, secondsRemaining: -5 }, newState(), cfgOf(), Date.now())).toMatchObject({
      reason: "window-closed",
    });
    expect(screen(b, { mode: "time", open: true, finalizable: false, secondsRemaining: 10 }, newState(), cfgOf(), Date.now())).toMatchObject({
      reason: "window-closing",
    });
    expect(screen(b, { mode: "time", open: true, finalizable: false, secondsRemaining: 900 }, newState(), cfgOf(), Date.now())).toBeNull();
  });

  it("the hourly cap holds: no plan past it, and live mode does not call the sender", async () => {
    const now = Date.now();
    const state: HunterState = newState("live");
    const rec = (minsAgo: number, i: number) => ({
      key: `other#${i}#00`,
      rollupId: "other",
      batchIndex: i,
      claimedRoot: "00",
      honestRoot: "11",
      status: "sent" as const,
      at: new Date(now - minsAgo * 60_000).toISOString(),
    });
    state.sends.push(rec(90, 1), rec(70, 2)); // older than an hour: do not count
    expect(rateLimited(state, { maxPerHour: 2 }, now)).toBe(false);
    state.sends.push(rec(50, 3), rec(10, 4));
    expect(rateLimited(state, { maxPerHour: 2 }, now)).toBe(true);
    const b = { ...target, ...openPatch(), stateRoot: forgedRoot() };
    expect(
      screen(b, { mode: "time", open: true, finalizable: false, secondsRemaining: 900 }, state, { maxPerHour: 2, minSecondsLeft: 30 }, now)
    ).toMatchObject({ reason: "rate-limited" });

    const sender = mockSender();
    const out = await actOnPlan(plan, { cfg: cfgOf({ live: true, maxPerHour: 2 }), state, save: () => {}, sender, log: collect() });
    expect(out).toMatchObject({ kind: "skipped", reason: "rate-limited" });
    expect(sender.calls).toHaveLength(0);
  });

  it("live mode refuses below the minimum balance", async () => {
    const sender = { ...mockSender(), balanceUqor: async () => 1_000_000n };
    const state = newState("live");
    const out = await actOnPlan(plan, { cfg: cfgOf({ live: true }), state, save: () => {}, sender, log: collect() });
    expect(out).toMatchObject({ kind: "skipped", reason: "low-balance" });
    expect(state.sends).toHaveLength(0);
  });

  it("an attempt is persisted before it is sent; after a restart the batch is never sent again", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "qorva-hunter-"));
    const store = new StateFile(dir);
    const state = store.load("live");
    const sender = mockSender();
    let sendingOnDisk = false;
    const wrapped: Sender = {
      ...sender,
      challenge: async (...a) => {
        // At broadcast time the attempt is already on disk.
        sendingOnDisk = new StateFile(dir).load("live").sends.some((s) => s.key === plan.key && s.status === "sending");
        return sender.challenge(...a);
      },
    };
    const out = await actOnPlan(plan, { cfg: cfgOf({ live: true }), state, save: (s) => store.save(s), sender: wrapped, log: collect() });
    expect(out.kind).toBe("sent");
    expect(sendingOnDisk).toBe(true);
    expect(sender.calls).toHaveLength(1);

    // "Restart": a fresh process reads the state file.
    const again = new StateFile(dir).load("live");
    expect(again.sends.find((s) => s.key === plan.key)?.status).toBe("sent");
    const b = { ...target, ...openPatch(), stateRoot: forgedRoot() };
    expect(screen(b, { mode: "time", open: true, finalizable: false, secondsRemaining: 900 }, again, cfgOf(), Date.now())).toMatchObject({
      reason: "already-handled",
    });
    const out2 = await actOnPlan(plan, { cfg: cfgOf({ live: true }), state: again, save: () => {}, sender, log: collect() });
    expect(out2).toMatchObject({ kind: "skipped", reason: "already-handled" });
    expect(sender.calls).toHaveLength(1);
    expect(batchKey(ROLLUP, target.batchIndex, forgedRoot())).toBe(plan.key);
  });

  it(
    "a full dry-run cycle over the rollup finds the forged batch by replay, proves it, and sends nothing",
    async () => {
      const r = viewAs(target.batchIndex, { ...openPatch(), stateRoot: forgedRoot() });
      const deps = depsFor(r);
      const log = collect();
      const state = newState();
      const detector = new Detector(deps, log);
      const sender = mockSender();
      const sum = await runCycle({ deps, detector, cfg: cfgOf(), state, save: () => {}, sender, log });
      expect(sum.mode).toBe("dry-run");
      expect(sum.watched).toBe(1);
      expect(sum.openBatches).toBe(1);
      expect(sum.candidates).toBe(1);
      expect(sum.plans).toBe(1);
      expect(sum.sent).toBe(0);
      expect(sender.calls).toHaveLength(0);
      expect(log.lines.some((l) => l.action === "dry-run" && l.batchIndex === target.batchIndex)).toBe(true);
    },
    NET
  );
});

describe("bounty hunter configuration", () => {
  it("is dry-run unless HUNTER_LIVE=1 and its own mnemonic are both set, and --dry-run always wins", () => {
    expect(configFromEnv({}).cfg.live).toBe(false);
    expect(configFromEnv({ QORVA_HUNTER_MNEMONIC: "x" }).cfg.live).toBe(false);
    const noKey = configFromEnv({ HUNTER_LIVE: "1" });
    expect(noKey.cfg.live).toBe(false);
    expect(noKey.problems.join(" ")).toMatch(/QORVA_HUNTER_MNEMONIC/);
    expect(configFromEnv({ HUNTER_LIVE: "1", QORVA_HUNTER_MNEMONIC: "x" }).cfg.live).toBe(true);
    expect(configFromEnv({ HUNTER_LIVE: "1", QORVA_HUNTER_MNEMONIC: "x" }, { dryRun: true }).cfg.live).toBe(false);
    // Other keys in the environment are never used as the hunter's.
    expect(configFromEnv({ HUNTER_LIVE: "1", QORE_MNEMONIC: "x", QORVA_WATCHER_MNEMONIC: "y" }).cfg.live).toBe(false);
  });

  it("parses limits and rejects bad values", () => {
    const { cfg, problems } = configFromEnv({ HUNTER_MAX_PER_HOUR: "5", HUNTER_MIN_BALANCE_QOR: "2.5", HUNTER_ROLLUPS: "a, b" });
    expect(problems).toEqual([]);
    expect(cfg.maxPerHour).toBe(5);
    expect(cfg.minBalanceUqor).toBe(2_500_000n);
    expect(cfg.only).toEqual(["a", "b"]);
    expect(configFromEnv({ HUNTER_POLL_SEC: "1" }).problems.length).toBe(1);
  });
});
