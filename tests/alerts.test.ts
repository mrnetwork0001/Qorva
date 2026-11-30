import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AlertStore,
  TelegramApiError,
  TelegramClient,
  backoffMs,
  chatWants,
  deliverWebhook,
  detectAll,
  detectDivergence,
  detectFraudUpheld,
  detectQuiet,
  detectReceiptInvalid,
  detectUnanchored,
  detectWindowOpen,
  guardedLookup,
  handleTelegramUpdate,
  isPrivateAddress,
  parseCommand,
  signWebhook,
  telegramAlertMessage,
  telegramReply,
  triage,
  validateWebhookUrl,
  verifyWebhookSignature,
  webhookPayload,
  webhookUrlShapeError,
  webhookWants,
  type AlertEvent,
  type ChainSnapshot,
  type Resolver,
  type SnapshotRollup,
  type TelegramChat,
  type TelegramContext,
  type TelegramUpdate,
  type TriageState,
  type WebhookTransport,
} from "../src/lib/alerts";

/* ------------------------------------------------------------------------ */
/* Fixtures                                                                 */
/* ------------------------------------------------------------------------ */

const BASE = "https://qorva.example.org";
const NOW = 1_796_060_000; // chain time, Unix s
const ROOT_A = "56799b843ba8b4f4" + "ab".repeat(24);
const ROOT_B = "23ce8f63c18ad097" + "cd".repeat(24);

function rollup(over: Partial<SnapshotRollup> & { rollupId: string }): SnapshotRollup {
  return {
    status: "active",
    executionVm: "qledger-v1",
    challengeWindowSec: 3600,
    latestBatch: { index: 10, stateRoot: ROOT_A, submittedAt: 11_000_000, submittedTime: NOW - 60, status: "submitted" },
    anchor: "verified",
    window: { open: false, mode: "time", deadlineSecs: NOW - 10, secondsRemaining: -10 },
    ...over,
  };
}

function snapshot(over: Partial<ChainSnapshot> = {}): ChainSnapshot {
  return {
    chainId: "qorechain-diana",
    takenAt: "2026-11-30T17:33:20.000Z",
    tip: { height: 11_041_000, timeSecs: NOW },
    rollups: [],
    fraud: [],
    board: null,
    errors: [],
    ...over,
  };
}

const boardRow = (over: Record<string, unknown> & { rollupId: string }) => ({
  replayable: true,
  verdict: "reproduced",
  diverged: 0,
  batchCount: 20,
  divergedBatches: [] as number[],
  receipt: { status: "valid", batchIndex: 19 } as { status: string; batchIndex: number; reason?: string } | null,
  replayedAt: "2026-11-30T17:30:00.000Z",
  ...over,
});

const CFG = { baseUrl: BASE, quietHours: 6, anchorGraceSeconds: 120, windowMinGapSeconds: 600 };
const freshState = (): TriageState => ({ seen: {}, baselineDone: false, lastWindowAlertAt: {}, lastBatchIndex: {} });

/* ------------------------------------------------------------------------ */
/* Detectors                                                                */
/* ------------------------------------------------------------------------ */

