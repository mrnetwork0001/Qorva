import { describe, expect, it } from "vitest";
import {
  COMPONENTS,
  aggregateReliability,
  cadenceOf,
  earnedOf,
  finalityOf,
  livenessOf,
  matchAnchors,
  median,
  percentile,
  scoreComponents,
  stats,
  unionLength,
  windowCoverageOf,
  windowStateOf,
  type AnchorFact,
  type ReliabilityMetrics,
  type Submission,
} from "../src/lib/reliability";

const W = 3600;
const sub = (i: number, h: number, t: number, status: Submission["status"] = "finalized", more: Partial<Submission> = {}): Submission => ({
  batchIndex: i,
  stateRoot: `root${i}`,
  submittedAt: h,
  submittedTime: t,
  status,
  ...(status === "finalized" ? { finalizedAt: h + 2500 } : {}),
  ...more,
});

describe("median / nearest-rank percentile", () => {
  it("median of odd and even series", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("p90 is sorted[ceil(0.9·n) − 1]", () => {
    const ten = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(ten, 90)).toBe(90); // rank 9
    expect(percentile([...ten, 110], 90)).toBe(100); // n=11 → rank ceil(9.9)=10
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([3, 1, 2], 50)).toBe(2);
    expect(percentile([], 90)).toBeNull();
  });

  it("stats bundles n, median, p90, max", () => {
    expect(stats([1, 2, 3, 4, 100])).toEqual({ n: 5, median: 3, p90: 100, max: 100 });
    expect(stats([])).toEqual({ n: 0, median: null, p90: null, max: null });
  });
});

describe("interval union", () => {
  it("merges overlaps and touching intervals, keeps gaps", () => {
    expect(unionLength([[0, 10], [5, 15], [20, 30]], 0, 100)).toBe(25);
    expect(unionLength([[0, 10], [10, 20]], 0, 100)).toBe(20);
    expect(unionLength([[20, 30], [0, 10], [5, 8]], 0, 100)).toBe(20); // unsorted, nested
  });

  it("clips to the observed period and drops empty intervals", () => {
    expect(unionLength([[-50, 10], [90, 200]], 0, 100)).toBe(20);
    expect(unionLength([[40, 40], [60, 50]], 0, 100)).toBe(0);
    expect(unionLength([], 0, 100)).toBe(0);
  });
});

describe("cadence", () => {
  const tip = { height: 10_000, timeSecs: 100_000 };

  it("orders by submission height (reused indices) and measures blocks and seconds", () => {
    // #2 was submitted, removed, and resubmitted later with the same index.
    const subs = [sub(0, 100, 1000), sub(1, 200, 1300), sub(2, 300, 1500, "removed"), sub(2, 330, 1560), sub(3, 1300, 9560)];
    const c = cadenceOf(subs, tip);
    expect(c.blocks).toEqual({ n: 4, median: 100, p90: 970, max: 970 });
    expect(c.secs).toEqual({ n: 4, median: 250, p90: 8000, max: 8000 });
    expect(c.sinceLastBlocks).toBe(10_000 - 1300);
    expect(c.sinceLastSecs).toBe(100_000 - 9560);
    expect(c.lastBatchIndex).toBe(3);
    expect(c.onCadenceShare).toBe(3 / 4); // 300, 200, 60 ≤ 3600; 8000 is not
  });

  it("skips second-intervals touching a block-count-era batch (submittedTime 0)", () => {
    const c = cadenceOf([sub(0, 100, 0), sub(1, 200, 0), sub(2, 300, 5000), sub(3, 400, 5100)], tip);
    expect(c.blocks.n).toBe(3);
    expect(c.secs).toEqual({ n: 1, median: 100, p90: 100, max: 100 });
  });

  it("reports nothing for an empty series", () => {
    const c = cadenceOf([], tip);
    expect(c.blocks.n).toBe(0);
    expect(c.sinceLastSecs).toBeNull();
    expect(c.onCadenceShare).toBeNull();
  });
});