describe("detectors on crafted snapshots", () => {
  it("divergence: one event per diverged batch, with replay/debugger/receipt links", () => {
    const snap = snapshot({
      board: {
        generatedAt: "2026-11-30T17:30:00.000Z",
        rollups: [
          boardRow({ rollupId: "veil-pay-1", verdict: "diverged", diverged: 2, divergedBatches: [5, 9] }),
          boardRow({ rollupId: "tree-rings" }),
          // a custom-VM rollup is never judged by replay
          boardRow({ rollupId: "cloister-dev-5", replayable: false, diverged: 3, divergedBatches: [1] }),
        ],
      },
    });
    const evs = detectDivergence(snap, BASE);
    expect(evs.map((e) => e.key)).toEqual(["divergence:veil-pay-1:5", "divergence:veil-pay-1:9"]);
    expect(evs[0].severity).toBe("critical");
    expect(evs[0].links.map((l) => l.url)).toEqual([
      `${BASE}/console?view=replay&rollup=veil-pay-1`,
      `${BASE}/console?view=debugger&rollup=veil-pay-1&batch=5`,
      `${BASE}/receipt/veil-pay-1/5`,
      `${BASE}/network`,
    ]);
  });

  it("unanchored: only past the grace period, never when verified or unknown", () => {
    const snap = snapshot({
      rollups: [
        rollup({ rollupId: "old-unanchored", anchor: "unanchored", anchorReason: "the chain has no anchor for this layer", latestBatch: { index: 2, stateRoot: ROOT_B, submittedAt: 1, submittedTime: NOW - 3600, status: "finalized" } }),
        rollup({ rollupId: "fresh-unanchored", anchor: "unanchored", latestBatch: { index: 3, stateRoot: ROOT_A, submittedAt: 1, submittedTime: NOW - 30, status: "submitted" } }),
        rollup({ rollupId: "anchored", anchor: "verified" }),
        rollup({ rollupId: "lookup-failed", anchor: "unknown" }),
        rollup({ rollupId: "empty", anchor: "no-batches", latestBatch: null, window: null }),
      ],
    });
    const evs = detectUnanchored(snap, BASE, CFG);
    expect(evs).toHaveLength(1);
    expect(evs[0].key).toBe(`unanchored:old-unanchored:2:${ROOT_B.slice(0, 16)}`);
    expect(evs[0].summary).toContain("no anchor for this layer");
    expect(evs[0].links[0].url).toBe(`${BASE}/receipt/old-unanchored/2`);
  });

  it("window-open: an open window on an active rollup, with its close time", () => {
    const snap = snapshot({
      rollups: [
        rollup({ rollupId: "busy", window: { open: true, mode: "time", deadlineSecs: NOW + 1800, secondsRemaining: 1800 } }),
        rollup({ rollupId: "closed" }),
        rollup({ rollupId: "stopped", status: "stopped", window: { open: true, deadlineSecs: NOW + 10, secondsRemaining: 10 } }),
        rollup({ rollupId: "blocks", window: { open: true, mode: "blocks", deadlineHeight: 11_041_500, blocksRemaining: 500 } }),
      ],
    });
    const evs = detectWindowOpen(snap, BASE);
    expect(evs.map((e) => e.rollupId)).toEqual(["busy", "blocks"]);
    expect(evs[0].facts.closesAt).toBe(new Date((NOW + 1800) * 1000).toISOString());
    expect(evs[0].summary).toMatch(/closes 2026-11-30 \d\d:\d\d:\d\d UTC \(in 30 min\)/);
    expect(evs[1].summary).toContain("closes at block 11041500 (in 500 blocks)");
    expect(evs[0].key).toBe(`window-open:busy:10:${ROOT_A.slice(0, 16)}`);
  });

  it("quiet: active rollups past the threshold (chain time); 0 disables", () => {
    const snap = snapshot({
      rollups: [
        rollup({ rollupId: "silent", latestBatch: { index: 7, stateRoot: ROOT_A, submittedAt: 1, submittedTime: NOW - 7 * 3600, status: "finalized" } }),
        rollup({ rollupId: "recent" }),
        rollup({ rollupId: "stopped-silent", status: "stopped", latestBatch: { index: 1, stateRoot: ROOT_A, submittedAt: 1, submittedTime: NOW - 99 * 3600, status: "finalized" } }),
        rollup({ rollupId: "never-batched", latestBatch: null, anchor: "no-batches", window: null }),
        rollup({ rollupId: "no-time", latestBatch: { index: 1, stateRoot: ROOT_A, submittedAt: 1, submittedTime: 0, status: "finalized" } }),
      ],
    });
    const evs = detectQuiet(snap, BASE, CFG);
    expect(evs.map((e) => e.rollupId)).toEqual(["silent"]);
    expect(evs[0].facts.quietSeconds).toBe(7 * 3600);
    expect(evs[0].summary).toContain("7.0 h");
    expect(detectQuiet(snap, BASE, { quietHours: 0 })).toEqual([]);
  });

  it("receipt-invalid and fraud-upheld: keyed by batch and by transaction", () => {
    const snap = snapshot({
      board: {
        generatedAt: "2026-11-30T17:30:00.000Z",
        rollups: [
          boardRow({ rollupId: "bad-receipt", receipt: { status: "invalid", batchIndex: 19, reason: "anchorSignature" } }),
          boardRow({ rollupId: "unanchored-receipt", receipt: { status: "unanchored", batchIndex: 2 } }),
          boardRow({ rollupId: "errored-receipt", receipt: { status: "error", batchIndex: 2 } }),
        ],
      },
      fraud: [{ tx: "f26502cd", height: 9936625, rollupId: "rdk-v328-e2e-mwd5v89d", batchIndex: "1", submitter: "qor1sub", challenger: "qor1ch", slashed: "1000000000uqor" }],
    });
    const r = detectReceiptInvalid(snap, BASE);
    expect(r.map((e) => e.key)).toEqual(["receipt-invalid:bad-receipt:19"]);
    expect(r[0].summary).toContain("anchorSignature");
    const f = detectFraudUpheld(snap, BASE);
    expect(f[0].key).toBe("fraud-upheld:F26502CD");
    expect(f[0].batchIndex).toBe(1);
    // null fraud (query failed) → no events, not false ones
    expect(detectFraudUpheld(snapshot({ fraud: null }), BASE)).toEqual([]);
  });

  it("detectAll orders critical first", () => {
    const snap = snapshot({
      rollups: [rollup({ rollupId: "busy", window: { open: true, deadlineSecs: NOW + 60, secondsRemaining: 60 } })],
      fraud: [{ tx: "AA", height: 1, rollupId: "busy", batchIndex: "3", submitter: "s", challenger: "c", slashed: "1uqor" }],
    });
    expect(detectAll(snap, CFG).map((e) => e.severity)).toEqual(["critical", "info"]);
  });
});

/* ------------------------------------------------------------------------ */
/* Dedupe                                                                   */
/* ------------------------------------------------------------------------ */

describe("dedupe and triage", () => {
  const divSnap = snapshot({
    rollups: [
      rollup({ rollupId: "busy", window: { open: true, deadlineSecs: NOW + 3000, secondsRemaining: 3000 } }),
      rollup({ rollupId: "gone", anchor: "unanchored", latestBatch: { index: 2, stateRoot: ROOT_B, submittedAt: 1, submittedTime: NOW - 9000, status: "finalized" } }),
    ],
    fraud: [{ tx: "AB", height: 5, rollupId: "busy", batchIndex: "3", submitter: "s", challenger: "c", slashed: "1uqor" }],
    board: {
      generatedAt: "2026-11-30T17:30:00.000Z",
      rollups: [boardRow({ rollupId: "veil-pay-1", verdict: "diverged", diverged: 2, divergedBatches: [5, 9] })],
    },
  });

  it("first run sends standing conditions, baselines moments, coalesces divergences", () => {
    const st = freshState();
    const res = triage(detectAll(divSnap, CFG), st, new Date("2026-11-30T17:33:20Z"), CFG);
    expect(res.send.map((e) => e.kind).sort()).toEqual(["divergence", "unanchored"]);
    const div = res.send.find((e) => e.kind === "divergence")!;
    expect(div.key).toBe("divergence:veil-pay-1:5");
    expect(div.covers).toEqual(["divergence:veil-pay-1:9"]);
    expect(div.summary).toMatch(/^Batches #5, #9 of veil-pay-1 re-execute/);
    expect(res.baseline.map((e) => e.kind).sort()).toEqual(["fraud-upheld", "window-open"]);
    expect(st.baselineDone).toBe(true);
    expect(st.seen["divergence:veil-pay-1:9"]).toBeTruthy();
  });

  it("the same snapshot twice sends nothing the second time (one alert per event)", () => {
    const st = freshState();
    st.baselineDone = true;
    const first = triage(detectAll(divSnap, CFG), st, new Date("2026-11-30T17:33:20Z"), CFG);
    expect(first.send.length).toBeGreaterThan(0);
    const again = triage(detectAll(divSnap, CFG), st, new Date("2026-11-30T17:34:20Z"), CFG);
    expect(again.send).toEqual([]);
    expect(again.duplicate).toBe(detectAll(divSnap, CFG).length);
  });

  it("a new batch is a new event; a second within the gap is throttled; a re-submitted root is new", () => {
    const st = freshState();
    st.baselineDone = true;
    const win = (index: number, root = ROOT_A) =>
      snapshot({ rollups: [rollup({ rollupId: "busy", latestBatch: { index, stateRoot: root, submittedAt: 1, submittedTime: NOW, status: "submitted" }, window: { open: true, deadlineSecs: NOW + 3600, secondsRemaining: 3600 } })] });
    const t = (m: number) => new Date(Date.parse("2026-11-30T17:00:00Z") + m * 60_000);
    expect(triage(detectAll(win(10), CFG), st, t(0), CFG).send).toHaveLength(1);
    const r2 = triage(detectAll(win(11), CFG), st, t(1), CFG);
    expect(r2.send).toHaveLength(0);
    expect(r2.throttled).toHaveLength(1);
    const r3 = triage(detectAll(win(14), CFG), st, t(11), CFG);
    expect(r3.send).toHaveLength(1);
    expect(r3.send[0].summary).toContain("3 batches settled since the last one Qorva saw");
    // same index, different root (batch replaced after a fraud rollback) → different key
    expect(detectAll(win(14, ROOT_B), CFG)[0].key).not.toBe(detectAll(win(14), CFG)[0].key);
  });

  it("routing honours rollup, all, kinds and mutes", () => {
    const e = { rollupId: "veil-pay-1", kind: "quiet" as const };
    expect(webhookWants({ rollup: "*", kinds: [] }, e)).toBe(true);
    expect(webhookWants({ rollup: "veil-pay-1", kinds: ["quiet"] }, e)).toBe(true);
    expect(webhookWants({ rollup: "veil-pay-1", kinds: ["divergence"] }, e)).toBe(false);
    expect(webhookWants({ rollup: "tree-rings", kinds: [] }, e)).toBe(false);
    expect(chatWants({ rollups: ["*"], muted: ["quiet"] }, e)).toBe(false);
    expect(chatWants({ rollups: ["veil-pay-1"], muted: [] }, e)).toBe(true);
  });

  it("watch all skips routine challenge-window notices unless the rollup is also watched by name", () => {
    const win = { rollupId: "sealed-scouts-1", kind: "window-open" as const };
    const crit = { rollupId: "sealed-scouts-1", kind: "divergence" as const };
    expect(chatWants({ rollups: ["*"], muted: [] }, crit)).toBe(true);
    expect(chatWants({ rollups: ["*"], muted: [] }, win)).toBe(false);
    expect(chatWants({ rollups: ["*", "sealed-scouts-1"], muted: [] }, win)).toBe(true);
    expect(chatWants({ rollups: ["sealed-scouts-1"], muted: [] }, win)).toBe(true);
    expect(chatWants({ rollups: ["sealed-scouts-1"], muted: ["window-open"] }, win)).toBe(false);
  });
});

/* ------------------------------------------------------------------------ */
/* Webhook signing and delivery                                             */
/* ------------------------------------------------------------------------ */

describe("webhook HMAC signing", () => {
  const secret = "qwhsec_" + "x".repeat(43);
  const body = JSON.stringify({ hello: "world" });

  it("signs t.body with HMAC-SHA256 and verifies", () => {
    const sig = signWebhook(secret, body, 1_796_060_000);
    const want = createHmac("sha256", secret).update(`1796060000.${body}`).digest("hex");
    expect(sig).toBe(`t=1796060000,v1=${want}`);
    expect(verifyWebhookSignature(secret, body, sig, 1_796_060_010)).toBe(true);
  });

  it("rejects a tampered body, a wrong secret and a stale timestamp", () => {
    const sig = signWebhook(secret, body, 1_796_060_000);
    expect(verifyWebhookSignature(secret, body + " ", sig, 1_796_060_000)).toBe(false);
    expect(verifyWebhookSignature(secret.replace("x", "y"), body, sig, 1_796_060_000)).toBe(false);
    expect(verifyWebhookSignature(secret, body, sig, 1_796_060_000 + 301)).toBe(false);
    expect(verifyWebhookSignature(secret, body, "t=1,v1=zz", 1)).toBe(false);
  });

  it("deliverWebhook sends a verifiable signature and the right headers", async () => {
    let seen: { url: string; body: string; headers: Record<string, string> } | null = null;
    const transport: WebhookTransport = async (url, b, headers) => {
      seen = { url, body: b, headers };
      return { status: 204 };
    };
    const sub = { id: "wh_1", url: "https://hooks.example.org/q", secret };
    const payload = webhookPayload(sub, null);
    const r = await deliverWebhook(sub, { deliveryId: payload.deliveryId, kind: "ping", body: JSON.stringify(payload), attempts: 0 }, { transport, now: new Date(1_796_060_000_000) });
    expect(r.delivered).toBe(true);
    expect(seen!.headers["x-qorva-event"]).toBe("ping");
    expect(seen!.headers["x-qorva-delivery"]).toBe(payload.deliveryId);
    expect(verifyWebhookSignature(secret, seen!.body, seen!.headers["x-qorva-signature"], 1_796_060_000)).toBe(true);
    expect(JSON.parse(seen!.body).type).toBe("qorva.ping");
  });

  it("retries 5xx/429/timeouts with backoff, gives up on 4xx and after max attempts", async () => {
    const sub = { id: "wh_1", url: "https://hooks.example.org/q", secret };
    const item = { deliveryId: "dl_1", kind: "quiet" as const, body: "{}", attempts: 0 };
    const at = (status: number, error?: string): WebhookTransport => async () => ({ status, error });
    expect((await deliverWebhook(sub, item, { transport: at(503) })).giveUp).toBe(false);
    expect((await deliverWebhook(sub, item, { transport: at(429) })).giveUp).toBe(false);
    expect((await deliverWebhook(sub, item, { transport: at(0, "timed out after 10000 ms") })).giveUp).toBe(false);
    expect((await deliverWebhook(sub, item, { transport: at(404) })).giveUp).toBe(true);
    expect((await deliverWebhook(sub, item, { transport: at(0, "Refused to connect to x: private address 10.0.0.1") })).giveUp).toBe(true);
    expect((await deliverWebhook(sub, { ...item, attempts: 5 }, { transport: at(503), maxAttempts: 6 })).giveUp).toBe(true);
    expect([1, 2, 3, 4, 5, 6].map(backoffMs)).toEqual([30_000, 120_000, 480_000, 1_920_000, 3_600_000, 3_600_000]);
  });
});

/* ------------------------------------------------------------------------ */
/* SSRF guard                                                               */
/* ------------------------------------------------------------------------ */

describe("SSRF guard", () => {
  it("classifies addresses", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "not-an-ip"])
      expect(isPrivateAddress(a), a).toBe(true);
    for (const a of ["93.184.215.14", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(isPrivateAddress(a), a).toBe(false);
  });

  it("rejects non-https, credentials, local names and IP literals that are private", () => {
    const bad = [
      "http://hooks.example.org/x",
      "ftp://hooks.example.org/x",
      "https://user:pw@hooks.example.org/x",
      "https://localhost/x",
      "https://api.localhost/x",
      "https://printer.local/x",
      "https://metadata.internal/x",
      "https://127.0.0.1/x",
      "https://2130706433/x", // decimal 127.0.0.1
      "https://0x7f.1/x",
      "https://[::1]/x",
      "https://[::ffff:127.0.0.1]/x",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5:8443/x",
      "https://intranet/x",
      "not a url",
      "",
    ];
    for (const u of bad) expect(webhookUrlShapeError(u), u).not.toBeNull();
    expect(webhookUrlShapeError("https://hooks.example.org/qorva?x=1")).toBeNull();
    expect(webhookUrlShapeError("https://93.184.215.14/x")).toBeNull();
  });

  it("resolves the host and refuses any private answer (DNS rebinding at subscribe time)", async () => {
    const fake = (map: Record<string, string[]>): Resolver => async (h) => {
      if (!map[h]) throw new Error("ENOTFOUND");
      return map[h].map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    };
    const r = fake({ "good.example.org": ["93.184.215.14"], "evil.example.org": ["93.184.215.14", "127.0.0.1"], "v6.example.org": ["fd00::5"] });
    expect(await validateWebhookUrl("https://good.example.org/hook#frag", r)).toEqual({ ok: true, url: "https://good.example.org/hook" });
    expect((await validateWebhookUrl("https://evil.example.org/hook", r)).ok).toBe(false);
    expect((await validateWebhookUrl("https://v6.example.org/hook", r)).ok).toBe(false);
    expect((await validateWebhookUrl("https://missing.example.org/hook", r)).ok).toBe(false);
  });

  it("guardedLookup refuses private addresses at connect time and supports all:true", async () => {
    const lookup = guardedLookup(async (h) => (h === "rebind.example.org" ? [{ address: "127.0.0.1", family: 4 }] : [{ address: "93.184.215.14", family: 4 }]));
    const call = (h: string, opts: { all?: boolean }) =>
      new Promise<{ err: NodeJS.ErrnoException | null; addr: unknown }>((res) => lookup(h, opts, (err, addr) => res({ err, addr })));
    const bad = await call("rebind.example.org", {});
    expect(bad.err?.message).toMatch(/private address 127\.0\.0\.1/);
    expect((await call("ok.example.org", {})).addr).toBe("93.184.215.14");
    expect((await call("ok.example.org", { all: true })).addr).toEqual([{ address: "93.184.215.14", family: 4 }]);
  });
});