describe("anchor matching", () => {
  const batches = [sub(0, 100, 1000), sub(1, 200, 1100), sub(2, 300, 1200), sub(3, 400, 1300)];
  const anchors: AnchorFact[] = [
    { layerHeight: 0, stateRoot: "ROOT0", mainChainHeight: 100, anchoredAt: 1000 }, // same block, case-insensitive root
    { layerHeight: 1, stateRoot: "0xroot1", mainChainHeight: 205, anchoredAt: 1110 }, // 5 blocks later
    { layerHeight: 2, stateRoot: "other", mainChainHeight: 300, anchoredAt: 1200 }, // root mismatch
    // #3: no anchor at all
  ];

  it("matches by layer height and root, measures latency, lists never-anchored", () => {
    const m = matchAnchors(batches, anchors);
    expect(m.anchored).toEqual([
      { batchIndex: 0, latencyBlocks: 0, latencySecs: 0, anchorHeight: 100, anchorTime: 1000 },
      { batchIndex: 1, latencyBlocks: 5, latencySecs: 10, anchorHeight: 205, anchorTime: 1110 },
    ]);
    expect(m.never).toEqual([2, 3]);
    expect(m.rootMismatch).toEqual([2]);
    expect(m.never.length / batches.length).toBe(0.5); // never-anchored share
  });

  it("ignores an anchor recorded before the batch's submission (an earlier holder of a reused index)", () => {
    const m = matchAnchors([sub(5, 900, 5000)], [{ layerHeight: 5, stateRoot: "root5", mainChainHeight: 850, anchoredAt: 4900 }]);
    expect(m.anchored).toEqual([]);
    expect(m.never).toEqual([5]);
  });

  it("leaves latency in seconds unknown when a time is missing", () => {
    const m = matchAnchors([sub(0, 100, 0)], [{ layerHeight: 0, stateRoot: "root0", mainChainHeight: 101, anchoredAt: 0 }]);
    expect(m.anchored[0]).toMatchObject({ latencyBlocks: 1, latencySecs: null, anchorTime: null });
  });
});

describe("finality and removed batches", () => {
  const tip = { height: 50_000, timeSecs: 20_000 };

  it("splits finalized / in window / overdue / removed and computes the shares", () => {
    const subs = [
      sub(0, 100, 1000), // finalized
      sub(1, 200, 2000), // finalized
      sub(2, 300, 3000, "removed", { removedAt: 310, removedTime: 3010 }), // upheld fraud
      sub(2, 400, 4000), // the reused index, finalized
      sub(3, 49_000, 19_000, "pending"), // window closes at 22,600 → in window
      sub(4, 48_000, 16_000, "pending"), // closed at 19,600, 400 s ago → overdue
      sub(5, 47_000, 16_350, "pending"), // closed at 19,950, 50 s ago → within the 60 s grace
    ];
    const f = finalityOf(subs, W, tip);
    expect(f).toMatchObject({ total: 7, finalized: 3, inWindow: 2, overdue: 1, overdueIdx: [4], removed: 1 });
    expect(f.finalizedShare).toBe(3 / 4);
    expect(f.timelyShare).toBe(1 - 1 / 4);
    expect(f.lagBlocks).toEqual({ n: 3, median: 2500, p90: 2500, max: 2500 });
  });

  it("has no shares before anything is terminal", () => {
    const f = finalityOf([sub(0, 49_900, 19_900, "pending")], W, tip);
    expect(f.finalizedShare).toBeNull();
    expect(f.timelyShare).toBeNull();
    expect(f.inWindow).toBe(1);
  });

  it("uses the chain's block-count rule for a batch without a submission time", () => {
    // windowBlocks = 3600 / 6 = 600; deadline height 1,600.
    expect(windowStateOf(sub(0, 1000, 0, "pending"), W, { height: 1500, timeSecs: 0 })).toBe("in-window");
    expect(windowStateOf(sub(0, 1000, 0, "pending"), W, { height: 1601, timeSecs: 0 })).toBe("in-window"); // 1 block grace
    expect(windowStateOf(sub(0, 1000, 0, "pending"), W, { height: 1602, timeSecs: 0 })).toBe("overdue");
  });
});

describe("challenge-window coverage", () => {
  it("is the union of open windows over [first submission, tip]", () => {
    const tip = { height: 10_000, timeSecs: 20_000 };
    const subs = [
      sub(0, 100, 0 + 1000), // open 1,000–4,600
      sub(1, 200, 2000), // open 2,000–5,600 (overlaps)
      sub(2, 300, 12_000, "removed", { removedAt: 310, removedTime: 12_500 }), // cut at removal: 12,000–12,500
      sub(3, 400, 18_000, "pending"), // open 18,000–21,600, clipped at the tip (20,000)
    ];
    const c = windowCoverageOf(subs, W, tip);
    // open: 4,600 + 500 + 2,000 = 7,100 of 19,000
    expect(c.mode).toBe("time");
    expect(c.openUnits).toBe(7100);
    expect(c.coverage).toBeCloseTo(7100 / 19_000, 12);
    expect(c.observedFrom).toBe(1000);
    expect(c.openNow).toBe(1);
  });

  it("is unknown when a removed batch's removal time is unknown, n/a without a window, unknown when mixed", () => {
    const tip = { height: 10_000, timeSecs: 20_000 };
    expect(windowCoverageOf([sub(0, 100, 1000, "removed", { removedAt: 110, removedTime: null })], W, tip).coverage).toBeNull();
    expect(windowCoverageOf([sub(0, 100, 1000)], 0, tip).mode).toBe("none");
    expect(windowCoverageOf([sub(0, 100, 0), sub(1, 200, 1000)], W, tip).mode).toBe("mixed");
    expect(windowCoverageOf([], W, tip).coverage).toBeNull();
  });

  it("measures block-count-era batches in heights", () => {
    // windowBlocks 600: [1000, 1601) and [1400, 2001) → 1,001 of 4,000 blocks.
    const c = windowCoverageOf([sub(0, 1000, 0), sub(1, 1400, 0)], W, { height: 5000, timeSecs: 0 });
    expect(c.mode).toBe("blocks");
    expect(c.openUnits).toBe(1001);
    expect(c.coverage).toBeCloseTo(1001 / 4000, 12);
  });
});