/* ------------------------------------------------------------------------ */
/* Telegram: parsing, command handling, and a mock Bot API                  */
/* ------------------------------------------------------------------------ */

describe("Telegram command parsing", () => {
  it("parses commands, arguments and @bot suffixes", () => {
    expect(parseCommand("/watch veil-pay-1")).toEqual({ cmd: "watch", raw: "watch", args: ["veil-pay-1"] });
    expect(parseCommand("/watch@QorvaAlertsBot all", "QorvaAlertsBot")?.args).toEqual(["all"]);
    expect(parseCommand("/watch@OtherBot all", "QorvaAlertsBot")).toBeNull();
    expect(parseCommand("/WATCH a, b  c")?.args).toEqual(["a", "b", "c"]);
    expect(parseCommand("/start")?.cmd).toBe("start");
    expect(parseCommand("/frobnicate")?.cmd).toBe("unknown");
    expect(parseCommand("hello")).toBeNull();
    expect(parseCommand(undefined)).toBeNull();
  });

  const ctx: TelegramContext = { botUsername: "QorvaAlertsBot", knownRollups: ["veil-pay-1", "tree-rings"], status: () => "STATUS" };
  const msg = (text: string, chatId = 42, type = "private"): TelegramUpdate => ({ update_id: 1, message: { message_id: 1, chat: { id: chatId, type }, text } });

  it("watch / unwatch / mute / list flow", () => {
    const chats: Record<string, TelegramChat> = {};
    expect(handleTelegramUpdate(msg("/watch nope"), chats, ctx).reply).toContain("Unknown rollup");
    expect(chats).toEqual({});
    let r = handleTelegramUpdate(msg("/watch veil-pay-1"), chats, ctx);
    expect(r.changed).toBe(true);
    expect(chats["42"].rollups).toEqual(["veil-pay-1"]);
    handleTelegramUpdate(msg("/mute window"), chats, ctx);
    expect(chats["42"].muted).toEqual(["window-open"]);
    expect(handleTelegramUpdate(msg("/list"), chats, ctx).reply).toContain("Muted: window");
    handleTelegramUpdate(msg("/watch all"), chats, ctx);
    // Named rollups stay next to "*": they keep their challenge-window notices.
    expect(chats["42"].rollups).toEqual(["*", "veil-pay-1"]);
    expect(handleTelegramUpdate(msg("/list"), chats, ctx).reply).toContain("warnings and critical alerts");
    handleTelegramUpdate(msg("/unwatch veil-pay-1"), chats, ctx);
    expect(chats["42"].rollups).toEqual(["*"]);
    r = handleTelegramUpdate(msg("/unwatch all"), chats, ctx);
    expect(r.changed).toBe(true);
    expect(chats).toEqual({});
    expect(handleTelegramUpdate(msg("/status"), chats, ctx).reply).toBe("STATUS");
    expect(handleTelegramUpdate(msg("just chatting", 7, "group"), chats, ctx).reply).toBeNull();
    // a group that removes the bot is forgotten
    handleTelegramUpdate(msg("/watch all", -100), chats, ctx);
    handleTelegramUpdate({ update_id: 2, my_chat_member: { chat: { id: -100, type: "supergroup" }, new_chat_member: { status: "kicked" } } }, chats, ctx);
    expect(chats["-100"]).toBeUndefined();
  });
});

describe("Telegram Bot API (local mock server, no real token)", () => {
  const TOKEN = "123456:TEST-not-a-real-token";
  const sent: Array<Record<string, unknown>> = [];
  const offsets: number[] = [];
  let queue: TelegramUpdate[] = [];
  let server: http.Server;
  let apiBase = "";
  let rateLimitNext = false;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const m = req.url?.match(/^\/bot([^/]+)\/(\w+)$/);
        const reply = (status: number, body: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (!m || m[1] !== TOKEN) return reply(401, { ok: false, error_code: 401, description: "Unauthorized" });
        const params = raw ? JSON.parse(raw) : {};
        if (m[2] === "getMe") return reply(200, { ok: true, result: { id: 1, is_bot: true, username: "QorvaAlertsBot" } });
        if (m[2] === "getUpdates") {
          offsets.push(params.offset);
          const out = queue.filter((u) => u.update_id >= (params.offset ?? 0));
          return reply(200, { ok: true, result: out });
        }
        if (m[2] === "sendMessage") {
          if (rateLimitNext) {
            rateLimitNext = false;
            return reply(429, { ok: false, error_code: 429, description: "Too Many Requests: retry after 2", parameters: { retry_after: 2 } });
          }
          sent.push(params);
          return reply(200, { ok: true, result: { message_id: sent.length } });
        }
        reply(404, { ok: false, description: "Not Found" });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    apiBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("getUpdates → commands → sendMessage replies, then an alert with links and buttons", async () => {
    const bot = new TelegramClient(TOKEN, apiBase);
    expect((await bot.getMe()).username).toBe("QorvaAlertsBot");
    queue = [
      { update_id: 100, message: { message_id: 1, chat: { id: 42, type: "private" }, text: "/start" } },
      { update_id: 101, message: { message_id: 2, chat: { id: 42, type: "private" }, text: "/watch@QorvaAlertsBot veil-pay-1" } },
    ];
    const chats: Record<string, TelegramChat> = {};
    let offset = 0;
    const ctx: TelegramContext = { botUsername: "QorvaAlertsBot", knownRollups: ["veil-pay-1"], status: () => "ok" };
    for (const u of await bot.getUpdates(offset, 0)) {
      offset = u.update_id + 1;
      const r = handleTelegramUpdate(u, chats, ctx);
      if (r.chatId !== null && r.reply) await bot.sendMessage(telegramReply(r.chatId, r.reply));
    }
    expect(offset).toBe(102);
    expect(await bot.getUpdates(offset, 0)).toEqual([]); // confirmed updates are not redelivered
    expect(offsets).toEqual([0, 102]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ chat_id: 42, parse_mode: "HTML" });
    expect(String(sent[0].text)).toContain("/watch");
    expect(String(sent[1].text)).toContain("<code>veil-pay-1</code>");

    const alert: AlertEvent = detectDivergence(
      snapshot({ board: { generatedAt: "x", rollups: [boardRow({ rollupId: "veil-pay-1", verdict: "diverged", diverged: 1, divergedBatches: [5] })] } }),
      BASE
    )[0];
    for (const c of Object.values(chats)) if (chatWants(c, alert)) await bot.sendMessage(telegramAlertMessage(c.chatId, alert));
    const msg = sent[2] as { text: string; reply_markup?: { inline_keyboard: Array<Array<{ text: string; url: string }>> } };
    expect(msg.text).toContain("[CRITICAL] Replay divergence");
    expect(msg.text).toContain(`<a href="${BASE}/console?view=replay&amp;rollup=veil-pay-1">Replay</a>`);
    expect(msg.reply_markup?.inline_keyboard[0].map((b) => b.text)).toEqual(["Replay", "Debug batch", "Receipt", "Network"]);
  });

  it("maps 429 to retry_after and never leaks the token in errors", async () => {
    const bot = new TelegramClient(TOKEN, apiBase);
    rateLimitNext = true;
    const err = (await bot.sendMessage({ chat_id: 1, text: "x" }).catch((e) => e)) as TelegramApiError;
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.status).toBe(429);
    expect(err.retryAfter).toBe(2);
    const bad = (await new TelegramClient("999:wrong", apiBase).getMe().catch((e) => e)) as TelegramApiError;
    expect(bad.status).toBe(401);
    const down = (await new TelegramClient(TOKEN, "http://127.0.0.1:1").getMe().catch((e) => e)) as TelegramApiError;
    expect(down.status).toBe(0);
    expect(down.message).not.toContain(TOKEN);
  });

  it("localhost links stay as text links (Telegram refuses them on buttons)", () => {
    const e = detectQuiet(
      snapshot({ rollups: [rollup({ rollupId: "silent", latestBatch: { index: 1, stateRoot: ROOT_A, submittedAt: 1, submittedTime: NOW - 86_400, status: "finalized" } })] }),
      "http://localhost:3098",
      CFG
    )[0];
    const m = telegramAlertMessage(5, e) as { text: string; reply_markup?: unknown };
    expect(m.reply_markup).toBeUndefined();
    expect(m.text).toContain('href="http://localhost:3098/console?view=replay&amp;rollup=silent"');
  });
});