describe("liveness", () => {
  const tip = { height: 1, timeSecs: 10 * 86400 };
  it("classifies active / quiet / dormant by time since the last submission", () => {
    expect(livenessOf([sub(0, 1, tip.timeSecs - 3600)], tip).state).toBe("active");
    expect(livenessOf([sub(0, 1, tip.timeSecs - 2 * 86400)], tip).state).toBe("quiet");
    expect(livenessOf([sub(0, 1, tip.timeSecs - 8 * 86400)], tip).state).toBe("dormant");
    expect(livenessOf([], tip).state).toBe("no-batches");
  });

  it("counts the last 24 h exactly and reports a per-day rate only after a full day", () => {
    const subs = [sub(0, 1, tip.timeSecs - 4 * 86400), sub(1, 2, tip.timeSecs - 3600), sub(2, 3, tip.timeSecs - 60)];
    const l = livenessOf(subs, tip);
    expect(l.last24h).toBe(2);
    expect(l.perDayLifetime).toBeCloseTo(3 / 4, 12);
    expect(livenessOf([sub(0, 1, tip.timeSecs - 1800)], tip).perDayLifetime).toBeNull();
  });
});

describe("score", () => {
  it("weights sum to 100", () => {
    expect(COMPONENTS.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });

  it("a partial never rounds up to full weight, so 100 means everything passed", () => {
    expect(earnedOf(15, "partial", 0.998)).toBe(14.97);
    expect(earnedOf(25, "partial", 0.4)).toBe(10);
    expect(earnedOf(20, "unknown")).toBe(0);
    const agg = aggregateReliability([
      { weight: 50, earned: 50, status: "pass" },
      { weight: 50, earned: earnedOf(50, "partial", 0.999), status: "partial" },
    ]);
    expect(agg.score).toBe(99);
  });

  it("scores raw metrics transparently and counts unknowns as unmeasured", () => {
    const S = (n: number) => ({ n, median: null, p90: null, max: null });
    const m: ReliabilityMetrics = {
      cadence: { submissions: 5, removedIncluded: 1, blocks: S(4), secs: S(4), sinceLastBlocks: 10, sinceLastSecs: 100, lastBatchIndex: 3, onCadenceShare: 0.75, sources: [] },
      anchoring: { mode: "anchor-list", surviving: 4, anchored: 3, neverAnchored: 1, neverAnchoredShare: 0.25, neverAnchoredIdx: [2], rootMismatchIdx: [], latencyBlocks: S(3), latencySecs: S(3), promptShare: null, sources: [] },
      finality: { total: 5, finalized: 4, inWindow: 0, overdue: 0, overdueIdx: [], removed: 1, removedAnchored: 0, finalizedShare: 0.8, timelyShare: 1, lagBlocks: S(4), lagSecs: { ...S(0), sampledIdx: [] }, txIndexSubmissions: 5, sources: [] },
      window: { windowSecs: 3600, mode: "time", coverage: 0.3, observedFrom: 0, observedTo: 1, openUnits: 1, openNow: 0, upheld: 1, upheldEvents: [], sources: [] },
      liveness: { state: "quiet", activeSecs: 86400, quietSecs: 604800, last24h: 0, perDayLifetime: 1, observedDays: 5, sources: [] },
    };
    const c = scoreComponents(m);
    const by = Object.fromEntries(c.map((x) => [x.id, x]));
    expect(by.liveness).toMatchObject({ status: "partial", earned: 10 });
    expect(by.cadence).toMatchObject({ status: "partial", earned: 11.25 });
    expect(by["anchor-coverage"]).toMatchObject({ status: "partial", earned: 15 });
    expect(by["anchor-latency"]).toMatchObject({ status: "unknown", earned: 0 });
    expect(by.finality).toMatchObject({ status: "partial", earned: 16 });
    expect(by.timeliness).toMatchObject({ status: "pass", earned: 10 });
    expect(by["window-coverage"]).toMatchObject({ status: "info", weight: 0, earned: 0 });
    expect(aggregateReliability(c)).toEqual({ score: 62, grade: "D", unmeasured: 10 });
  });
});