/* ------------------------------------------------------------------------ */
/* Store                                                                    */
/* ------------------------------------------------------------------------ */

describe("AlertStore", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "qorva-alerts-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("serializes concurrent subscribe writes, unsubscribes by secret, caps per host", async () => {
    const store = new AlertStore(path.join(dir, "a"));
    const subs = Array.from({ length: 8 }, (_, i) => ({
      id: `wh_${i}`,
      url: `https://h${i % 2}.example.org/x`,
      secret: `qwhsec_${String(i).repeat(43).slice(0, 43)}`,
      rollup: "*",
      kinds: [],
      createdAt: "2026-11-30T00:00:00Z",
    }));
    await Promise.all(subs.map((s) => store.addWebhook(s, { maxTotal: 100, maxPerHost: 10 })));
    expect((await store.webhooks()).map((s) => s.id).sort()).toEqual(subs.map((s) => s.id).sort());
    await expect(store.addWebhook({ ...subs[0], id: "wh_x" }, { maxTotal: 100, maxPerHost: 4 })).rejects.toThrow(/Too many/);
    expect(await store.removeWebhookBySecret(subs[3].secret)).toBe("wh_3");
    expect(await store.removeWebhookBySecret(subs[3].secret)).toBeNull();
    expect((await store.webhooks()).length).toBe(7);
  });

  it("keeps the newest feed entries first, capped", async () => {
    const store = new AlertStore(path.join(dir, "b"));
    const e = (n: number) => ({ ...detectFraudUpheld(snapshot({ fraud: [{ tx: `T${n}`, height: n, rollupId: "r1x", batchIndex: "1", submitter: "s", challenger: "c", slashed: "1" }] }), BASE)[0], sentAt: `t${n}` });
    await store.appendFeed([e(1), e(2)], 3);
    await store.appendFeed([e(3), e(4)], 3);
    expect((await store.feed()).map((x) => x.sentAt)).toEqual(["t4", "t3", "t2"]);
  });
});
